import { getCredentialsEncryptionSecret } from "./config";
import type { AppEnv } from "./types";

/**
 * Sign-in throttling.
 *
 * Two layers protect the authorization form:
 * - a per-client-IP limiter (Workers Rate Limiting binding) that slows down
 *   scripted lookups, verifications and password guesses from one source;
 * - a per-account failure counter in KV that locks an address after repeated
 *   wrong passwords, whatever IP or OAuth state the attempts come from.
 *
 * Without the second layer, anyone could open unlimited authorization states
 * (five attempts each) and guess a saved password offline from the mail
 * provider's own lockouts, because saved passwords are compared locally.
 */

const FAILURE_KEY_PREFIX = "mail:auth-failures:v1:";
const FAILURE_KEY_CONTEXT = "email-mcp auth failure counter v1\u0000";
export const MAX_ACCOUNT_FAILURES = 10;
export const ACCOUNT_LOCKOUT_SECONDS = 15 * 60;

export interface RateLimiterBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

type RateLimitEnv = Pick<AppEnv, "OAUTH_KV" | "MAIL_CREDENTIALS_ENCRYPTION_KEY"> & {
  AUTH_RATE_LIMITER?: RateLimiterBinding;
};

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/gu, "");
}

async function failureKey(env: RateLimitEnv, address: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(getCredentialsEncryptionSecret(env)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, encoder.encode(`${FAILURE_KEY_CONTEXT}${address.trim().toLowerCase()}`));
  return `${FAILURE_KEY_PREFIX}${base64UrlEncode(new Uint8Array(digest))}`;
}

async function failureCount(env: RateLimitEnv, key: string): Promise<number> {
  const value = Number(await env.OAUTH_KV.get(key));
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

export async function isAccountLocked(env: RateLimitEnv, address: string): Promise<boolean> {
  if (!address) return false;
  return await failureCount(env, await failureKey(env, address)) >= MAX_ACCOUNT_FAILURES;
}

export async function recordAccountFailure(env: RateLimitEnv, address: string): Promise<void> {
  if (!address) return;
  const key = await failureKey(env, address);
  const count = await failureCount(env, key);
  // KV is eventually consistent, so this counter is approximate under
  // concurrency; the IP limiter bounds the burst that can slip through.
  await env.OAUTH_KV.put(key, String(count + 1), { expirationTtl: ACCOUNT_LOCKOUT_SECONDS });
}

export async function clearAccountFailures(env: RateLimitEnv, address: string): Promise<void> {
  if (!address) return;
  await env.OAUTH_KV.delete(await failureKey(env, address));
}

function clientIp(request: Request): string {
  return request.headers.get("CF-Connecting-IP")?.trim() || "unknown";
}

/** Returns false when this client IP has sent too many sign-in attempts. */
export async function allowSignInAttempt(env: RateLimitEnv, request: Request): Promise<boolean> {
  if (!env.AUTH_RATE_LIMITER) return true;
  try {
    const { success } = await env.AUTH_RATE_LIMITER.limit({ key: `authorize:${clientIp(request)}` });
    return success;
  } catch {
    // Fail open: the per-account lockout still applies.
    return true;
  }
}
