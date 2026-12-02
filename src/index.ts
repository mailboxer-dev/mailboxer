import { WorkerEntrypoint } from "cloudflare:workers";
import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { createMcpHandler } from "agents/mcp/server";
import { credentialAuthHandler } from "./auth";
import { logFailure } from "./diagnostics";
import { READINESS_PATH, readinessResponse } from "./health";
import { createMailServer } from "./mail-server";
import { logEvent, recordMetric, routeBucket } from "./telemetry";
import { withSpan } from "./tracing";
import { restrictPropsToTokenScope, RESOURCE_SCOPES, type AppEnv, type AuthProps } from "./types";

export class MailMcpApi extends WorkerEntrypoint<AppEnv, AuthProps> {
  fetch(request: Request): Promise<Response> {
    const props = this.ctx.props;
    const handler = createMcpHandler(
      () => createMailServer(this.env, props),
      {
        route: "/mcp",
        legacy: "stateless",
        authContext: { props: { ...props } },
      },
    );
    return withSpan(
      "mcp.request",
      {
        "http.request.method": request.method,
        "url.path": new URL(request.url).pathname,
      },
      () => handler(request, this.env, this.ctx),
    );
  }
}

const oauthProvider = new OAuthProvider<AppEnv>({
  apiRoute: "/mcp",
  apiHandler: MailMcpApi,
  defaultHandler: credentialAuthHandler,
  authorizeEndpoint: "/authorize",
  tokenEndpoint: "/oauth/token",
  clientRegistrationEndpoint: "/oauth/register",
  scopesSupported: [...RESOURCE_SCOPES, "offline_access"],
  allowPlainPKCE: false,
  refreshTokenTTL: 30 * 24 * 60 * 60,
  tokenExchangeCallback: async ({ props, requestedScope }) => ({
    accessTokenProps: restrictPropsToTokenScope(props, requestedScope),
  }),
  clientIdMetadataDocumentEnabled: true,
  resourceMetadata: {
    scopes_supported: [...RESOURCE_SCOPES],
    bearer_methods_supported: ["header"],
    resource_name: "Email MCP server with Mail, Calendar, and Contacts access",
  },
});

/**
 * Records one low-cardinality metric and log line per HTTP request, and serves the
 * readiness probe used by the external monitor before OAuth routing runs.
 */
export async function instrumentedFetch(
  request: Request,
  env: AppEnv,
  ctx: ExecutionContext,
  next: (request: Request, env: AppEnv, ctx: ExecutionContext) => Promise<Response> = (req, e, c) => oauthProvider.fetch(req, e, c),
): Promise<Response> {
  const url = new URL(request.url);
  const route = routeBucket(url.pathname);
  const started = Date.now();
  let status = 500;
  let errorType: string | undefined;
  try {
    const response = url.pathname === READINESS_PATH
      ? await readinessResponse(request, env)
      : await next(request, env, ctx);
    status = response.status;
    return response;
  } catch (error) {
    errorType = error instanceof Error ? error.name : "UnknownError";
    logFailure("http_request_unhandled", { route, method: request.method }, error);
    throw error;
  } finally {
    const durationMs = Date.now() - started;
    const outcome = status >= 500 ? "error" : "ok";
    recordMetric({ kind: "http", name: route, outcome, durationMs, method: request.method, status, errorType });
    // Expected 4xx (for example the 401 MCP auth challenge) stay at info level.
    logEvent(status >= 500 ? "error" : "info", "http_request", {
      route,
      method: request.method,
      status,
      duration_ms: durationMs,
      ...(errorType ? { error_type: errorType } : {}),
    });
  }
}

export default {
  fetch(request: Request, env: AppEnv, ctx: ExecutionContext): Promise<Response> {
    return instrumentedFetch(request, env, ctx);
  },
};
