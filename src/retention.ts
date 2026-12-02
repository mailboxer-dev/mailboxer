/**
 * Data retention: account deletion and the inactivity purge.
 *
 * An account's saved sign-in details are deleted when the person asks or after
 * INACTIVE_ACCOUNT_DAYS without any sign-in or token issue or refresh. Deleting an account removes its encrypted record, its address index
 * entry when that entry points at it, its activity marker, and every OAuth
 * grant and token issued for it.
 */
import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { ACCOUNT_KEY_PREFIX, addressRecordKey, addressRecordsPrefix, loadAccountRecord, newIndexKey, normalizeAddress } from "./accounts";
import { getCredentialsEncryptionSecret } from "./config";
import { logEvent } from "./telemetry";
import type { AccountRecord, AppEnv } from "./types";

export const INACTIVE_ACCOUNT_DAYS = 365;
const DAY_MS = 24 * 60 * 60 * 1000;
const ACTIVITY_KEY_PREFIX = "mail:account-activity:v1:";
const SWEEP_CURSOR_KEY = "mail:retention-sweep-cursor:v1";
/** "running" during the one full pass that indexes records saved before the address index, then "done". */
const ADDRESS_BACKFILL_KEY = "mail:address-index-backfill:v1";
/** Keys written by earlier versions that no code reads any more. */
export const ORPHANED_KEY_PREFIXES = [
  "mail:account-vault:v2:",
  "mail:account-index:v2:",
  "mail:account-email-index:v2:",
] as const;
/** Accounts examined per scheduled run, to stay well within subrequest limits. */
const SWEEP_BATCH = 200;

export type GrantHelpers = Pick<OAuthHelpers, "listUserGrants" | "revokeGrant">;
type RetentionEnv = Pick<AppEnv, "OAUTH_KV" | "MAIL_CREDENTIALS_ENCRYPTION_KEY">;

function activityKey(userId: string): string {
  return `${ACTIVITY_KEY_PREFIX}${userId}`;
}

function day(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/**
 * Records that an account was used today. Called on sign-in and on every token
 * issue or refresh; writes at most once a day per account.
 */
export async function touchAccountActivity(env: Pick<AppEnv, "OAUTH_KV">, userId: string, now = new Date()): Promise<void> {
  try {
    const key = activityKey(userId);
    const today = day(now);
    if (await env.OAUTH_KV.get(key) === today) return;
    await env.OAUTH_KV.put(key, today);
  } catch (error) {
    // Activity tracking must never block a sign-in or a token refresh.
    logEvent("warn", "account_activity_write_failed", { error_type: error instanceof Error ? error.name : "UnknownError" });
  }
}

async function revokeAllGrants(oauth: GrantHelpers, userId: string): Promise<number> {
  let revoked = 0;
  let cursor: string | undefined;
  do {
    const page = await oauth.listUserGrants(userId, cursor ? { cursor } : {});
    for (const grant of page.items) {
      await oauth.revokeGrant(grant.id, userId);
      revoked += 1;
    }
    cursor = page.cursor;
  } while (cursor);
  return revoked;
}

/** Deletes everything stored for one account. Safe to call twice. */
export async function deleteAccountData(env: RetentionEnv, oauth: GrantHelpers, userId: string, address?: string): Promise<void> {
  const secret = getCredentialsEncryptionSecret(env);
  let knownAddress = address;
  if (!knownAddress) {
    try {
      knownAddress = (await loadAccountRecord(env as AppEnv, userId))?.account.address;
    } catch {
      // An unreadable record is still deleted below.
    }
  }
  if (knownAddress) {
    const index = await newIndexKey(knownAddress, secret);
    if (await env.OAUTH_KV.get(index) === userId) await env.OAUTH_KV.delete(index);
    await env.OAUTH_KV.delete(await addressRecordKey(knownAddress, userId, secret));
  }
  await revokeAllGrants(oauth, userId);
  await env.OAUTH_KV.delete(`${ACCOUNT_KEY_PREFIX}${userId}`);
  await env.OAUTH_KV.delete(activityKey(userId));
}

/**
 * Every saved account record for an address, from the address index. Records
 * saved before that index existed are found through the email index (the
 * latest one) until the scheduled sweep has indexed them all.
 */
export async function findAccountsByAddress(env: RetentionEnv, address: string): Promise<AccountRecord[]> {
  const secret = getCredentialsEncryptionSecret(env);
  const wanted = normalizeAddress(address);
  const prefix = await addressRecordsPrefix(wanted, secret);
  const userIds = new Set<string>();
  const latest = await env.OAUTH_KV.get(await newIndexKey(wanted, secret));
  if (latest) userIds.add(latest);
  let cursor: string | undefined;
  do {
    const page = await env.OAUTH_KV.list({ prefix, ...(cursor ? { cursor } : {}) });
    for (const key of page.keys) userIds.add(key.name.slice(prefix.length));
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  const found: AccountRecord[] = [];
  for (const userId of userIds) {
    try {
      const record = await loadAccountRecord(env as AppEnv, userId);
      if (record && normalizeAddress(record.account.address) === wanted) found.push(record);
    } catch {
      continue;
    }
  }
  return found;
}

export interface SweepResult {
  examined: number;
  started: number;
  deleted: number;
  orphansDeleted: number;
}

/**
 * One scheduled pass of the inactivity purge. Accounts without an activity
 * marker (saved before tracking existed) get one dated today, so their year
 * starts now rather than ending at once. Resumes where the last run stopped.
 */
export async function sweepInactiveAccounts(env: RetentionEnv, oauth: GrantHelpers, now = new Date()): Promise<SweepResult> {
  const result: SweepResult = { examined: 0, started: 0, deleted: 0, orphansDeleted: 0 };
  const cutoff = now.getTime() - INACTIVE_ACCOUNT_DAYS * DAY_MS;
  const cursor = await env.OAUTH_KV.get(SWEEP_CURSOR_KEY) ?? undefined;
  // Index existing records by address during one full pass, started from the
  // beginning so that no record is skipped.
  let backfill = await env.OAUTH_KV.get(ADDRESS_BACKFILL_KEY);
  if (!backfill && !cursor) {
    backfill = "running";
    await env.OAUTH_KV.put(ADDRESS_BACKFILL_KEY, backfill);
  }
  const secret = getCredentialsEncryptionSecret(env);
  const page = await env.OAUTH_KV.list({ prefix: ACCOUNT_KEY_PREFIX, limit: SWEEP_BATCH, ...(cursor ? { cursor } : {}) });
  for (const key of page.keys) {
    const userId = key.name.slice(ACCOUNT_KEY_PREFIX.length);
    result.examined += 1;
    if (backfill === "running") {
      try {
        const record = await loadAccountRecord(env as AppEnv, userId);
        if (record) await env.OAUTH_KV.put(await addressRecordKey(record.account.address, userId, secret), "1");
      } catch {
        // An unreadable record has no address to index; the purge still applies to it.
      }
    }
    const lastActive = await env.OAUTH_KV.get(activityKey(userId));
    if (!lastActive) {
      await env.OAUTH_KV.put(activityKey(userId), day(now));
      result.started += 1;
      continue;
    }
    const lastActiveMs = Date.parse(`${lastActive}T00:00:00Z`);
    if (Number.isFinite(lastActiveMs) && lastActiveMs < cutoff) {
      await deleteAccountData(env, oauth, userId);
      result.deleted += 1;
    }
  }
  if (page.list_complete) {
    await env.OAUTH_KV.delete(SWEEP_CURSOR_KEY);
    if (backfill === "running") await env.OAUTH_KV.put(ADDRESS_BACKFILL_KEY, "done");
  }
  else await env.OAUTH_KV.put(SWEEP_CURSOR_KEY, page.cursor);

  for (const prefix of ORPHANED_KEY_PREFIXES) {
    const orphans = await env.OAUTH_KV.list({ prefix, limit: SWEEP_BATCH });
    for (const key of orphans.keys) {
      await env.OAUTH_KV.delete(key.name);
      result.orphansDeleted += 1;
    }
  }
  logEvent("info", "retention_sweep", { examined: result.examined, started: result.started, deleted: result.deleted, orphans_deleted: result.orphansDeleted });
  return result;
}
