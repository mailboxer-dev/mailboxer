import { getCredentialsEncryptionSecret } from "./config";
import { errorTypeOf, workerVersion } from "./telemetry";
import type { AppEnv } from "./types";

export const READINESS_PATH = "/health/ready";
const KV_PROBE_KEY = "health:probe";

export interface ReadinessCheck {
  ok: boolean;
  latencyMs?: number;
  error?: string;
}

export interface ReadinessReport {
  status: "ok" | "fail";
  version: string;
  checks: Record<"kv" | "encryptionKey", ReadinessCheck>;
}

async function checkKv(env: Pick<AppEnv, "OAUTH_KV">): Promise<ReadinessCheck> {
  if (!env.OAUTH_KV) return { ok: false, error: "binding_missing" };
  const started = Date.now();
  try {
    // A read of a key that is never written proves the binding answers without
    // touching OAuth records or spending a KV write per probe.
    await env.OAUTH_KV.get(KV_PROBE_KEY);
    return { ok: true, latencyMs: Date.now() - started };
  } catch (error) {
    return { ok: false, latencyMs: Date.now() - started, error: errorTypeOf(error) };
  }
}

function checkEncryptionKey(env: Pick<AppEnv, "MAIL_CREDENTIALS_ENCRYPTION_KEY">): ReadinessCheck {
  try {
    getCredentialsEncryptionSecret(env);
    return { ok: true };
  } catch {
    return { ok: false, error: "not_configured" };
  }
}

export async function readinessReport(env: Pick<AppEnv, "OAUTH_KV" | "MAIL_CREDENTIALS_ENCRYPTION_KEY">): Promise<ReadinessReport> {
  const checks = {
    kv: await checkKv(env),
    encryptionKey: checkEncryptionKey(env),
  };
  return {
    status: Object.values(checks).every((check) => check.ok) ? "ok" : "fail",
    version: workerVersion(),
    checks,
  };
}

export async function readinessResponse(request: Request, env: Pick<AppEnv, "OAUTH_KV" | "MAIL_CREDENTIALS_ENCRYPTION_KEY">): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  const report = await readinessReport(env);
  const status = report.status === "ok" ? 200 : 503;
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
  return new Response(request.method === "HEAD" ? null : JSON.stringify(report), { status, headers });
}
