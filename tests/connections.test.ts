import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { describe, expect, it } from "vitest";
import { commitAccountDraft, newAccountDraft } from "../src/accounts";
import { connectionNameFromPath, connectionNameFromResource } from "../src/connections";
import { serveMcpRequest } from "../src/mcp-endpoint";
import type { AppEnv, AuthProps } from "../src/types";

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

const context = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;

async function connected(): Promise<{ env: AppEnv; props: AuthProps }> {
  const env = {
    OAUTH_KV: new MemoryKv() as unknown as KVNamespace,
    OAUTH_PROVIDER: {} as OAuthHelpers,
    MAIL_CREDENTIALS_ENCRYPTION_KEY: "connections-test-key-with-at-least-32-chars",
  } as AppEnv;
  const record = await commitAccountDraft(env, newAccountDraft({
    accountId: "acct_cccccccccccccccccccccc",
    preset: "icloud",
    address: "owner@icloud.com",
    capabilities: { mail: true, calendar: false, contacts: false },
    config: {
      email: "owner@icloud.com",
      imapUser: "owner",
      password: "app-password",
      imapHost: "imap.mail.me.com",
      imapPort: 993,
      imapTlsMode: "implicit",
      smtpHost: "smtp.mail.me.com",
      smtpPort: 587,
      smtpTlsMode: "starttls",
      smtpUser: "owner@icloud.com",
      smtpPassword: "app-password",
    },
  }));
  return { env, props: { userId: record.userId, accountVersion: 3, scopes: ["mail.read"] } };
}

function getAccount(path: string): Request {
  return new Request(`https://mcp.example${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_account", arguments: {} } }),
  });
}

async function toolJson(response: Response): Promise<Record<string, unknown>> {
  const body = await response.text();
  const line = body.split("\n").find((entry) => entry.startsWith("data: "));
  const message = JSON.parse(line ? line.slice(6) : body) as { result?: { content?: Array<{ text?: string }> } };
  return JSON.parse(message.result?.content?.[0]?.text ?? "{}") as Record<string, unknown>;
}

describe("named connections", () => {
  it("parses /mcp and /mcp/<name> and rejects anything else", () => {
    expect(connectionNameFromPath("/mcp")).toBeNull();
    expect(connectionNameFromPath("/mcp/work")).toBe("work");
    expect(connectionNameFromPath("/mcp/side-project-2")).toBe("side-project-2");
    for (const path of ["/mcp/", "/mcp/Work", "/mcp/a/b", "/mcp/-x", "/mcp/x-", `/mcp/${"a".repeat(33)}`, "/mcpx", "/other"]) {
      expect(connectionNameFromPath(path)).toBeUndefined();
    }
  });

  it("reads the connection name from a same-origin OAuth resource only", () => {
    expect(connectionNameFromResource("https://mcp.example/mcp/work", "https://mcp.example")).toBe("work");
    expect(connectionNameFromResource(["https://mcp.example/mcp"], "https://mcp.example")).toBeNull();
    expect(connectionNameFromResource("https://evil.example/mcp/work", "https://mcp.example")).toBeNull();
    expect(connectionNameFromResource(undefined, "https://mcp.example")).toBeNull();
  });

  it("serves the same account on every connection path and reports which one was used", async () => {
    const { env, props } = await connected();
    expect(await toolJson(await serveMcpRequest(env, props, getAccount("/mcp"), context))).toMatchObject({ address: "owner@icloud.com", connection: null });
    expect(await toolJson(await serveMcpRequest(env, props, getAccount("/mcp/work"), context))).toMatchObject({ address: "owner@icloud.com", connection: "work" });
    expect((await serveMcpRequest(env, props, getAccount("/mcp/Not_Valid"), context)).status).toBe(404);
  });
});
