// End-to-end send → receive tests. Each test drives the MCP tools through the
// stateless handler; the real SmtpClient and ImapClient talk to an in-memory
// mail server (tests/helpers/fake-mail-server.ts) that delivers what it
// receives over SMTP into the INBOX it serves over IMAP.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PostalMime from "postal-mime";
import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { commitAccountDraft, newAccountDraft } from "../src/accounts";
import { ImapClient } from "../src/imap/client";
import { SmtpClient } from "../src/smtp/client";
import { serveMcpRequest } from "../src/mcp-endpoint";
import { encodeBase64 } from "../src/mime";
import type { AppEnv, MailAuthProps, StoredMailAccount } from "../src/types";
import { imapConnector, MailStore, smtpConnector, toBinary } from "./helpers/fake-mail-server";

const OWNER = "owner@example.com";

class MemoryKv {
  private readonly values = new Map<string, string>();
  async put(key: string, value: string): Promise<void> {
    this.values.set(key, value);
  }
  async get(key: string): Promise<unknown> {
    return this.values.get(key) ?? null;
  }
  async delete(key: string): Promise<void> {
    this.values.delete(key);
  }
}

const account: StoredMailAccount = {
  accountId: "acct_roundtripTestAccount00",
  label: "Roundtrip",
  preset: "custom",
  address: OWNER,
  capabilities: { mail: true, calendar: false, contacts: false },
  config: {
    email: OWNER,
    imapUser: "owner",
    password: "password",
    imapHost: "imap.example.com",
    imapPort: 993,
    imapTlsMode: "implicit",
    smtpHost: "smtp.example.com",
    smtpPort: 587,
    smtpTlsMode: "starttls",
    smtpUser: OWNER,
    smtpPassword: "password",
  },
} as StoredMailAccount;


interface ToolContent {
  type: string;
  text?: string;
  data?: string;
  mimeType?: string;
}

let store: MailStore;
let call: (name: string, args: Record<string, unknown>) => Promise<{ json: Record<string, unknown>; content: ToolContent[]; isError: boolean }>;

beforeEach(async () => {
  store = new MailStore();
  const environment: AppEnv = {
    OAUTH_KV: new MemoryKv() as unknown as KVNamespace,
    OAUTH_PROVIDER: {} as OAuthHelpers,
    MAIL_CREDENTIALS_ENCRYPTION_KEY: "roundtrip-test-key-with-at-least-32-characters",
  };
  const vault = await commitAccountDraft(environment, newAccountDraft(account));
  const props: MailAuthProps = { userId: vault.userId, accountVersion: 3, scopes: ["mail.read", "mail.write"] };
  // The production handler, so request-size limits are exercised too.
  const context = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
  const handler = (request: Request) => serveMcpRequest(environment, props, request, context);
  const openImap = ImapClient.open.bind(ImapClient);
  const openSmtp = SmtpClient.open.bind(SmtpClient);
  vi.spyOn(ImapClient, "fromConfig").mockImplementation((config) => openImap(config, imapConnector(store)));
  vi.spyOn(SmtpClient, "open").mockImplementation((config) => openSmtp(config, smtpConnector(store)));
  let id = 0;
  call = async (name, args) => {
    id += 1;
    const response = await handler(new Request("https://mcp.example/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }),
    }));
    const body = await response.text();
    const dataLine = body.split("\n").find((line) => line.startsWith("data: "));
    if (!dataLine) throw new Error(`No SSE frame: ${body}`);
    const payload = JSON.parse(dataLine.slice(6)) as { result: { content: ToolContent[]; isError?: boolean } };
    const content = payload.result.content;
    const text = content[0].text ?? "{}";
    // Schema validation failures come back as plain text, tool errors as JSON.
    const json = text.startsWith("{") ? JSON.parse(text) as Record<string, unknown> : { error: text };
    return { json, content, isError: payload.result.isError === true };
  };
});

afterEach(() => {
  vi.restoreAllMocks();
});

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(length);
  for (let offset = 0; offset < length; offset += 65536) crypto.getRandomValues(bytes.subarray(offset, offset + 65536));
  return bytes;
}

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

// 1x1 transparent PNG.
const PNG = base64ToBytes("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==");

interface AttachmentInfo {
  part: string | null;
  filename: string | null;
  mimeType: string;
  disposition: string | null;
  size: number;
  contentId?: string;
  contentBase64?: string;
}

describe("send → receive round trip", () => {
  it("delivers a real MIME message that a standard parser reads, with text, HTML, and attachment intact", async () => {
    const pdf = randomBytes(300 * 1024);
    const sent = await call("send_email", {
      to: ["Destinataire Été <owner@example.com>"],
      cc: ["copy@example.com"],
      bcc: ["hidden@example.com"],
      subject: "Facture n°42 — « décembre »",
      text: "Bonjour,\n.Ligne qui commence par un point\nVoici la facture.",
      html: `<p>Bonjour,</p>${"<span>très long</span>".repeat(200)}`,
      attachments: [{ filename: "facture-décembre 2026.pdf", mimeType: "application/pdf", contentBase64: encodeBase64(pdf) }],
    });
    expect(sent.isError).toBe(false);
    expect(sent.json).toMatchObject({ delivery: "sent", sentSaved: true, sentMailbox: "Sent Messages" });

    // SMTP envelope includes Bcc, the message does not.
    const envelope = store.smtpEnvelopes[0];
    expect(envelope.recipients).toEqual(["owner@example.com", "copy@example.com", "hidden@example.com"]);
    const rawText = toBinary(envelope.raw);
    expect(rawText).not.toMatch(/^Bcc:/imu);
    expect(rawText.split("\r\n").every((line) => line.length <= 998)).toBe(true);
    expect(/[^\x20-\x7e\r\n\t]/u.test(rawText)).toBe(false); // 7-bit clean, no 8BITMIME needed.

    // The Sent copy is byte-identical to what went over SMTP.
    expect(toBinary(store.mailbox("Sent Messages").messages[0].raw)).toBe(rawText);
    expect(store.mailbox("Sent Messages").messages[0].flags).toEqual(["\\Seen"]);

    // An independent parser sees a proper multipart message (regression: the
    // top-level Content-Type used to land in the body).
    const parsed = await PostalMime.parse(envelope.raw);
    expect(parsed.subject).toBe("Facture n°42 — « décembre »");
    expect(parsed.to?.[0]).toMatchObject({ name: "Destinataire Été", address: "owner@example.com" });
    expect(parsed.text?.trim()).toBe("Bonjour,\n.Ligne qui commence par un point\nVoici la facture.");
    expect(parsed.html).toContain("très long");
    expect(parsed.attachments).toHaveLength(1);
    expect(parsed.attachments[0].filename).toBe("facture-décembre 2026.pdf");
  });

  it("reads back the received message and attachment byte for byte through IMAP", async () => {
    const pdf = randomBytes(300 * 1024);
    await call("send_email", {
      to: [OWNER],
      subject: 'Rapport "trimestriel" été',
      text: "Ci-joint.",
      attachments: [
        { filename: "rapport-été.pdf", mimeType: "application/pdf", contentBase64: encodeBase64(pdf) },
        { filename: "notes.txt", mimeType: "text/plain", contentBase64: encodeBase64(new TextEncoder().encode("ligne 1\nligne 2 ✓")) },
      ],
    });

    const list = await call("list_messages", { mailbox: "INBOX" });
    const messages = list.json.messages as Array<{ uid: number; subject: string; attachments: AttachmentInfo[] }>;
    expect(messages).toHaveLength(1);
    // The subject arrives as an IMAP literal (it contains quotes) and RFC 2047 encoded.
    expect(messages[0].subject).toBe('Rapport "trimestriel" été');
    expect(messages[0].attachments.map((attachment) => attachment.filename)).toEqual(["rapport-été.pdf", "notes.txt"]);

    const message = await call("get_message", { mailbox: "INBOX", uid: messages[0].uid });
    expect(message.isError).toBe(false);
    expect((message.json.text as string).trim()).toBe("Ci-joint.");
    expect(message.json.bodySource).toBe("full");
    const attachments = message.json.attachments as AttachmentInfo[];
    expect(attachments).toEqual([
      expect.objectContaining({ part: "2", filename: "rapport-été.pdf", mimeType: "application/pdf", size: pdf.length }),
      expect.objectContaining({ part: "3", filename: "notes.txt", mimeType: "text/plain" }),
    ]);
    // Attachment bodies are not dumped into the conversation by default.
    expect(attachments.every((attachment) => attachment.contentBase64 === undefined)).toBe(true);

    const pdfResult = await call("get_attachment", { mailbox: "INBOX", uid: messages[0].uid, part: "2" });
    expect(pdfResult.json).toMatchObject({ filename: "rapport-été.pdf", size: pdf.length });
    expect(await sha256(base64ToBytes(pdfResult.json.contentBase64 as string))).toBe(await sha256(pdf));

    const textResult = await call("get_attachment", { mailbox: "INBOX", uid: messages[0].uid, part: "3" });
    expect(textResult.json.text).toBe("ligne 1\nligne 2 ✓");
  });

  it("handles a 6 MB attachment: send, Sent copy, text-only read of the large message, and full download", async () => {
    const big = randomBytes(6 * 1024 * 1024);
    const sent = await call("send_email", {
      to: [OWNER],
      subject: "Gros fichier",
      text: "Le fichier est joint.",
      html: "<p>Le fichier est <b>joint</b>.</p>",
      attachments: [{ filename: "video.mp4", mimeType: "video/mp4", contentBase64: encodeBase64(big) }],
    });
    expect(sent.json).toMatchObject({ delivery: "sent", sentSaved: true });

    const message = await call("get_message", { mailbox: "INBOX", uid: 1 });
    expect(message.isError).toBe(false);
    expect(message.json.bodySource).toBe("text_parts");
    expect(message.json.text).toBe("Le fichier est joint.");
    expect(message.json.html).toBe("<p>Le fichier est <b>joint</b>.</p>");
    const [attachment] = message.json.attachments as AttachmentInfo[];
    expect(attachment).toMatchObject({ part: "2", filename: "video.mp4", mimeType: "video/mp4" });
    expect(Math.abs(attachment.size - big.length)).toBeLessThan(big.length * 0.01);

    const download = await call("get_attachment", { mailbox: "INBOX", uid: 1, part: "2" });
    expect(download.isError).toBe(false);
    expect(download.json.size).toBe(big.length);
    expect(await sha256(base64ToBytes(download.json.contentBase64 as string))).toBe(await sha256(big));
  }, 60_000);

  it("sends inline images in multipart/related and returns received images as viewable image content", async () => {
    await call("send_email", {
      to: [OWNER],
      subject: "Logo",
      html: '<p>Notre logo : <img src="cid:logo@mailboxer"></p>',
      text: "Notre logo",
      attachments: [
        { filename: "logo.png", mimeType: "image/png", contentBase64: encodeBase64(PNG), contentId: "logo@mailboxer" },
        { filename: "photo.png", mimeType: "image/png", contentBase64: encodeBase64(PNG) },
      ],
    });
    const raw = toBinary(store.smtpEnvelopes[0].raw);
    expect(raw).toMatch(/Content-Type: multipart\/related/u);
    expect(raw).toMatch(/Content-Disposition: inline;\r\n filename="logo.png"/u);
    expect(raw).toContain("Content-ID: <logo@mailboxer>");

    const message = await call("get_message", { mailbox: "INBOX", uid: 1 });
    const attachments = message.json.attachments as AttachmentInfo[];
    const logo = attachments.find((attachment) => attachment.filename === "logo.png");
    expect(logo).toMatchObject({ contentId: "logo@mailboxer", disposition: "inline" });
    expect(logo?.part).toBeTruthy();

    const image = await call("get_attachment", { mailbox: "INBOX", uid: 1, part: logo?.part as string });
    expect(image.content[1]).toEqual({ type: "image", mimeType: "image/png", data: encodeBase64(PNG) });
  });

  it("forwards an attachment from a received message without the content passing through the client", async () => {
    const pdf = randomBytes(2 * 1024 * 1024);
    await call("send_email", {
      to: [OWNER],
      subject: "Contrat",
      text: "Le contrat.",
      attachments: [{ filename: "contrat signé.pdf", mimeType: "application/pdf", contentBase64: encodeBase64(pdf) }],
    });
    const original = await call("get_message", { mailbox: "INBOX", uid: 1 });
    const [attachment] = original.json.attachments as AttachmentInfo[];
    const metadata = original.json.metadata as { messageId: string };

    const forward = await call("send_email", {
      to: ["comptable@example.com"],
      subject: "Fwd: Contrat",
      text: "Voici le contrat.",
      forwardAttachments: [{ mailbox: "INBOX", uid: 1, part: attachment.part }],
      inReplyTo: metadata.messageId,
      references: [metadata.messageId],
    });
    expect(forward.isError).toBe(false);
    expect(store.smtpEnvelopes[1].recipients).toEqual(["comptable@example.com"]);
    const parsed = await PostalMime.parse(store.smtpEnvelopes[1].raw);
    expect(parsed.inReplyTo).toBe(metadata.messageId);
    expect(parsed.attachments[0].filename).toBe("contrat signé.pdf");
    expect(await sha256(new Uint8Array(parsed.attachments[0].content as ArrayBuffer))).toBe(await sha256(pdf));
  }, 30_000);

  it("keeps long non-ASCII filenames split over RFC 2231 continuations", async () => {
    const filename = "Récapitulatif des dépenses — équipe Île-de-France — exercice 2026 (version définitive).xlsx";
    await call("send_email", {
      to: [OWNER],
      subject: "Long nom",
      text: "x",
      attachments: [{ filename, mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", contentBase64: "UEsDBA==" }],
    });
    const raw = toBinary(store.smtpEnvelopes[0].raw);
    expect(raw).toContain("filename*0*=UTF-8''");
    expect((await PostalMime.parse(store.smtpEnvelopes[0].raw)).attachments[0].filename).toBe(filename);
    const message = await call("get_message", { mailbox: "INBOX", uid: 1 });
    expect((message.json.metadata as { attachments: AttachmentInfo[] }).attachments[0].filename).toBe(filename);
  });

  it("sends a 6 MB file that the server downloads from a URL", async () => {
    const big = randomBytes(6 * 1024 * 1024);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(big, {
      headers: { "Content-Type": "video/mp4", "Content-Length": String(big.length) },
    })));
    try {
      const sent = await call("send_email", {
        to: [OWNER],
        subject: "Vidéo",
        text: "Vidéo jointe.",
        urlAttachments: [{ url: "https://files.example.com/media/clip%20été.mp4" }],
      });
      expect(sent.json).toMatchObject({ delivery: "sent", sentSaved: true });
    } finally {
      vi.unstubAllGlobals();
    }
    const message = await call("get_message", { mailbox: "INBOX", uid: 1 });
    expect(message.json.bodySource).toBe("text_parts");
    const [attachment] = message.json.attachments as AttachmentInfo[];
    expect(attachment).toMatchObject({ filename: "clip été.mp4", mimeType: "video/mp4" });
    const download = await call("get_attachment", { mailbox: "INBOX", uid: 1, part: attachment.part });
    expect(await sha256(base64ToBytes(download.json.contentBase64 as string))).toBe(await sha256(big));
  }, 60_000);

  it("rejects oversized attachments before anything is sent", async () => {
    const tooBig = randomBytes(9 * 1024 * 1024);
    const result = await call("send_email", {
      to: [OWNER],
      subject: "Trop gros",
      text: "x",
      attachments: [{ filename: "big.bin", mimeType: "application/octet-stream", contentBase64: encodeBase64(tooBig) }],
    });
    expect(result.isError).toBe(true);
    expect(store.smtpEnvelopes).toHaveLength(0);
  }, 30_000);
});

describe("MCP request size", () => {
  it("rejects bodies above MAX_MCP_REQUEST_BYTES with a JSON-RPC 413 before parsing", async () => {
    const { MAX_MCP_REQUEST_BYTES } = await import("../src/mcp-handler");
    const context = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
    const response = await serveMcpRequest({} as AppEnv, { userId: "u", accountVersion: 3, scopes: ["mail.write"] } as MailAuthProps, new Request("https://mcp.example/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "Content-Length": String(MAX_MCP_REQUEST_BYTES + 1) },
      body: "{}",
    }), context);
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ error: { code: -32000 } });
  });
});
