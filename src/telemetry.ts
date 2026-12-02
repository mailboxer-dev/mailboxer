import { env as workerEnv } from "cloudflare:workers";

/**
 * Low-cardinality operational telemetry.
 *
 * Every record is written twice: once as a structured JSON log line (searchable in
 * Workers Observability) and once as a Workers Analytics Engine data point (queryable
 * with SQL for dashboards, error rates, and the external monitor). Records never carry
 * mailbox content, addresses, hostnames, or credentials: only route buckets, tool
 * names, outcomes, error classes, status codes, and durations.
 *
 * Analytics Engine schema (dataset bound as METRICS):
 *   index1  = kind            ("http" | "tool")
 *   blob1   = kind
 *   blob2   = name            (route bucket or MCP tool name)
 *   blob3   = outcome         ("ok" | "error")
 *   blob4   = error type      (error class name, "" when ok)
 *   blob5   = method          (HTTP method, "" for tools)
 *   blob6   = version         (Worker version id, when the binding exists)
 *   double1 = duration in milliseconds
 *   double2 = HTTP status     (0 for tools)
 */

export type MetricKind = "http" | "tool";
export type MetricOutcome = "ok" | "error";

export interface MetricPoint {
  kind: MetricKind;
  name: string;
  outcome: MetricOutcome;
  durationMs: number;
  errorType?: string;
  method?: string;
  status?: number;
}

interface TelemetryBindings {
  METRICS?: AnalyticsEngineDataset;
  CF_VERSION_METADATA?: WorkerVersionMetadata;
}

function bindings(): TelemetryBindings {
  return (workerEnv ?? {}) as TelemetryBindings;
}

export function workerVersion(): string {
  return bindings().CF_VERSION_METADATA?.id ?? "";
}

export function recordMetric(point: MetricPoint, sink: AnalyticsEngineDataset | undefined = bindings().METRICS): void {
  if (!sink) return;
  try {
    sink.writeDataPoint({
      indexes: [point.kind],
      blobs: [
        point.kind,
        point.name.slice(0, 64),
        point.outcome,
        (point.errorType ?? "").slice(0, 96),
        point.method ?? "",
        workerVersion(),
      ],
      doubles: [Math.max(0, Math.round(point.durationMs)), point.status ?? 0],
    });
  } catch {
    // Telemetry must never break a request.
  }
}

export type LogLevel = "debug" | "info" | "warn" | "error";

export function logEvent(level: LogLevel, event: string, attributes: Readonly<Record<string, unknown>> = {}): void {
  const line = JSON.stringify({ level, event, ...attributes });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else if (level === "debug") console.debug(line);
  else console.log(line);
}

const ROUTE_BUCKETS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\/mcp(?:\/|$)/u, "mcp"],
  [/^\/authorize$/u, "authorize"],
  [/^\/oauth\/token$/u, "oauth.token"],
  [/^\/oauth\/register$/u, "oauth.register"],
  [/^\/\.well-known\/oauth-authorization-server/u, "well-known.oauth-as"],
  [/^\/\.well-known\/oauth-protected-resource/u, "well-known.oauth-pr"],
  [/^\/\.well-known\//u, "well-known.other"],
  [/^\/health(?:\/|$)/u, "health"],
  [/^\/$/u, "landing"],
  [/^\/agent-setup\//u, "agent-setup"],
  [/^\/llms\.txt$/u, "llms-txt"],
  [/^\/(?:docs|privacy|terms|support|legal)\/?$/u, "pages"],
  [/^\/(?:fr\/connecter|connect)(?:\/[a-z-]+)?\/?$/u, "guides"],
  [/^\/(?:robots\.txt|sitemap\.xml)$/u, "crawl"],
];

/** Maps a request path to a fixed route bucket so metrics stay low-cardinality. */
export function routeBucket(pathname: string): string {
  for (const [pattern, bucket] of ROUTE_BUCKETS) if (pattern.test(pathname)) return bucket;
  return "other";
}

export function errorTypeOf(error: unknown): string {
  if (error instanceof Error && error.name.trim()) {
    // Subclasses that keep the default name are still worth distinguishing.
    const ctorName = (error as { constructor?: { name?: unknown } }).constructor?.name;
    const name = error.name === "Error" && typeof ctorName === "string" && ctorName ? ctorName : error.name;
    return name.trim().slice(0, 96);
  }
  return "UnknownError";
}
