import { createMcpHandler } from "agents/mcp/server";
import { resolveAccount } from "./accounts";
import {
  attachMailboxWatchers,
  listenErrorResponse,
  mailboxSubscriptions,
  readListenRequest,
  SubscriptionRequestError,
  watchMailbox,
  type MailboxSubscription,
} from "./mail-events";
import { createMailServer } from "./mail-server";
import { publicError } from "./mcp-helpers";
import { withSpan } from "./tracing";
import type { AppEnv, AuthProps, MailConfig } from "./types";

export interface McpEndpointOptions {
  /** Test seam: replaces the IMAP-backed mailbox watcher. */
  watch?: typeof watchMailbox;
}

/**
 * Serves one MCP HTTP request. `subscriptions/listen` requests that subscribe
 * to mailbox resources additionally get IMAP watchers that live exactly as
 * long as the listen stream and publish `notifications/resources/updated`.
 */
export async function serveMcpRequest(
  env: AppEnv,
  props: AuthProps,
  request: Request,
  ctx: ExecutionContext,
  options: McpEndpointOptions = {},
): Promise<Response> {
  const handler = createMcpHandler(
    ({ era }) => createMailServer(env, props, { resourceSubscriptions: era === "modern" }),
    {
      route: "/mcp",
      legacy: "stateless",
      authContext: { props: { ...props } },
    },
  );

  const listen = await readListenRequest(request);
  let watched: { subscriptions: MailboxSubscription[]; config: MailConfig } | undefined;
  if (listen && listen.resourceSubscriptions.length > 0) {
    try {
      const subscriptions = mailboxSubscriptions(listen.resourceSubscriptions);
      if (!props?.scopes?.includes("mail.read")) throw new SubscriptionRequestError("Missing required scope: mail.read");
      const selected = await resolveAccount(env, props, "mail");
      watched = { subscriptions, config: selected.account.config };
    } catch (error) {
      const message = error instanceof SubscriptionRequestError ? error.message : publicError(error);
      return listenErrorResponse(listen.id, -32602, message);
    }
  }

  const response = await withSpan(
    "mcp.request",
    {
      "http.request.method": request.method,
      "url.path": new URL(request.url).pathname,
      "mcp.listen.mailbox_count": watched?.subscriptions.length,
    },
    () => handler(request, env, ctx),
  );
  if (!watched) return response;
  const { subscriptions, config } = watched;
  return attachMailboxWatchers(response, request.signal, (signal) => withSpan(
    "mail.events.listen",
    { "mail.events.mailbox_count": subscriptions.length },
    () => Promise.all(subscriptions.map((subscription) => (options.watch ?? watchMailbox)({
      config,
      subscription,
      signal,
      onChange: (uri) => handler.notify.resourceUpdated(uri),
      onError: (error) => console.warn("mail.events.watch_error", publicError(error)),
    }))),
  ));
}
