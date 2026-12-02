import { describe, expect, it, vi } from "vitest";
import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { commitAccountDraft, newAccountDraft } from "../src/accounts";
import { ImapClient } from "../src/imap/client";
import { isMailboxChangeLine, parseStatusResponse } from "../src/imap/parsers";
import {
  mailboxSubscriptions,
  mailboxUri,
  parseMailboxUri,
  SubscriptionRequestError,
  watchMailbox,
  type WatchOptions,
} from "../src/mail-events";
import { serveMcpRequest } from "../src/mcp-endpoint";
import type { SocketLike } from "../src/network";
import type { AppEnv, AuthProps, MailConfig, StoredMailAccount } from "../src/types";
import { mixedChunks, TranscriptSocket } from "./helpers/transcript-socket";

const config = {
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
} as MailConfig;

/** A socket whose server side is scripted line by line and stays open until closed. */
class LiveSocket implements SocketLike {
  readonly readable: ReadableStream<Uint8Array>;
  readonly writable: WritableStream<Uint8Array>;
  readonly opened = Promise.resolve();
  written = "";
  closedByClient = false;
  private controller!: ReadableStreamDefaultController<Uint8Array>;
  private readonly onWrite: (line: string, socket: LiveSocket) => void;

  constructor(onWrite: (line: string, socket: LiveSocket) => void) {
    this.onWrite = onWrite;
    this.readable = new ReadableStream<Uint8Array>({ start: (controller) => { this.controller = controller; } });
    this.writable = new WritableStream<Uint8Array>({
      write: (chunk) => {
        const text = new TextDecoder().decode(chunk);
        this.written += text;
        for (const line of text.split("\r\n").filter(Boolean)) this.onWrite(line, this);
      },
    });
  }

  send(text: string): void {
    this.controller.enqueue(new TextEncoder().encode(text));
  }

  startTls(): SocketLike {
    return this;
  }

  close(): void {
    if (this.closedByClient) return;
    this.closedByClient = true;
    try {
      this.controller.close();
    } catch {
      // Already closed.
    }
  }
}

function scriptedImap(idleEvents: (socket: LiveSocket, tag: string) => void): LiveSocket {
  const socket = new LiveSocket((line, self) => {
    const [tag, command] = line.split(" ");
    switch (command) {
      case "LOGIN": self.send(`${tag} OK LOGIN completed\r\n`); break;
      case "CAPABILITY": self.send(`* CAPABILITY IMAP4rev1 IDLE UIDPLUS\r\n${tag} OK CAPABILITY completed\r\n`); break;
      case "STATUS": self.send(`* STATUS INBOX (MESSAGES 2 UNSEEN 1 UIDNEXT 10 UIDVALIDITY 7)\r\n${tag} OK STATUS completed\r\n`); break;
      case "EXAMINE": self.send(`* 2 EXISTS\r\n${tag} OK [READ-ONLY] EXAMINE completed\r\n`); break;
      case "IDLE": self.send("+ idling\r\n"); idleEvents(self, tag); break;
      default:
        if (line === "DONE") {
          const idleTag = [...self.written.matchAll(/(A\d{4}) IDLE/gu)].at(-1)?.[1];
          self.send(`${idleTag} OK IDLE terminated\r\n`);
        }
    }
  });
  socket.send("* OK IMAP ready\r\n");
  return socket;
}

describe("mailbox resource URIs", () => {
  it("round-trips mailbox names, including hierarchy separators and non-ASCII", () => {
    for (const name of ["INBOX", "Archive/2026", "Reçus", "a b"]) {
      expect(parseMailboxUri(mailboxUri(name))).toBe(name);
    }
    expect(mailboxUri("Archive/2026")).toBe("mailboxer://mailbox/Archive%2F2026");
  });

  it("rejects foreign, malformed and control-character URIs", () => {
    expect(parseMailboxUri("file:///etc/passwd")).toBeNull();
    expect(parseMailboxUri("mailboxer://mailbox/")).toBeNull();
    expect(parseMailboxUri("mailboxer://mailbox/%E0%A4%A")).toBeNull();
    expect(parseMailboxUri("mailboxer://mailbox/INBOX%0D%0AA1%20LOGOUT")).toBeNull();
    expect(parseMailboxUri("mailboxer://mailbox/INBOX?x=1")).toBeNull();
  });

  it("limits and validates listen subscriptions", () => {
    expect(mailboxSubscriptions([mailboxUri("INBOX"), mailboxUri("INBOX")])).toEqual([{ uri: mailboxUri("INBOX"), mailbox: "INBOX" }]);
    expect(() => mailboxSubscriptions(["a", "b", "c", "d"].map(mailboxUri))).toThrow(SubscriptionRequestError);
    expect(() => mailboxSubscriptions(["calendar://x"])).toThrow(/Unsupported resource subscription/u);
  });
});

describe("IMAP STATUS and IDLE", () => {
  it("parses STATUS counters and change lines", () => {
    expect(parseStatusResponse(['* STATUS "Archive" (MESSAGES 12 UNSEEN 3 UIDNEXT 40 UIDVALIDITY 99)'])).toEqual({
      messages: 12, unseen: 3, uidNext: 40, uidValidity: 99,
    });
    expect(isMailboxChangeLine("* 3 EXISTS")).toBe(true);
    expect(isMailboxChangeLine("* 3 EXPUNGE")).toBe(true);
    expect(isMailboxChangeLine("* 1 FETCH (FLAGS (\\Seen))")).toBe(true);
    expect(isMailboxChangeLine("* OK Still here")).toBe(false);
  });

  it("returns changed when the server reports EXISTS during IDLE and terminates with DONE", async () => {
    const socket = new TranscriptSocket(mixedChunks(
      "* OK IMAP ready\r\n",
      "A0001 OK LOGIN completed\r\n",
      "* CAPABILITY IMAP4rev1 IDLE\r\nA0002 OK CAPABILITY completed\r\n",
      "* 2 EXISTS\r\nA0003 OK [READ-ONLY] EXAMINE completed\r\n",
      "+ idling\r\n",
      "* 3 EXISTS\r\n",
      "A0004 OK IDLE terminated\r\n",
    ));
    const client = await ImapClient.open(config, async () => socket);
    try {
      expect(await client.idle("INBOX", { maxMs: 60_000 })).toBe("changed");
      expect(socket.outputText()).toContain("A0004 IDLE\r\nDONE\r\n");
    } finally {
      client.close();
    }
  });

  it("re-issues IDLE on timeout and stops promptly when aborted", async () => {
    const socket = scriptedImap(() => undefined);
    const client = await ImapClient.open(config, async () => socket);
    try {
      expect(await client.idle("INBOX", { maxMs: 10 })).toBe("timeout");
      expect(socket.written).toMatch(/IDLE\r\nDONE\r\n/u);
      const controller = new AbortController();
      const pending = client.idle("INBOX", { maxMs: 60_000, signal: controller.signal });
      setTimeout(() => controller.abort(), 10);
      expect(await pending).toBe("aborted");
    } finally {
      client.close();
    }
  });
});

describe("watchMailbox", () => {
  it("publishes a resource update for each IDLE change until aborted", async () => {
    const controller = new AbortController();
    const changes: string[] = [];
    let idles = 0;
    const socket = scriptedImap((self) => {
      idles += 1;
      if (idles <= 2) setTimeout(() => self.send(`* ${2 + idles} EXISTS\r\n`), 1);
    });
    const done = watchMailbox({
      config,
      subscription: { uri: mailboxUri("INBOX"), mailbox: "INBOX" },
      signal: controller.signal,
      openClient: (value) => ImapClient.open(value, async () => socket),
      onChange: (uri) => {
        changes.push(uri);
        if (changes.length === 2) setTimeout(() => controller.abort(), 5);
      },
    });
    await done;
    expect(changes).toEqual([mailboxUri("INBOX"), mailboxUri("INBOX")]);
    expect(socket.closedByClient).toBe(true);
  });

  it("falls back to STATUS polling when IDLE is unavailable", async () => {
    const controller = new AbortController();
    const statuses = [
      { messages: 1, unseen: 0, uidNext: 5, uidValidity: 1 },
      { messages: 1, unseen: 0, uidNext: 5, uidValidity: 1 },
      { messages: 2, unseen: 1, uidNext: 6, uidValidity: 1 },
    ];
    const client = {
      supportsIdle: () => false,
      status: vi.fn(async () => statuses.shift() ?? { messages: 2, unseen: 1, uidNext: 6, uidValidity: 1 }),
      close: vi.fn(),
    };
    const onChange = vi.fn(() => controller.abort());
    await watchMailbox({
      config,
      subscription: { uri: mailboxUri("INBOX"), mailbox: "INBOX" },
      signal: controller.signal,
      openClient: async () => client as unknown as ImapClient,
      onChange,
      pollMs: 1,
    });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(client.status).toHaveBeenCalledTimes(3);
    expect(client.close).toHaveBeenCalled();
  });
});

class MemoryKv {
  private readonly values = new Map<string, string>();
  async put(key: string, value: string): Promise<void> { this.values.set(key, value); }
  async get(key: string): Promise<unknown> { return this.values.get(key) ?? null; }
  async delete(key: string): Promise<void> { this.values.delete(key); }
}

function context(): ExecutionContext {
  return { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
}

async function connectedAccount(scopes: string[]): Promise<{ env: AppEnv; props: AuthProps }> {
  const env: AppEnv = {
    OAUTH_KV: new MemoryKv() as unknown as KVNamespace,
    OAUTH_PROVIDER: {} as OAuthHelpers,
    MAIL_CREDENTIALS_ENCRYPTION_KEY: "mail-events-test-key-with-at-least-32-chars",
  } as AppEnv;
  const account: StoredMailAccount = {
    accountId: "acct_wMp16sTzQ7Tq9TPZN3doYw",
    label: "iCloud",
    preset: "icloud",
    address: config.email,
    capabilities: { mail: true, calendar: false, contacts: false },
    config,
  };
  const vault = await commitAccountDraft(env, newAccountDraft(account));
  return { env, props: { userId: vault.userId, accountVersion: 3, scopes } };
}

const MODERN = "2026-07-28";

function modernRequest(method: string, id: number, params: Record<string, unknown>, signal?: AbortSignal): Request {
  return new Request("https://mcp.example/mcp", {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": MODERN,
      "Mcp-Method": method,
      ...(typeof params.uri === "string" ? { "Mcp-Name": params.uri } : {}),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": MODERN,
          "io.modelcontextprotocol/clientInfo": { name: "events-test", version: "1.0.0" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
}

async function readSseMessages(response: Response, count: number): Promise<Array<Record<string, unknown>>> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  const messages: Array<Record<string, unknown>> = [];
  let buffer = "";
  while (messages.length < count) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let boundary: number;
    while ((boundary = buffer.indexOf("\n\n")) >= 0) {
      const frame = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const data = frame.split("\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6)).join("");
      if (data) messages.push(JSON.parse(data) as Record<string, unknown>);
    }
  }
  await reader.cancel();
  return messages;
}

describe("subscriptions/listen over the MCP endpoint", () => {
  it("advertises resources.subscribe and lists the inbox resource to modern clients", async () => {
    const { env, props } = await connectedAccount(["mail.read"]);
    const response = await serveMcpRequest(env, props, modernRequest("server/discover", 1, {}), context());
    const body = await response.json() as { result: { capabilities: { resources?: { subscribe?: boolean } } } };
    expect(body.result.capabilities.resources?.subscribe).toBe(true);

    const listed = await serveMcpRequest(env, props, modernRequest("resources/list", 2, {}), context());
    const resources = await listed.json() as { result: { resources: Array<{ uri: string }> } };
    expect(resources.result.resources.map((resource) => resource.uri)).toEqual([mailboxUri("INBOX")]);
  });

  it("reads a mailbox resource as live status plus recent message metadata", async () => {
    const { env, props } = await connectedAccount(["mail.read"]);
    const imap = {
      status: vi.fn(async () => ({ messages: 2, unseen: 1, uidNext: 12, uidValidity: 7 })),
      search: vi.fn(async () => [10, 11]),
      fetchMetadataBatch: vi.fn(async (_mailbox: string, uids: number[]) => uids.map((uid) => ({ uid, subject: `Message ${uid}` }))),
      close: vi.fn(),
    };
    const spy = vi.spyOn(ImapClient, "fromConfig").mockResolvedValue(imap as unknown as ImapClient);
    try {
      const response = await serveMcpRequest(env, props, modernRequest("resources/read", 3, { uri: mailboxUri("INBOX") }), context());
      const body = await response.json() as { result: { contents: Array<{ uri: string; text: string }> } };
      const content = JSON.parse(body.result.contents[0]!.text) as { mailbox: string; status: { uidNext: number }; recent: Array<{ uid: number }> };
      expect(content.mailbox).toBe("INBOX");
      expect(content.status.uidNext).toBe(12);
      expect(content.recent.map((message) => message.uid)).toEqual([11, 10]);
      expect(imap.fetchMetadataBatch).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  it("does not advertise subscriptions to stateless 2025 clients", async () => {
    const { env, props } = await connectedAccount(["mail.read"]);
    const response = await serveMcpRequest(env, props, new Request("https://mcp.example/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "legacy", version: "1" } },
      }),
    }), context());
    const text = await response.text();
    const json = JSON.parse(text.includes("data: ") ? text.split("data: ")[1]!.split("\n")[0]! : text) as {
      result: { capabilities: { resources?: { subscribe?: boolean } } };
    };
    expect(json.result.capabilities.resources?.subscribe).toBeFalsy();
  });

  it("acknowledges the subscription and streams resource updates from the mailbox watcher", async () => {
    const { env, props } = await connectedAccount(["mail.read"]);
    const watched: WatchOptions[] = [];
    const watch = vi.fn(async (options: WatchOptions) => {
      watched.push(options);
      setTimeout(() => options.onChange(options.subscription.uri), 5);
      await new Promise<void>((resolve) => options.signal.addEventListener("abort", () => resolve(), { once: true }));
    });
    const response = await serveMcpRequest(
      env,
      props,
      modernRequest("subscriptions/listen", 7, { notifications: { resourceSubscriptions: [mailboxUri("INBOX")] } }),
      context(),
      { watch },
    );
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const [ack, update] = await readSseMessages(response, 2);
    expect(ack).toMatchObject({
      method: "notifications/subscriptions/acknowledged",
      params: { notifications: { resourceSubscriptions: [mailboxUri("INBOX")] } },
    });
    expect(update).toMatchObject({
      method: "notifications/resources/updated",
      params: { uri: mailboxUri("INBOX"), _meta: { "io.modelcontextprotocol/subscriptionId": 7 } },
    });
    expect(watched[0]?.config.imapHost).toBe(config.imapHost);
    await vi.waitFor(() => expect(watched[0]?.signal.aborted).toBe(true));
  });

  it("rejects subscriptions to unknown resources and tokens without mail.read", async () => {
    const watch = vi.fn();
    const reader = await connectedAccount(["mail.read"]);
    const foreign = await serveMcpRequest(
      reader.env,
      reader.props,
      modernRequest("subscriptions/listen", 8, { notifications: { resourceSubscriptions: ["file:///etc/passwd"] } }),
      context(),
      { watch },
    );
    expect(await foreign.json()).toMatchObject({ id: 8, error: { code: -32602 } });

    const calendarOnly = await connectedAccount(["calendar.read"]);
    const denied = await serveMcpRequest(
      calendarOnly.env,
      calendarOnly.props,
      modernRequest("subscriptions/listen", 9, { notifications: { resourceSubscriptions: [mailboxUri("INBOX")] } }),
      context(),
      { watch },
    );
    expect(await denied.json()).toMatchObject({ id: 9, error: { code: -32602, message: "Missing required scope: mail.read" } });
    expect(watch).not.toHaveBeenCalled();
  });
});
