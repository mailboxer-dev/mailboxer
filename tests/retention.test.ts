import { describe, expect, it } from "vitest";
import { commitAccountDraft, newAccountDraft, findAccountDraftByEmail, loadAccountRecord } from "../src/accounts";
import {
  deleteAccountData,
  findAccountsByAddress,
  sweepInactiveAccounts,
  touchAccountActivity,
  type GrantHelpers,
} from "../src/retention";
import type { AppEnv, StoredMailAccount } from "../src/types";

class MemoryKv {
  readonly values = new Map<string, string>();

  async put(key: string, value: string): Promise<void> {
    this.values.set(key, value);
  }

  async get(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }

  async delete(key: string): Promise<void> {
    this.values.delete(key);
  }

  async list(options: { prefix?: string; limit?: number; cursor?: string }) {
    const names = [...this.values.keys()].filter((name) => name.startsWith(options.prefix ?? "")).sort();
    const start = options.cursor ? Number(options.cursor) : 0;
    const limit = options.limit ?? 1000;
    const slice = names.slice(start, start + limit);
    const complete = start + limit >= names.length;
    return { keys: slice.map((name) => ({ name })), list_complete: complete, cursor: complete ? "" : String(start + limit) };
  }
}

function env(kv = new MemoryKv()): AppEnv {
  return {
    OAUTH_KV: kv as unknown as KVNamespace,
    MAIL_CREDENTIALS_ENCRYPTION_KEY: "test-account-vault-key-that-is-at-least-32-characters",
  } as AppEnv;
}

function account(seed: string, host = seed): StoredMailAccount {
  return {
    accountId: `acct_${seed.padEnd(22, "x").slice(0, 22)}`,
    preset: "custom",
    address: `${seed.split("-")[0]}@example.com`,
    capabilities: { mail: true, calendar: false, contacts: false },
    config: {
      email: `${seed.split("-")[0]}@example.com`,
      imapHost: `imap-${host}.example.com`,
      imapPort: 993,
      imapTlsMode: "implicit",
      imapUser: seed,
      password: "imap-password",
      smtpHost: `smtp-${host}.example.com`,
      smtpPort: 587,
      smtpTlsMode: "starttls",
      smtpUser: seed,
      smtpPassword: "smtp-password",
    },
  };
}

/** Grants stored the way the OAuth provider stores them, so revocation can be checked. */
function grants(kv: MemoryKv): GrantHelpers {
  return {
    listUserGrants: async (userId: string) => ({
      items: [...kv.values.keys()].filter((key) => key.startsWith(`grant:${userId}:`)).map((key) => ({ id: key.split(":")[2] })),
    }),
    revokeGrant: async (grantId: string, userId: string) => {
      for (const key of [...kv.values.keys()]) {
        if (key === `grant:${userId}:${grantId}` || key.startsWith(`token:${userId}:${grantId}:`)) kv.values.delete(key);
      }
    },
  } as unknown as GrantHelpers;
}

const DAY = 24 * 60 * 60 * 1000;

describe("account deletion", () => {
  it("removes the record, its index entry, its activity and every grant and token", async () => {
    const kv = new MemoryKv();
    const testEnv = env(kv);
    const record = await commitAccountDraft(testEnv, newAccountDraft(account("alice")));
    await touchAccountActivity(testEnv, record.userId);
    kv.values.set(`grant:${record.userId}:g1`, "{}");
    kv.values.set(`token:${record.userId}:g1:t1`, "{}");
    kv.values.set("grant:usr_someoneelse:g9", "{}");

    await deleteAccountData(testEnv, grants(kv), record.userId);

    expect(await loadAccountRecord(testEnv, record.userId)).toBeNull();
    expect(await findAccountDraftByEmail(testEnv, "alice@example.com")).toBeNull();
    expect([...kv.values.keys()]).toEqual(["grant:usr_someoneelse:g9"]);
  });

  it("leaves the address index alone when it points at another record", async () => {
    const kv = new MemoryKv();
    const testEnv = env(kv);
    const first = await commitAccountDraft(testEnv, newAccountDraft(account("bob-a", "a")));
    const second = await commitAccountDraft(testEnv, newAccountDraft(account("bob-b", "b")), { claimAddress: true });

    await deleteAccountData(testEnv, grants(kv), first.userId);

    expect((await findAccountDraftByEmail(testEnv, "bob@example.com"))?.userId).toBe(second.userId);
  });

  it("finds every record saved for an address", async () => {
    const testEnv = env();
    const first = await commitAccountDraft(testEnv, newAccountDraft(account("carol-a", "a")));
    const second = await commitAccountDraft(testEnv, newAccountDraft(account("carol-b", "b")), { claimAddress: true });
    await commitAccountDraft(testEnv, newAccountDraft(account("dave")));

    const found = await findAccountsByAddress(testEnv, " CAROL@example.com ");
    expect(found.map((record) => record.userId).sort()).toEqual([first.userId, second.userId].sort());
  });
});

describe("address index", () => {
  it("lists records by address without reading the others, and forgets deleted ones", async () => {
    const kv = new MemoryKv();
    const testEnv = env(kv);
    const first = await commitAccountDraft(testEnv, newAccountDraft(account("gina-a", "a")));
    const second = await commitAccountDraft(testEnv, newAccountDraft(account("gina-b", "b")), { claimAddress: true });
    await commitAccountDraft(testEnv, newAccountDraft(account("hank")));
    const listed: string[] = [];
    const list = kv.list.bind(kv);
    kv.list = async (options) => {
      listed.push(options.prefix ?? "");
      return list(options);
    };

    expect((await findAccountsByAddress(testEnv, "gina@example.com")).map((record) => record.userId).sort()).toEqual([first.userId, second.userId].sort());
    expect(listed.every((prefix) => prefix.startsWith("mail:account-address:v1:"))).toBe(true);

    await deleteAccountData(testEnv, grants(kv), second.userId);
    expect((await findAccountsByAddress(testEnv, "gina@example.com")).map((record) => record.userId)).toEqual([first.userId]);
  });

  it("indexes records saved before the address index on one full sweep", async () => {
    const kv = new MemoryKv();
    const testEnv = env(kv);
    const older = await commitAccountDraft(testEnv, newAccountDraft(account("ivy-a", "a")));
    const newer = await commitAccountDraft(testEnv, newAccountDraft(account("ivy-b", "b")), { claimAddress: true });
    for (const key of [...kv.values.keys()]) if (key.startsWith("mail:account-address:v1:")) kv.values.delete(key);
    // Before the sweep, only the record the email index names is found.
    expect((await findAccountsByAddress(testEnv, "ivy@example.com")).map((record) => record.userId)).toEqual([newer.userId]);

    await sweepInactiveAccounts(testEnv, grants(kv));
    expect(kv.values.get("mail:address-index-backfill:v1")).toBe("done");
    expect((await findAccountsByAddress(testEnv, "ivy@example.com")).map((record) => record.userId).sort()).toEqual([older.userId, newer.userId].sort());
  });
});

describe("inactivity purge", () => {
  it("writes activity at most once a day", async () => {
    const kv = new MemoryKv();
    const now = new Date("2026-12-02T10:00:00Z");
    await touchAccountActivity(env(kv), "usr_x", now);
    expect(kv.values.get("mail:account-activity:v1:usr_x")).toBe("2026-12-02");
    kv.values.set("mail:account-activity:v1:usr_x", "2026-12-02");
    await touchAccountActivity(env(kv), "usr_x", new Date("2026-12-02T23:00:00Z"));
    expect(kv.values.get("mail:account-activity:v1:usr_x")).toBe("2026-12-02");
  });

  it("starts the clock for accounts saved before tracking, then deletes them after a year without use", async () => {
    const kv = new MemoryKv();
    const testEnv = env(kv);
    const idle = await commitAccountDraft(testEnv, newAccountDraft(account("erin")));
    const active = await commitAccountDraft(testEnv, newAccountDraft(account("frank")));
    const start = new Date("2026-12-02T03:17:00Z");

    const first = await sweepInactiveAccounts(testEnv, grants(kv), start);
    expect(first).toMatchObject({ examined: 2, started: 2, deleted: 0 });

    await touchAccountActivity(testEnv, active.userId, new Date(start.getTime() + 300 * DAY));
    const later = await sweepInactiveAccounts(testEnv, grants(kv), new Date(start.getTime() + 366 * DAY));
    expect(later).toMatchObject({ examined: 2, deleted: 1 });
    expect(await loadAccountRecord(testEnv, idle.userId)).toBeNull();
    expect(await loadAccountRecord(testEnv, active.userId)).not.toBeNull();
  });

  it("deletes keys left by earlier versions that nothing reads", async () => {
    const kv = new MemoryKv();
    kv.values.set("mail:account-vault:v2:usr_old", "ciphertext");
    kv.values.set("mail:account-index:v2:abc", "usr_old");
    kv.values.set("mail:account-email-index:v2:def", "usr_old");
    kv.values.set("client:keep", "{}");

    const result = await sweepInactiveAccounts(env(kv), grants(kv));
    expect(result.orphansDeleted).toBe(3);
    expect([...kv.values.keys()].sort()).toEqual(["client:keep", "mail:address-index-backfill:v1"]);
  });
});
