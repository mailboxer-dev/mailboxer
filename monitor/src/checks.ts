/**
 * Black-box health checks for a mailboxer deployment. Each check runs against the
 * public endpoints only, never with a user token, so the monitor holds no mailbox
 * access and creates no OAuth state.
 */

export type CheckStatus = "pass" | "warn" | "fail";

export interface CheckResult {
  name: string;
  status: CheckStatus;
  latencyMs: number;
  detail?: string;
}

export interface CheckOptions {
  /** Public origin of the mailboxer Worker, for example https://mailboxer.dev */
  target: string;
  fetcher: typeof fetch;
  /** Responses slower than this are reported as warnings. */
  slowMs: number;
  timeoutMs: number;
  now?: () => number;
}

interface ProbeResponse {
  response?: Response;
  latencyMs: number;
  error?: string;
}

async function probe(options: CheckOptions, path: string, init: RequestInit = {}): Promise<ProbeResponse> {
  const now = options.now ?? Date.now;
  const started = now();
  try {
    const response = await options.fetcher(new URL(path, options.target).toString(), {
      redirect: "manual",
      ...init,
      headers: { "User-Agent": "mailboxer-monitor/1", ...init.headers },
      signal: AbortSignal.timeout(options.timeoutMs),
    });
    return { response, latencyMs: now() - started };
  } catch (error) {
    const name = error instanceof Error ? error.name : "Error";
    return { latencyMs: now() - started, error: name === "TimeoutError" ? `timeout after ${options.timeoutMs}ms` : `network error (${name})` };
  }
}

async function readJson(response: Response): Promise<Record<string, unknown> | undefined> {
  try {
    const value: unknown = await response.json();
    return value && typeof value === "object" ? value as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
}

function finish(name: string, options: CheckOptions, probeResult: ProbeResponse, failure: string | undefined): CheckResult {
  if (failure) return { name, status: "fail", latencyMs: probeResult.latencyMs, detail: failure };
  if (probeResult.latencyMs > options.slowMs) {
    return { name, status: "warn", latencyMs: probeResult.latencyMs, detail: `slow response (${probeResult.latencyMs}ms > ${options.slowMs}ms)` };
  }
  return { name, status: "pass", latencyMs: probeResult.latencyMs };
}

type Check = (options: CheckOptions) => Promise<CheckResult>;

/** Liveness: the Worker answers at all. */
export const checkLiveness: Check = async (options) => {
  const result = await probe(options, "/health");
  const failure = result.error ?? (result.response?.status === 200 ? undefined : `HTTP ${result.response?.status}`);
  await result.response?.body?.cancel();
  return finish("liveness", options, result, failure);
};

/** Readiness: KV answers and the credential encryption key is configured. */
export const checkReadiness: Check = async (options) => {
  const result = await probe(options, "/health/ready");
  let failure = result.error;
  if (!failure && result.response) {
    const body = await readJson(result.response);
    if (result.response.status === 404) failure = "readiness endpoint missing (deploy the instrumented build)";
    else if (body?.status !== "ok") {
      const checks = body?.checks && typeof body.checks === "object" ? body.checks as Record<string, { ok?: boolean }> : {};
      const failed = Object.entries(checks).filter(([, check]) => !check?.ok).map(([key]) => key);
      failure = `HTTP ${result.response.status}${failed.length ? `, failing: ${failed.join(", ")}` : ""}`;
    }
  }
  return finish("readiness", options, result, failure);
};

/** The landing page renders, which also covers static assets and the UI bundle. */
export const checkLanding: Check = async (options) => {
  const result = await probe(options, "/");
  let failure = result.error;
  if (!failure && result.response) {
    const type = result.response.headers.get("Content-Type") ?? "";
    if (result.response.status !== 200) failure = `HTTP ${result.response.status}`;
    else if (!type.includes("text/html")) failure = `unexpected content type ${type || "(none)"}`;
    await result.response.body?.cancel();
  }
  return finish("landing", options, result, failure);
};

/** RFC 8414 metadata that every MCP client fetches before signing in. */
export const checkAuthorizationServerMetadata: Check = async (options) => {
  const result = await probe(options, "/.well-known/oauth-authorization-server");
  let failure = result.error;
  if (!failure && result.response) {
    const body = result.response.status === 200 ? await readJson(result.response) : undefined;
    const origin = new URL(options.target).origin;
    if (result.response.status !== 200) failure = `HTTP ${result.response.status}`;
    else if (!body) failure = "invalid JSON";
    else if (body.issuer !== origin) failure = "issuer does not match the deployment origin";
    else if (typeof body.token_endpoint !== "string" || typeof body.authorization_endpoint !== "string") failure = "missing OAuth endpoints";
  }
  return finish("oauth_metadata", options, result, failure);
};

/** RFC 9728 protected resource metadata for /mcp. */
export const checkProtectedResourceMetadata: Check = async (options) => {
  const result = await probe(options, "/.well-known/oauth-protected-resource/mcp");
  let failure = result.error;
  if (!failure && result.response) {
    const body = result.response.status === 200 ? await readJson(result.response) : undefined;
    const expected = new URL("/mcp", options.target).toString();
    if (result.response.status !== 200) failure = `HTTP ${result.response.status}`;
    else if (body?.resource !== expected) failure = "resource does not match the MCP endpoint";
  }
  return finish("resource_metadata", options, result, failure);
};

/** An unauthenticated MCP call must be rejected with an OAuth challenge, never served. */
export const checkMcpAuthWall: Check = async (options) => {
  const result = await probe(options, "/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  let failure = result.error;
  if (!failure && result.response) {
    const challenge = result.response.headers.get("WWW-Authenticate") ?? "";
    if (result.response.status !== 401) failure = `expected HTTP 401, got ${result.response.status}`;
    else if (!challenge.includes("resource_metadata=")) failure = "401 without resource_metadata challenge";
    await result.response.body?.cancel();
  }
  return finish("mcp_auth_wall", options, result, failure);
};

export const ENDPOINT_CHECKS: readonly Check[] = [
  checkLiveness,
  checkReadiness,
  checkLanding,
  checkAuthorizationServerMetadata,
  checkProtectedResourceMetadata,
  checkMcpAuthWall,
];

export async function runEndpointChecks(options: CheckOptions): Promise<CheckResult[]> {
  return Promise.all(ENDPOINT_CHECKS.map((check) => check(options)));
}

export interface ErrorRateOptions {
  accountId: string;
  apiToken: string;
  dataset: string;
  windowMinutes: number;
  /** Error ratio (0..1) above which the check fails. */
  maxErrorRate: number;
  /** Below this many events the ratio is too noisy to alert on. */
  minEvents: number;
  fetcher: typeof fetch;
  now?: () => number;
}

interface ErrorRateRow {
  kind?: string;
  total?: number | string;
  errors?: number | string;
}

/**
 * Reads the app's own Analytics Engine metrics: 5xx responses and failed MCP tool
 * calls over the last window. This is what catches IMAP, SMTP, CalDAV, or KV
 * failures that the black-box endpoint checks cannot see.
 */
export async function checkErrorRate(options: ErrorRateOptions): Promise<CheckResult[]> {
  if (!/^[a-z0-9_]+$/iu.test(options.dataset)) throw new Error("Invalid dataset name");
  const now = options.now ?? Date.now;
  const started = now();
  const window = Math.max(1, Math.floor(options.windowMinutes));
  const sql = `SELECT blob1 AS kind, SUM(_sample_interval) AS total, sumIf(_sample_interval, blob3 = 'error') AS errors `
    + `FROM ${options.dataset} WHERE timestamp > NOW() - INTERVAL '${window}' MINUTE GROUP BY kind FORMAT JSON`;
  let rows: ErrorRateRow[];
  try {
    const response = await options.fetcher(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(options.accountId)}/analytics_engine/sql`,
      { method: "POST", headers: { Authorization: `Bearer ${options.apiToken}`, "Content-Type": "text/plain" }, body: sql },
    );
    if (!response.ok) {
      await response.body?.cancel();
      return [{ name: "error_rate", status: "warn", latencyMs: now() - started, detail: `metrics query failed (HTTP ${response.status})` }];
    }
    const body = await response.json() as { data?: ErrorRateRow[] };
    rows = Array.isArray(body.data) ? body.data : [];
  } catch (error) {
    return [{ name: "error_rate", status: "warn", latencyMs: now() - started, detail: `metrics query failed (${error instanceof Error ? error.name : "Error"})` }];
  }
  const latencyMs = now() - started;
  return ["http", "tool"].map((kind) => {
    const row = rows.find((candidate) => candidate.kind === kind);
    const total = Number(row?.total ?? 0);
    const errors = Number(row?.errors ?? 0);
    const name = `error_rate_${kind}`;
    if (total < options.minEvents) {
      return { name, status: "pass" as const, latencyMs, detail: `${errors}/${total} errors in ${window}m (below alert volume)` };
    }
    const rate = errors / total;
    const detail = `${errors}/${total} errors in ${window}m (${(rate * 100).toFixed(1)}%)`;
    return { name, status: rate > options.maxErrorRate ? "fail" as const : "pass" as const, latencyMs, detail };
  });
}

export function overallStatus(results: readonly CheckResult[]): CheckStatus {
  if (results.some((result) => result.status === "fail")) return "fail";
  if (results.some((result) => result.status === "warn")) return "warn";
  return "pass";
}
