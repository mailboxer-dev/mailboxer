import { createMcpHandler } from "agents/mcp/server";
import { describe, expect, it, vi } from "vitest";
import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { commitAccountDraft, loadAccountRecord, newAccountDraft, verifyMailboxOwner, findAccountDraftByEmail } from "../src/accounts";
import { createCredentialAuthHandler, type CredentialAuthDependencies } from "../src/auth";
import { decodeUiPageModel, type DeleteAccountPageModel, type NoticePageModel } from "../src/auth-ui";
import { MailCredentialError } from "../src/credentials";
import { AccountDiscoveryError } from "../src/discovery";
import type { DiscoveredAccountSettings } from "../src/discovery/types";
import { createMailServer } from "../src/mail-server";
import type { AppEnv, AuthProps, StoredMailAccount } from "../src/types";
import type { ImapClient } from "../src/imap/client";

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

  async list(options: { prefix?: string; limit?: number; cursor?: string }) {
    const names = [...this.values.keys()].filter((name) => name.startsWith(options.prefix ?? "")).sort();
    const start = options.cursor ? Number(options.cursor) : 0;
    const limit = options.limit ?? 1000;
    const slice = names.slice(start, start + limit);
    const complete = start + limit >= names.length;
    return { keys: slice.map((name) => ({ name })), list_complete: complete, cursor: complete ? "" : String(start + limit) };
  }
}

/** Grants stored the way the OAuth provider stores them, so revocation can be checked. */
function grantHelpers(kv: MemoryKv): OAuthHelpers {
  return {
    listUserGrants: async (userId: string) => ({
      items: [...kv.values.keys()].filter((key) => key.startsWith(`grant:${userId}:`)).map((key) => ({ id: key.split(":")[2] })),
    }),
    revokeGrant: async (grantId: string, userId: string) => {
      for (const key of [...kv.values.keys()]) {
        if (key === `grant:${userId}:${grantId}` || key.startsWith(`token:${userId}:${grantId}:`)) kv.values.delete(key);
      }
    },
  } as unknown as OAuthHelpers;
}

function testEnv(kv = new MemoryKv()): AppEnv {
  return {
    OAUTH_KV: kv as unknown as KVNamespace,
    OAUTH_PROVIDER: grantHelpers(kv),
    MAIL_CREDENTIALS_ENCRYPTION_KEY: "a-secure-test-encryption-key-with-32-chars",
  };
}

function account(seed: string, imapHost = "imap.example.com", address = "owner@example.com"): StoredMailAccount {
  return {
    accountId: `acct_${seed.padEnd(22, "x").slice(0, 22)}`,
    preset: "custom",
    address,
    capabilities: { mail: true, calendar: false, contacts: false },
    config: {
      email: address,
      imapHost,
      imapPort: 993,
      imapTlsMode: "implicit",
      imapUser: address,
      password: "old-password",
      smtpHost: imapHost.replace("imap", "smtp"),
      smtpPort: 587,
      smtpTlsMode: "starttls",
      smtpUser: address,
      smtpPassword: "old-password",
    },
  };
}

const discovered: DiscoveredAccountSettings = {
  providerName: "Example",
  mail: {
    imapHost: "imap.example.com",
    imapPort: 993,
    imapTlsMode: "implicit",
    imapUser: "owner@example.com",
    smtpHost: "smtp.example.com",
    smtpPort: 587,
    smtpTlsMode: "starttls",
    smtpUser: "owner@example.com",
  },
  davUser: "owner@example.com",
  sources: ["test"],
};

const context = {} as ExecutionContext;

function authFetch(dependencies: CredentialAuthDependencies) {
  return createCredentialAuthHandler(dependencies).fetch as unknown as (request: Request, env: AppEnv, ctx: ExecutionContext) => Promise<Response>;
}

function model<T>(body: string): T {
  const encoded = /data-page="([A-Za-z0-9_-]+)"/u.exec(body)?.[1];
  expect(encoded).toBeTruthy();
  return decodeUiPageModel(encoded ?? "") as T;
}

async function openForm(fetch: ReturnType<typeof authFetch>, env: AppEnv): Promise<{ token: string; cookie: string }> {
  const response = await fetch(new Request("https://mcp.example/delete-account"), env, context);
  expect(response.status).toBe(200);
  const page = model<DeleteAccountPageModel>(await response.text());
  expect(page.kind).toBe("delete-account");
  const cookie = (response.headers.get("Set-Cookie") ?? "").split(";", 1)[0];
  expect(response.headers.get("Set-Cookie")).toContain("SameSite=Strict");
  expect(response.headers.get("Set-Cookie")).toContain("HttpOnly");
  return { token: page.token, cookie };
}

function submit(values: Record<string, string>, headers: Record<string, string> = {}): Request {
  return new Request("https://mcp.example/delete-account", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(values),
  });
}

describe("self-service account deletion page", () => {
  it("deletes every record for a verified address and revokes their grants", async () => {
    const kv = new MemoryKv();
    const env = testEnv(kv);
    const current = await commitAccountDraft(env, newAccountDraft(account("current")));
    // An older record on servers the address no longer uses, and someone else's account.
    const stale = await commitAccountDraft(env, newAccountDraft(account("stale", "imap.old-host.example")), { claimAddress: true });
    const other = await commitAccountDraft(env, newAccountDraft(account("other", "imap.example.com", "someone@example.com")));
    kv.values.set(`grant:${current.userId}:g1`, "{}");
    kv.values.set(`token:${current.userId}:g1:t1`, "{}");
    kv.values.set(`grant:${stale.userId}:g2`, "{}");
    kv.values.set(`grant:${other.userId}:g3`, "{}");

    const verifyMailboxOwner = vi.fn<NonNullable<CredentialAuthDependencies["verifyMailboxOwner"]>>(async (_env, proof) => ({
      preset: "custom" as const,
      address: proof.address,
      config: account("x").config,
    }));
    const fetch = authFetch({ discoverAccountSettings: async () => discovered, verifyMailboxOwner });
    const { token, cookie } = await openForm(fetch, env);
    const response = await fetch(submit({ delete_token: token, address: "Owner@Example.com", password: "new-app-password" }, { Cookie: cookie }), env, context);

    expect(response.status).toBe(200);
    const notice = model<NoticePageModel>(await response.text());
    expect(notice.title).toBe("Your account is deleted");
    expect(response.headers.get("Set-Cookie")).toContain("Max-Age=0");
    expect(verifyMailboxOwner).toHaveBeenCalledWith(env, { address: "owner@example.com", password: "new-app-password", mail: discovered.mail });
    expect(await loadAccountRecord(env, current.userId)).toBeNull();
    expect(await loadAccountRecord(env, stale.userId)).toBeNull();
    expect(await findAccountDraftByEmail(env, "owner@example.com")).toBeNull();
    expect([...kv.values.keys()].filter((key) => key.startsWith("grant:") || key.startsWith("token:"))).toEqual([`grant:${other.userId}:g3`]);
    expect(await loadAccountRecord(env, other.userId)).not.toBeNull();
  });

  it("keeps the account and counts a failure when the password doesn't work", async () => {
    const kv = new MemoryKv();
    const env = testEnv(kv);
    const saved = await commitAccountDraft(env, newAccountDraft(account("current")));
    const fetch = authFetch({
      discoverAccountSettings: async () => discovered,
      verifyMailboxOwner: async () => { throw new MailCredentialError("nope"); },
    });
    const { token, cookie } = await openForm(fetch, env);
    const response = await fetch(submit({ delete_token: token, address: "owner@example.com", password: "old-password" }, { Cookie: cookie }), env, context);
    expect(response.status).toBe(401);
    const page = model<DeleteAccountPageModel>(await response.text());
    expect(page.kind).toBe("delete-account");
    expect(page.address).toBe("owner@example.com");
    expect(page.message?.kind).toBe("error");
    expect(page.token).not.toBe(token);
    expect(await loadAccountRecord(env, saved.userId)).not.toBeNull();
    expect([...kv.values.keys()].some((key) => key.startsWith("mail:auth-failures:v1:"))).toBe(true);
  });

  it("refuses a cross-site form without the signed cookie", async () => {
    const env = testEnv();
    const saved = await commitAccountDraft(env, newAccountDraft(account("current")));
    const verifyMailboxOwner = vi.fn();
    const fetch = authFetch({ discoverAccountSettings: async () => discovered, verifyMailboxOwner });
    const { token } = await openForm(fetch, env);
    const response = await fetch(submit({ delete_token: token, address: "owner@example.com", password: "pw" }, { Origin: "https://evil.example" }), env, context);
    expect(response.status).toBe(400);
    expect(verifyMailboxOwner).not.toHaveBeenCalled();
    expect(await loadAccountRecord(env, saved.userId)).not.toBeNull();
  });

  it("points to the MCP tool when the address's servers can't be found", async () => {
    const env = testEnv();
    const fetch = authFetch({
      discoverAccountSettings: async () => { throw new AccountDiscoveryError("none"); },
      verifyMailboxOwner: vi.fn(),
    });
    const { token, cookie } = await openForm(fetch, env);
    const response = await fetch(submit({ delete_token: token, address: "owner@example.com", password: "pw" }, { Cookie: cookie }), env, context);
    expect(response.status).toBe(400);
    expect(model<DeleteAccountPageModel>(await response.text()).message?.text).toContain("delete_account");
  });

  it("says so when nothing was saved for a verified address", async () => {
    const env = testEnv();
    const fetch = authFetch({
      discoverAccountSettings: async () => discovered,
      verifyMailboxOwner: async (_env, proof) => ({ preset: "custom", address: proof.address, config: account("x").config }),
    });
    const { token, cookie } = await openForm(fetch, env);
    const response = await fetch(submit({ delete_token: token, address: "owner@example.com", password: "pw" }, { Cookie: cookie }), env, context);
    expect(model<NoticePageModel>(await response.text()).title).toBe("Nothing was saved for this address");
  });
});

describe("mailbox ownership check", () => {
  it("logs in to the discovered IMAP server with the typed password only", async () => {
    const opened: Array<{ host: string; password: string }> = [];
    const imapOpen = (async (config: { imapHost: string; password: string }) => {
      opened.push({ host: config.imapHost, password: config.password });
      return { close() {} } as unknown as ImapClient;
    }) as unknown as typeof ImapClient.open;
    const owner = await verifyMailboxOwner(testEnv(), { address: "Owner@Example.com", password: "typed", mail: discovered.mail }, { imapOpen });
    expect(owner.address).toBe("owner@example.com");
    expect(opened).toEqual([{ host: "imap.example.com", password: "typed" }]);
  });

  it("fails without discovered servers or when the login is refused", async () => {
    await expect(verifyMailboxOwner(testEnv(), { address: "owner@example.com", password: "typed" })).rejects.toThrow("incoming mail server");
    const imapOpen = (async () => { throw new Error("NO LOGIN failed"); }) as unknown as typeof ImapClient.open;
    await expect(verifyMailboxOwner(testEnv(), { address: "owner@example.com", password: "typed", mail: discovered.mail }, { imapOpen }))
      .rejects.toThrow("couldn't sign in");
  });
});

describe("delete_account tool", () => {
  async function call(env: AppEnv, props: AuthProps, confirmAddress: string) {
    const handler = createMcpHandler(
      () => createMailServer(env, props),
      { route: "/mcp", legacy: "stateless", authContext: { props: { ...props } } },
    );
    const response = await handler(new Request("https://mcp.example/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "delete_account", arguments: { confirmAddress } } }),
    }), env, { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext);
    const text = await response.text();
    const data = /^data: (.*)$/mu.exec(text)?.[1] ?? text;
    const result = (JSON.parse(data) as { result: { isError?: boolean; content: Array<{ text: string }> } }).result;
    return { isError: Boolean(result.isError), value: JSON.parse(result.content[0]!.text) as Record<string, unknown> };
  }

  it("requires the connected address, then deletes only this connection's record", async () => {
    const kv = new MemoryKv();
    const env = testEnv(kv);
    const mine = await commitAccountDraft(env, newAccountDraft(account("current")));
    // Another record naming the same address: a token for one record must not delete the other.
    const squatter = await commitAccountDraft(env, newAccountDraft(account("squatter", "imap.attacker.example")), { claimAddress: true });
    kv.values.set(`grant:${mine.userId}:g1`, "{}");
    kv.values.set(`token:${mine.userId}:g1:t1`, "{}");
    const props: AuthProps = { userId: mine.userId, accountVersion: 3, scopes: ["mail.read"] };

    const refused = await call(env, props, "someone@example.com");
    expect(refused.isError).toBe(true);
    expect(refused.value.error).toContain("confirmAddress");
    expect(await loadAccountRecord(env, mine.userId)).not.toBeNull();

    const done = await call(env, props, "OWNER@example.com");
    expect(done).toEqual({ isError: false, value: { deleted: true, address: "owner@example.com" } });
    expect(await loadAccountRecord(env, mine.userId)).toBeNull();
    expect([...kv.values.keys()].some((key) => key.startsWith(`grant:${mine.userId}`) || key.startsWith(`token:${mine.userId}`))).toBe(false);
    expect(await loadAccountRecord(env, squatter.userId)).not.toBeNull();
  });
});
