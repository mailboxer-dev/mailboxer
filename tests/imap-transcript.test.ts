import { describe, expect, it } from "vitest";
import { imapSocketOptions, ImapClient } from "../src/imap/client";
import { ServerRefusedError } from "../src/network";
import type { MailConfig } from "../src/types";
import { mixedChunks, textChunks, TranscriptSocket } from "./helpers/transcript-socket";

const config = {
  email: "owner@icloud.com",
  imapUser: "owner",
  password: "app-password",
  imapHost: "imap.mail.me.com",
  imapPort: 993,
  smtpHost: "smtp.mail.me.com",
  smtpPort: 587,
  imapTlsMode: "implicit",
  smtpTlsMode: "starttls",
  smtpUser: "owner@icloud.com",
  smtpPassword: "app-password",
} as MailConfig;

describe("transcript-backed IMAP socket", () => {
  it("reads UID SEARCH results for mailboxes with more than 40k messages", async () => {
    const uids = Array.from({ length: 60_000 }, (_, index) => 1_000_000 + index);
    const socket = new TranscriptSocket(mixedChunks(
      "* OK IMAP ready\r\n",
      "A0001 OK LOGIN completed\r\n",
      "* CAPABILITY IMAP4rev1\r\nA0002 OK CAPABILITY completed\r\n",
      "* 60000 EXISTS\r\nA0003 OK EXAMINE completed\r\n",
      ...textChunks(`* SEARCH ${uids.join(" ")}\r\nA0004 OK SEARCH completed\r\n`, 16 * 1024),
    ));
    const client = await ImapClient.open(config, async () => socket);
    try {
      const result = await client.search("INBOX", {});
      expect(result).toHaveLength(uids.length);
      expect(result.at(-1)).toBe(uids.at(-1));
    } finally {
      client.close();
    }
  });

  it("handles tagged commands, mailbox parsing, UID search, and literals", async () => {
    const rawMessage = "Subject: x\r\n\r\nHi\r\n";
    const socket = new TranscriptSocket(mixedChunks(
      "* OK iCloud IMAP ready\r\n",
      "A0001 OK LOGIN completed\r\n",
      "* CAPABILITY IMAP4rev1 UIDPLUS MOVE\r\nA0002 OK CAPABILITY completed\r\n",
      "* LIST (\\HasNoChildren \\Sent) \"/\" \"Sent\"\r\n",
      "* LIST (\\HasNoChildren \\Trash) \"/\" \"Deleted\"\r\n",
      "A0003 OK LIST completed\r\n",
      "* 1 EXISTS\r\nA0004 OK EXAMINE completed\r\n",
      "* SEARCH 3 2 1\r\nA0005 OK SEARCH completed\r\n",
      `* 1 FETCH (UID 3 RFC822.SIZE ${rawMessage.length} BODY[] {${rawMessage.length}}\r\n`,
      new TextEncoder().encode(rawMessage),
      ")\r\nA0006 OK FETCH completed\r\n",
    ));
    const client = await ImapClient.open(config, async () => socket);
    try {
      const mailboxes = await client.listMailboxes();
      expect(mailboxes.map((mailbox) => mailbox.specialUse)).toEqual(["\\Sent", "\\Trash"]);
      expect(await client.search("INBOX", {})).toEqual([3, 2, 1]);
      expect(new TextDecoder().decode(await client.fetchRaw("INBOX", 3, rawMessage.length))).toBe(rawMessage);
      expect(socket.outputText()).toContain('A0001 LOGIN "owner" "app-password"');
      expect(socket.remainingChunks()).toBe(0);
    } finally {
      client.close();
    }
  });

  it("fetches a page of metadata with one UID FETCH, including literals, in requested order", async () => {
    const quoted = 'Re: "quarterly" r\u00e9union';
    const literal = new TextEncoder().encode(quoted);
    const body = '("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "7BIT" 2 1 NIL NIL NIL)';
    const socket = new TranscriptSocket(mixedChunks(
      "* OK IMAP ready\r\n",
      "A0001 OK LOGIN completed\r\n",
      "* CAPABILITY IMAP4rev1\r\nA0002 OK CAPABILITY completed\r\n",
      "* 3 EXISTS\r\nA0003 OK EXAMINE completed\r\n",
      `* 1 FETCH (UID 10 FLAGS (\\Seen) RFC822.SIZE 100 INTERNALDATE "01-Dec-2026 10:00:00 +0000" ENVELOPE (NIL "First" NIL NIL NIL NIL NIL NIL NIL "<a@x>") BODYSTRUCTURE ${body})\r\n`,
      "* 2 FETCH (FLAGS (\\Seen))\r\n",
      `* 3 FETCH (UID 12 FLAGS () RFC822.SIZE 200 INTERNALDATE "02-Dec-2026 10:00:00 +0000" ENVELOPE (NIL {${literal.byteLength}}\r\n`,
      literal,
      ` NIL NIL NIL NIL NIL NIL NIL "<c@x>") BODYSTRUCTURE ${body})\r\n`,
      "A0004 OK FETCH completed\r\n",
    ));
    const client = await ImapClient.open(config, async () => socket);
    try {
      const messages = await client.fetchMetadataBatch("INBOX", [12, 11, 10]);
      expect(messages.map((message) => [message.uid, message.subject])).toEqual([[12, quoted], [10, "First"]]);
      expect(socket.outputText()).toMatch(/A0004 UID FETCH (?:10:12|10,11,12|12,11,10|[0-9,:]+) \(UID FLAGS/u);
      expect(socket.outputText().match(/UID FETCH/gu)).toHaveLength(1);
      expect(socket.remainingChunks()).toBe(0);
    } finally {
      client.close();
    }
  });

  it("expunges messages deleted from Trash when the server supports UIDPLUS", async () => {
    const socket = new TranscriptSocket(mixedChunks(
      "* OK IMAP ready\r\n",
      "A0001 OK LOGIN completed\r\n",
      "* CAPABILITY IMAP4rev1 UIDPLUS MOVE\r\nA0002 OK CAPABILITY completed\r\n",
      "* LIST (\\HasNoChildren \\Trash) \"/\" \"Deleted Messages\"\r\nA0003 OK LIST completed\r\n",
      "* 2 EXISTS\r\nA0004 OK SELECT completed\r\n",
      "A0005 OK STORE completed\r\n",
      "* 1 EXPUNGE\r\nA0006 OK EXPUNGE completed\r\n",
    ));
    const client = await ImapClient.open(config, async () => socket);
    try {
      expect(await client.deleteMessages("Deleted Messages", [7], false)).toBe("Deleted Messages");
      expect(socket.outputText()).toContain("A0005 UID STORE 7 +FLAGS.SILENT (\\Deleted)");
      expect(socket.outputText()).toContain("A0006 UID EXPUNGE 7");
      expect(socket.remainingChunks()).toBe(0);
    } finally {
      client.close();
    }
  });

  it("only flags messages deleted from Trash when UIDPLUS is missing", async () => {
    const socket = new TranscriptSocket(mixedChunks(
      "* OK IMAP ready\r\n",
      "A0001 OK LOGIN completed\r\n",
      "* CAPABILITY IMAP4rev1\r\nA0002 OK CAPABILITY completed\r\n",
      "* LIST (\\HasNoChildren \\Trash) \"/\" \"Trash\"\r\nA0003 OK LIST completed\r\n",
      "* 2 EXISTS\r\nA0004 OK SELECT completed\r\n",
      "A0005 OK STORE completed\r\n",
    ));
    const client = await ImapClient.open(config, async () => socket);
    try {
      await client.deleteMessages("Trash", [7], false);
      expect(socket.outputText()).not.toContain("EXPUNGE");
      expect(socket.remainingChunks()).toBe(0);
    } finally {
      client.close();
    }
  });

  it("appends to Sent when the server sends untagged data before the continuation", async () => {
    const raw = new TextEncoder().encode("Subject: sent\r\n\r\nHi\r\n");
    const socket = new TranscriptSocket(mixedChunks(
      "* OK IMAP ready\r\n",
      "A0001 OK LOGIN completed\r\n",
      "* CAPABILITY IMAP4rev1\r\nA0002 OK CAPABILITY completed\r\n",
      "* LIST (\\HasNoChildren \\Sent) \"/\" \"Sent\"\r\nA0003 OK LIST completed\r\n",
      "* 4 EXISTS\r\n* OK [ALERT] Mailbox almost full\r\n+ Ready for literal data\r\n",
      "A0004 OK [APPENDUID 1 9] APPEND completed\r\n",
    ));
    const client = await ImapClient.open(config, async () => socket);
    try {
      expect(await client.appendToSent(raw)).toBe("Sent");
      expect(socket.remainingChunks()).toBe(0);
    } finally {
      client.close();
    }
  });

  it("reports a socket closed before the greeting as a refused connection", async () => {
    const socket = new TranscriptSocket([]);
    await expect(ImapClient.open(config, async () => socket)).rejects.toBeInstanceOf(ServerRefusedError);
  });

  it("reports a BYE greeting as a refused connection", async () => {
    const socket = new TranscriptSocket(textChunks("* BYE Connection refused\r\n"));
    await expect(ImapClient.open(config, async () => socket)).rejects.toBeInstanceOf(ServerRefusedError);
  });

  it("uses implicit TLS for the iCloud IMAP port", () => {
    expect(imapSocketOptions(config)).toEqual({ secureTransport: "on", allowHalfOpen: false });
  });

  it("requires STARTTLS and upgrades before LOGIN on port 143", async () => {
    const startTlsConfig = {
      ...config,
      imapPort: 143,
      imapTlsMode: "starttls",
    } as MailConfig;
    const socket = new TranscriptSocket(mixedChunks(
      "* OK IMAP ready\r\n",
      "* CAPABILITY IMAP4rev1 STARTTLS\r\nA0001 OK CAPABILITY completed\r\n",
      "A0002 OK Begin TLS negotiation now\r\n",
      "* CAPABILITY IMAP4rev1 UIDPLUS\r\nA0003 OK CAPABILITY completed\r\n",
      "A0004 OK LOGIN completed\r\n",
    ));

    const client = await ImapClient.open(startTlsConfig, async () => socket);
    client.close();

    const output = socket.outputText();
    expect(output.indexOf("A0002 STARTTLS")).toBeGreaterThanOrEqual(0);
    expect(output.indexOf("A0002 STARTTLS")).toBeLessThan(output.indexOf("A0004 LOGIN"));
    expect(output).toContain("A0001 CAPABILITY");
    expect(output).toContain("A0003 CAPABILITY");
  });

  it("rejects a port 143 server that does not advertise STARTTLS", async () => {
    const startTlsConfig = {
      ...config,
      imapPort: 143,
      imapTlsMode: "starttls",
    } as MailConfig;
    const socket = new TranscriptSocket(mixedChunks(
      "* OK IMAP ready\r\n",
      "* CAPABILITY IMAP4rev1 UIDPLUS\r\nA0001 OK CAPABILITY completed\r\n",
    ));

    await expect(ImapClient.open(startTlsConfig, async () => socket)).rejects.toThrow(/does not advertise STARTTLS/u);
    expect(socket.outputText()).not.toContain(" LOGIN ");
  });

  it("rejects an invalid implicit TLS port", () => {
    const invalidConfig = { ...config, imapPort: 143, imapTlsMode: "implicit" } as MailConfig;
    expect(() => imapSocketOptions(invalidConfig)).toThrow(/implicit TLS requires port 993/u);
  });

  it("identifies itself with ID when the server supports it", async () => {
    const socket = new TranscriptSocket(mixedChunks(
      "* OK IMAP ready\r\n",
      "A0001 OK LOGIN completed\r\n",
      "* CAPABILITY IMAP4rev1 ID\r\nA0002 OK CAPABILITY completed\r\n",
      "* ID NIL\r\nA0003 OK ID completed\r\n",
    ));
    const client = await ImapClient.open(config, async () => socket);
    expect(socket.outputText()).toContain('A0003 ID ("name" "Mailboxer" "vendor" "Mailboxer")');
    client.close();
  });
});
