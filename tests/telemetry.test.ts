import { describe, expect, it, vi } from "vitest";
import { instrumentedFetch } from "../src/index";
import { readinessReport } from "../src/health";
import { publicError, textResult, withToolSpan } from "../src/mcp-helpers";
import { errorTypeOf, recordMetric, routeBucket } from "../src/telemetry";
import { SmtpProtocolError } from "../src/smtp/client";
import type { AppEnv } from "../src/types";

function fakeSink() {
  const points: AnalyticsEngineDataPoint[] = [];
  return { points, sink: { writeDataPoint: (point?: AnalyticsEngineDataPoint) => { if (point) points.push(point); } } as AnalyticsEngineDataset };
}

function captureLogs() {
  const lines: Record<string, unknown>[] = [];
  const push = (value: unknown) => { try { lines.push(JSON.parse(String(value)) as Record<string, unknown>); } catch { /* not structured */ } };
  const spies = [
    vi.spyOn(console, "log").mockImplementation(push),
    vi.spyOn(console, "warn").mockImplementation(push),
    vi.spyOn(console, "error").mockImplementation(push),
  ];
  return { lines, restore: () => spies.forEach((spy) => spy.mockRestore()) };
}

const context = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;

describe("telemetry", () => {
  it("buckets routes into a fixed, low-cardinality set", () => {
    expect(routeBucket("/mcp")).toBe("mcp");
    expect(routeBucket("/authorize")).toBe("authorize");
    expect(routeBucket("/oauth/token")).toBe("oauth.token");
    expect(routeBucket("/.well-known/oauth-protected-resource/mcp")).toBe("well-known.oauth-pr");
    expect(routeBucket("/health/ready")).toBe("health");
    expect(routeBucket("/")).toBe("landing");
    expect(routeBucket("/wp-admin/owner@example.com")).toBe("other");
  });

  it("writes Analytics Engine points without free-form values", () => {
    const { points, sink } = fakeSink();
    recordMetric({ kind: "tool", name: "send_email", outcome: "error", durationMs: 12.6, errorType: "SmtpProtocolError" }, sink);
    expect(points).toHaveLength(1);
    expect(points[0]).toMatchObject({
      indexes: ["tool"],
      blobs: ["tool", "send_email", "error", "SmtpProtocolError", "", expect.any(String)],
      doubles: [13, 0],
    });
  });

  it("never lets a failing sink break the caller", () => {
    const sink = { writeDataPoint: () => { throw new Error("boom"); } } as unknown as AnalyticsEngineDataset;
    expect(() => recordMetric({ kind: "http", name: "mcp", outcome: "ok", durationMs: 1 }, sink)).not.toThrow();
  });

  it("names subclassed errors by their class", () => {
    expect(errorTypeOf(new SmtpProtocolError("550 rejected"))).toBe("SmtpProtocolError");
    expect(errorTypeOf("text")).toBe("UnknownError");
  });

  it("logs tool outcomes with the error class but no message content", async () => {
    const logs = captureLogs();
    try {
      await withToolSpan("list_messages", async () => textResult({ messages: [] }));
      await withToolSpan("send_email", async () => {
        try {
          throw new SmtpProtocolError("550 mailbox owner@example.com unavailable");
        } catch (error) {
          return textResult({ error: publicError(error) }, true);
        }
      });
    } finally {
      logs.restore();
    }
    const tools = logs.lines.filter((line) => line.event === "mcp_tool_completed");
    expect(tools).toHaveLength(2);
    expect(tools[0]).toMatchObject({ level: "info", tool: "list_messages", outcome: "ok" });
    expect(tools[1]).toMatchObject({ level: "warn", tool: "send_email", outcome: "error", error_type: "SmtpProtocolError" });
    expect(JSON.stringify(tools)).not.toContain("owner@example.com");
  });
});

describe("readiness and request instrumentation", () => {
  const kv = { get: async () => null } as unknown as KVNamespace;
  const goodEnv = { OAUTH_KV: kv, MAIL_CREDENTIALS_ENCRYPTION_KEY: "a-secure-test-encryption-key-with-32-chars" } as unknown as AppEnv;

  it("reports ready when KV answers and the encryption key is configured", async () => {
    const report = await readinessReport(goodEnv);
    expect(report.status).toBe("ok");
    expect(report.checks.kv.ok).toBe(true);
    expect(report.checks.encryptionKey.ok).toBe(true);
  });

  it("fails readiness without revealing configuration values", async () => {
    const failingKv = { get: async () => { throw new TypeError("KV down"); } } as unknown as KVNamespace;
    const report = await readinessReport({ OAUTH_KV: failingKv, MAIL_CREDENTIALS_ENCRYPTION_KEY: "short" });
    expect(report.status).toBe("fail");
    expect(report.checks.kv).toMatchObject({ ok: false, error: "TypeError" });
    expect(report.checks.encryptionKey).toEqual({ ok: false, error: "not_configured" });
  });

  it("serves /health/ready ahead of OAuth routing with no-store caching", async () => {
    const next = vi.fn(async () => new Response("should not be called"));
    const logs = captureLogs();
    let response: Response;
    try {
      response = await instrumentedFetch(new Request("https://mcp.example/health/ready"), goodEnv, context, next);
    } finally {
      logs.restore();
    }
    expect(next).not.toHaveBeenCalled();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ status: "ok" });
    expect(logs.lines).toContainEqual(expect.objectContaining({ event: "http_request", route: "health", status: 200 }));
  });

  it("logs 5xx responses as errors with the route bucket only", async () => {
    const logs = captureLogs();
    try {
      await instrumentedFetch(
        new Request("https://mcp.example/oauth/token?code=secret"),
        goodEnv,
        context,
        async () => new Response("bad gateway", { status: 502 }),
      );
    } finally {
      logs.restore();
    }
    const record = logs.lines.find((line) => line.event === "http_request");
    expect(record).toMatchObject({ level: "error", route: "oauth.token", method: "GET", status: 502 });
    expect(JSON.stringify(record)).not.toContain("secret");
  });
});
