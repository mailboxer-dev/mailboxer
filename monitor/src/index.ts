import { advanceState, formatAlert, INITIAL_STATE, sendWebhook, type MonitorState } from "./alerts";
import { checkErrorRate, overallStatus, runEndpointChecks, type CheckResult } from "./checks";

export interface MonitorEnv {
  MONITOR_STATE: KVNamespace;
  MONITOR_METRICS?: AnalyticsEngineDataset;
  /** Public origin of the mailboxer deployment to watch. */
  TARGET_URL: string;
  SLOW_MS?: string;
  TIMEOUT_MS?: string;
  FAILURE_THRESHOLD?: string;
  REMINDER_HOURS?: string;
  /** Optional: Slack, Discord, Google Chat, or generic JSON webhook for alerts. */
  ALERT_WEBHOOK_URL?: string;
  /** Optional: enables the error-rate check over the app's Analytics Engine metrics. */
  CF_ACCOUNT_ID?: string;
  CF_API_TOKEN?: string;
  METRICS_DATASET?: string;
  ERROR_RATE_WINDOW_MINUTES?: string;
  MAX_ERROR_RATE?: string;
  MIN_EVENTS?: string;
  /** Optional: bearer token that allows POST /run to trigger a run on demand. */
  MONITOR_TOKEN?: string;
}

const STATE_KEY = "state:v1";

function numberSetting(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return value !== undefined && value.trim() !== "" && Number.isFinite(parsed) ? parsed : fallback;
}

async function loadState(env: MonitorEnv): Promise<MonitorState> {
  return (await env.MONITOR_STATE.get<MonitorState>(STATE_KEY, "json")) ?? INITIAL_STATE;
}

export async function runMonitor(env: MonitorEnv, fetcher: typeof fetch = fetch, now: () => number = Date.now): Promise<MonitorState> {
  const target = new URL(env.TARGET_URL).origin;
  const results: CheckResult[] = await runEndpointChecks({
    target,
    fetcher,
    slowMs: numberSetting(env.SLOW_MS, 3_000),
    timeoutMs: numberSetting(env.TIMEOUT_MS, 10_000),
    now,
  });
  if (env.CF_ACCOUNT_ID && env.CF_API_TOKEN) {
    results.push(...await checkErrorRate({
      accountId: env.CF_ACCOUNT_ID,
      apiToken: env.CF_API_TOKEN,
      dataset: env.METRICS_DATASET || "mailboxer_metrics",
      windowMinutes: numberSetting(env.ERROR_RATE_WINDOW_MINUTES, 15),
      maxErrorRate: numberSetting(env.MAX_ERROR_RATE, 0.2),
      minEvents: numberSetting(env.MIN_EVENTS, 10),
      fetcher,
      now,
    }));
  }

  const status = overallStatus(results);
  const previous = await loadState(env);
  const { state, notify } = advanceState(previous, status, results, now(), {
    failureThreshold: Math.max(1, numberSetting(env.FAILURE_THRESHOLD, 2)),
    reminderMs: Math.max(0, numberSetting(env.REMINDER_HOURS, 6)) * 3_600_000,
  });

  for (const result of results) {
    try {
      env.MONITOR_METRICS?.writeDataPoint({
        indexes: [result.name],
        blobs: [result.name, result.status, new URL(target).host],
        doubles: [result.latencyMs],
      });
    } catch {
      // Metrics are best effort.
    }
  }

  console.log(JSON.stringify({
    level: status === "fail" ? "error" : status === "warn" ? "warn" : "info",
    event: "monitor_run",
    target,
    status,
    consecutive_failures: state.consecutiveFailures,
    alerting: state.alerting,
    notify: notify ?? null,
    results: results.map(({ name, status: checkStatus, latencyMs, detail }) => ({ name, status: checkStatus, latency_ms: latencyMs, detail })),
  }));

  if (notify) {
    const message = formatAlert(notify, target, results);
    const delivered = env.ALERT_WEBHOOK_URL
      ? await sendWebhook(fetcher, env.ALERT_WEBHOOK_URL, notify, message, results)
      : false;
    console.log(JSON.stringify({ level: notify === "recovered" ? "info" : "error", event: "monitor_alert", kind: notify, delivered, message }));
  }

  await env.MONITOR_STATE.put(STATE_KEY, JSON.stringify(state));
  return state;
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value, null, 2), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

async function tokenMatches(supplied: string, expected: string): Promise<boolean> {
  // Comparing fixed-length digests keeps the comparison independent of token length.
  const digest = async (value: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  const [a, b] = await Promise.all([digest(supplied), digest(expected)]);
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) difference |= (a[index] ?? 0) ^ (b[index] ?? 0);
  return difference === 0 && supplied.length > 0;
}

export default {
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(runMonitor(env).then(() => undefined));
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/" || url.pathname === "/status") {
      if (request.method !== "GET") return new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });
      const state = await loadState(env);
      return json({
        target: new URL(env.TARGET_URL).origin,
        status: state.lastRun?.status ?? "unknown",
        alerting: state.alerting,
        consecutiveFailures: state.consecutiveFailures,
        lastRunAt: state.lastRun ? new Date(state.lastRun.at).toISOString() : null,
        results: state.lastRun?.results ?? [],
      }, state.lastRun?.status === "fail" ? 503 : 200);
    }
    if (url.pathname === "/run") {
      if (!env.MONITOR_TOKEN) return new Response("Not found", { status: 404 });
      if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
      const supplied = request.headers.get("Authorization")?.replace(/^Bearer\s+/iu, "") ?? "";
      if (!await tokenMatches(supplied, env.MONITOR_TOKEN)) return new Response("Unauthorized", { status: 401 });
      const state = await runMonitor(env);
      return json(state, state.lastRun?.status === "fail" ? 503 : 200);
    }
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<MonitorEnv>;
