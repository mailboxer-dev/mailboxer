import { describe, expect, it, vi } from "vitest";
import { ServerRefusedError } from "../src/network";
import {
  AccountError,
  commitAccountDraft,
  findAccountDraft,
  findAccountDraftByEmail,
  newAccountDraft,
  resolveAccount,
  verifyAccountSubmission,
} from "../src/accounts";
import type { AppEnv, StoredMailAccount } from "../src/types";

class MemoryKv {
  readonly values = new Map<string, string>();

  async put(key: string, value: string): Promise<void> {
    this.values.set(key, value);
  }

  async get(key: string, type?: "json"): Promise<unknown> {
    const value = this.values.get(key);
    if (value === undefined) return null;
    return type === "json" ? JSON.parse(value) as unknown : value;
  }

  async delete(key: string): Promise<void> {
    this.values.delete(key);
  }
}

function env(kv = new MemoryKv()): AppEnv {
  return {
    OAUTH_KV: kv as unknown as KVNamespace,
    MAIL_CREDENTIALS_ENCRYPTION_KEY: "test-account-vault-key-that-is-at-least-32-characters",
  } as AppEnv;
}

function account(seed: string, capabilities = { mail: true, calendar: false, contacts: false }): StoredMailAccount {
  return {
    accountId: `acct_${seed.padEnd(22, "x").slice(0, 22)}`,
    preset: "custom",
    address: `${seed}@example.com`,
    capabilities,
    config: {
      email: `${seed}@example.com`,
      imapHost: `imap-${seed}.example.com`,
      imapPort: 993,
      imapTlsMode: "implicit",
      imapUser: seed,
      password: "imap-password",
      smtpHost: `smtp-${seed}.example.com`,
      smtpPort: 587,
      smtpTlsMode: "starttls",
      smtpUser: seed,
      smtpPassword: "smtp-password",
    },
  };
}

describe("single-account storage", () => {
  it("returns no draft for a verified account that is not attached yet", async () => {
    await expect(findAccountDraft(env(), account("new"))).resolves.toBeNull();
  });

  it("encrypts one account, resolves only version 3 grants, and hides credentials", async () => {
    const kv = new MemoryKv();
    const environment = env(kv);
    const draft = newAccountDraft(account("one"));
    const record = await commitAccountDraft(environment, draft);
    expect((await findAccountDraftByEmail(environment, " ONE@EXAMPLE.COM "))?.userId).toBe(record.userId);
    const selected = await resolveAccount(environment, { userId: record.userId, accountVersion: 3, scopes: [] }, "mail");
    expect(selected.account.accountId).toBe(draft.account.accountId);
    expect(JSON.stringify(selected.summary)).not.toContain("password");
    expect([...kv.values.values()].join(" ")).not.toContain(draft.account.config.password);
    await expect(resolveAccount(environment, { userId: record.userId, scopes: [] })).rejects.toThrow("Reconnect");
    await expect(resolveAccount(environment, { userId: record.userId, accountVersion: 3, scopes: [] }, "calendar")).rejects.toThrow("does not support calendar");
    await expect(commitAccountDraft(environment, draft)).rejects.toThrow("changed");
  });

  it("keeps different accounts in separate records", async () => {
    const environment = env();
    const first = await commitAccountDraft(environment, newAccountDraft(account("one")));
    const second = await commitAccountDraft(environment, newAccountDraft(account("two")));
    expect(first.userId).not.toBe(second.userId);
    const selected = await resolveAccount(environment, { userId: first.userId, accountVersion: 3, scopes: [] });
    expect(selected.account.address).toBe(first.account.address);
    await expect(commitAccountDraft(environment, newAccountDraft(first.account))).rejects.toThrow("already configured");
  });

  it("still opens records saved with a free-text label", async () => {
    const environment = env();
    const record = await commitAccountDraft(environment, newAccountDraft({ ...account("old"), label: "Personal" }));
    const selected = await resolveAccount(environment, { userId: record.userId, accountVersion: 3, scopes: [] });
    expect(selected.account.address).toBe("old@example.com");
    expect(selected.summary).not.toHaveProperty("label");
  });

  it("no longer reads pre-v3 stores when looking up an address", async () => {
    const environment = env();
    // A v1 record as the removed iCloud-only vault wrote it.
    await environment.OAUTH_KV.put(
      "mail:credentials:v1:icloud-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      JSON.stringify({ version: 1, iv: "AAAAAAAAAAAAAAAA", ciphertext: "AAAA" }),
    );
    expect(await findAccountDraftByEmail(environment, "legacy@icloud.com")).toBeNull();
  });

  it("validates custom host and TLS combinations before opening a socket", async () => {
    const environment = env();
    const base = {
      preset: "custom" as const,
      address: "me@example.com",
      enableMail: true,
      imapHost: "imap.example.com",
      imapPort: 993,
      imapTlsMode: "implicit" as const,
      imapUser: "me",
      imapPassword: "imap-password",
      smtpHost: "smtp.example.com",
      smtpPort: 587,
      smtpTlsMode: "starttls" as const,
      sameSmtpCredentials: true,
    };
    await expect(verifyAccountSubmission(environment, { ...base, imapHost: "127.0.0.1" })).rejects.toThrow(/hostname/u);
    await expect(verifyAccountSubmission(environment, { ...base, smtpPort: 25 })).rejects.toThrow(/Unsupported SMTP/u);
    await expect(verifyAccountSubmission(environment, { ...base, imapHost: "mail.local" })).rejects.toThrow(/public hostname/u);
  });

  it("stores and verifies custom calendar and contacts servers per account", async () => {
    const davVerify = vi.fn(async () => undefined);
    const submission = {
      preset: "custom" as const,
      address: "me@example.com",
      enableMail: false,
      enableCalendar: true,
      enableContacts: true,
      imapHost: "imap.example.com",
      imapPort: 993,
      imapTlsMode: "implicit" as const,
      imapUser: "calendar-user",
      imapPassword: "account-password",
      smtpHost: "smtp.example.com",
      smtpPort: 587,
      smtpTlsMode: "starttls" as const,
      sameSmtpCredentials: true,
      caldavUrl: "https://dav.example.com/calendar",
      carddavUrl: "https://dav.example.com/contacts",
      davUser: "dav-user",
    };

    const verified = await verifyAccountSubmission(env(), submission, { davVerify });
    expect(verified.capabilities).toEqual({ mail: false, calendar: true, contacts: true });
    expect(verified.davConfig).toEqual({
      caldavUrl: "https://dav.example.com/calendar/",
      carddavUrl: "https://dav.example.com/contacts/",
      username: "dav-user",
    });
    expect(davVerify).toHaveBeenNthCalledWith(1, verified.config, verified.davConfig, "calendar");
    expect(davVerify).toHaveBeenNthCalledWith(2, verified.config, verified.davConfig, "contacts");

    await expect(verifyAccountSubmission(env(), {
      ...submission,
      caldavUrl: "http://127.0.0.1/calendar",
    }, { davVerify })).rejects.toThrow(/secure public calendar server/u);
  });

  it("attempts every enabled discovered service before reporting verification failures", async () => {
    const imapOpen = vi.fn(async () => { throw new Error("imap failed"); });
    const smtpOpen = vi.fn(async () => { throw new Error("smtp failed"); });
    const davVerify = vi.fn(async () => { throw new Error("dav failed"); });
    await expect(verifyAccountSubmission(env(), {
      preset: "custom",
      address: "me@example.com",
      enableMail: true,
      enableCalendar: true,
      enableContacts: true,
      imapHost: "imap.example.com",
      imapPort: 993,
      imapTlsMode: "implicit",
      imapUser: "me@example.com",
      imapPassword: "password",
      smtpHost: "smtp.example.com",
      smtpPort: 587,
      smtpTlsMode: "starttls",
      sameSmtpCredentials: true,
      caldavUrl: "https://dav.example.com/",
      carddavUrl: "https://dav.example.com/",
      davUser: "me@example.com",
    }, { imapOpen, smtpOpen, davVerify })).rejects.toThrow(/incoming mail, outgoing mail, calendar, contacts/u);
    expect(imapOpen).toHaveBeenCalledOnce();
    expect(smtpOpen).toHaveBeenCalledOnce();
    expect(davVerify).toHaveBeenCalledTimes(2);
  });

  it("flags a failure as refused when the server turned mailboxer away before sign-in", async () => {
    const imapOpen = vi.fn(async () => { throw new ServerRefusedError("IMAP server closed the connection before its greeting"); });
    const smtpOpen = vi.fn(async () => { throw new ServerRefusedError("SMTP server refused the connection with 421"); });
    const error = await verifyAccountSubmission(env(), {
      preset: "custom",
      address: "me@example.com",
      enableMail: true,
      imapHost: "imap.example.com",
      imapPort: 993,
      imapTlsMode: "implicit",
      imapUser: "me@example.com",
      imapPassword: "password",
      smtpHost: "smtp.example.com",
      smtpPort: 465,
      smtpTlsMode: "implicit",
      sameSmtpCredentials: true,
    }, { imapOpen, smtpOpen }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AccountError);
    expect((error as AccountError).message).toBe("We couldn't connect incoming mail, outgoing mail");
    expect((error as AccountError).refusedByServer).toBe(true);
  });

  it("returns no draft for an unknown email", async () => {
    expect(await findAccountDraftByEmail(env(), "unknown@icloud.com")).toBeNull();
  });
});
