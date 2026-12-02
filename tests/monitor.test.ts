import { describe, expect, it } from "vitest";
import { advanceState, formatAlert, INITIAL_STATE, type AlertPolicy } from "../monitor/src/alerts";
import { checkErrorRate, overallStatus, runEndpointChecks, type CheckResult } from "../monitor/src/checks";
import { runMonitor, type MonitorEnv } from "../monitor/src/index";

const TARGET = "https://mailboxer.example";

type Route = (request: Request) => Response | Promise<Response>;

function healthyRoutes(): Record<string, Route> {
  return {
    "GET /health": () => Response.json({ status: "ok" }),
    "GET /health/ready": () => Response.json({ status: "ok", checks: { kv: { ok: true }, encryptionKey: { ok: true } } }),
    "GET /": () => new Response("<!doctype html>", { headers: { "Content-Type": "text/html; charset=utf-8" } }),
    "GET /.well-known/oauth-authorization-server": () => Response.json({
      issuer: TARGET,
      authorization_endpoint: `${TARGET}/authorize`,
      token_endpoint: `${TARGET}/oauth/token`,
    }),
    "GET /.well-known/oauth-protected-resource/mcp": () => Response.json({ resource: `${TARGET}/mcp` }),
    "POST /mcp": () => new Response(null, {
      status: 401,
      headers: { "WWW-Authenticate": `Bearer realm="OAuth", resource_metadata="${TARGET}/.well-known/oauth-protected-resource/mcp"` },
    }),
  };
}

function fakeFetch(routes: Record<string, Route>, calls: Request[] = []): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    calls.push(request);
    const url = new URL(request.url);
    const route = routes[`${request.method} ${url.origin === TARGET ? url.pathname : url.href}`];
    if (!route) return new Response("Not found", { status: 404 });
    return route(request);
  }) as typeof fetch;
}

function options(routes: Record<string, Route>) {
  return { target: TARGET, fetcher: fakeFetch(routes), slowMs: 3_000, timeoutMs: 5_000, now: () => 0 };
}

class MemoryKv {
  values = new Map<string, string>();
  async get(key: string, type?: "json") {
    const value = this.values.get(key);
    if (value === undefined) return null;
    return type === "json" ? JSON.parse(value) as unknown : value;
  }
  async put(key: string, value: string) { this.values.set(key, value); }
}

describe("monitor endpoint checks", () => {
  it("passes every check against a healthy deployment", async () => {
    const results = await runEndpointChecks(options(healthyRoutes()));
    expect(results.map((result) => [result.name, result.status])).toEqual([
      ["liveness", "pass"],
      ["readiness", "pass"],
      ["landing", "pass"],
      ["oauth_metadata", "pass"],
      ["resource_metadata", "pass"],
      ["mcp_auth_wall", "pass"],
    ]);
    expect(overallStatus(results)).toBe("pass");
  });

  it("fails when /mcp stops requiring authentication", async () => {
    const routes = { ...healthyRoutes(), "POST /mcp": () => Response.json({ jsonrpc: "2.0", id: 1, result: {} }) };
    const results = await runEndpointChecks(options(routes));
    expect(results.find((result) => result.name === "mcp_auth_wall")).toMatchObject({ status: "fail", detail: "expected HTTP 401, got 200" });
    expect(overallStatus(results)).toBe("fail");
  });

  it("names failing readiness components", async () => {
    const routes = {
      ...healthyRoutes(),
      "GET /health/ready": () => Response.json({ status: "fail", checks: { kv: { ok: false }, encryptionKey: { ok: true } } }, { status: 503 }),
    };
    const results = await runEndpointChecks(options(routes));
    expect(results.find((result) => result.name === "readiness")).toMatchObject({ status: "fail", detail: "HTTP 503, failing: kv" });
  });

  it("flags issuer mismatches and network errors", async () => {
    const routes = {
      ...healthyRoutes(),
      "GET /.well-known/oauth-authorization-server": () => Response.json({ issuer: "https://evil.example", authorization_endpoint: "x", token_endpoint: "y" }),
      "GET /": () => { throw new TypeError("connection reset"); },
    };
    const results = await runEndpointChecks(options(routes));
    expect(results.find((result) => result.name === "oauth_metadata")?.detail).toBe("issuer does not match the deployment origin");
    expect(results.find((result) => result.name === "landing")).toMatchObject({ status: "fail", detail: "network error (TypeError)" });
  });

  it("warns on slow responses without failing", async () => {
    let tick = 0;
    const results = await runEndpointChecks({ ...options(healthyRoutes()), now: () => (tick += 2_000) });
    expect(results.every((result) => result.status === "warn")).toBe(true);
    expect(overallStatus(results)).toBe("warn");
  });
});

describe("monitor error-rate check", () => {
  const base = { accountId: "acct", apiToken: "token", dataset: "mailboxer_metrics", windowMinutes: 15, maxErrorRate: 0.2, minEvents: 10, now: () => 0 };

  it("fails when tool errors exceed the threshold and ignores low volume", async () => {
    const calls: Request[] = [];
    const fetcher = fakeFetch({
      "POST https://api.cloudflare.com/client/v4/accounts/acct/analytics_engine/sql": () => Response.json({
        data: [{ kind: "http", total: 4, errors: 4 }, { kind: "tool", total: "40", errors: "12" }],
      }),
    }, calls);
    const results = await checkErrorRate({ ...base, fetcher });
    expect(results).toEqual([
      expect.objectContaining({ name: "error_rate_http", status: "pass" }),
      expect.objectContaining({ name: "error_rate_tool", status: "fail", detail: "12/40 errors in 15m (30.0%)" }),
    ]);
    expect(calls[0]?.headers.get("Authorization")).toBe("Bearer token");
    expect(await calls[0]?.text()).toContain("FROM mailboxer_metrics WHERE timestamp > NOW() - INTERVAL '15' MINUTE");
  });

  it("downgrades API failures to a warning", async () => {
    const results = await checkErrorRate({ ...base, fetcher: fakeFetch({}) });
    expect(results).toEqual([expect.objectContaining({ name: "error_rate", status: "warn" })]);
  });

  it("rejects dataset names that could alter the query", async () => {
    await expect(checkErrorRate({ ...base, dataset: "x; DROP", fetcher: fakeFetch({}) })).rejects.toThrow("Invalid dataset name");
  });
});

describe("monitor alert policy", () => {
  const policy: AlertPolicy = { failureThreshold: 2, reminderMs: 60_000 };
  const failing: CheckResult[] = [{ name: "liveness", status: "fail", latencyMs: 10, detail: "HTTP 502" }];

  it("opens an alert after consecutive failures, reminds, then recovers", () => {
    let step = advanceState(INITIAL_STATE, "fail", failing, 0, policy);
    expect(step.notify).toBeUndefined();
    step = advanceState(step.state, "fail", failing, 1_000, policy);
    expect(step.notify).toBe("down");
    step = advanceState(step.state, "fail", failing, 30_000, policy);
    expect(step.notify).toBeUndefined();
    step = advanceState(step.state, "fail", failing, 61_000, policy);
    expect(step.notify).toBe("reminder");
    step = advanceState(step.state, "pass", [], 62_000, policy);
    expect(step.notify).toBe("recovered");
    expect(step.state).toMatchObject({ alerting: false, consecutiveFailures: 0 });
  });

  it("does not alert on a single blip or on warnings", () => {
    let step = advanceState(INITIAL_STATE, "fail", failing, 0, policy);
    step = advanceState(step.state, "warn", [], 1, policy);
    step = advanceState(step.state, "fail", failing, 2, policy);
    expect(step.notify).toBeUndefined();
  });

  it("formats a readable alert", () => {
    expect(formatAlert("down", TARGET, failing)).toBe("🚨 mailboxer is failing on mailboxer.example\n❌ liveness: HTTP 502 (10ms)");
  });
});

describe("monitor run", () => {
  it("persists state and posts a webhook once the failure threshold is reached", async () => {
    const kv = new MemoryKv();
    const webhooks: unknown[] = [];
    const routes: Record<string, Route> = {
      ...healthyRoutes(),
      "GET /health": () => new Response("down", { status: 502 }),
      "POST https://hooks.example/alert": async (request) => { webhooks.push(await request.json()); return new Response("ok"); },
    };
    const env: MonitorEnv = {
      MONITOR_STATE: kv as unknown as KVNamespace,
      TARGET_URL: `${TARGET}/anything`,
      FAILURE_THRESHOLD: "2",
      ALERT_WEBHOOK_URL: "https://hooks.example/alert",
    };
    const quiet = console.log;
    console.log = () => undefined;
    try {
      await runMonitor(env, fakeFetch(routes), () => 1_000);
      expect(webhooks).toHaveLength(0);
      const state = await runMonitor(env, fakeFetch(routes), () => 2_000);
      expect(state).toMatchObject({ alerting: true, consecutiveFailures: 2 });
    } finally {
      console.log = quiet;
    }
    expect(webhooks).toEqual([expect.objectContaining({ event: "down", text: expect.stringContaining("liveness: HTTP 502") })]);
    expect(JSON.parse(kv.values.get("state:v1") ?? "{}")).toMatchObject({ alerting: true });
  });
});
