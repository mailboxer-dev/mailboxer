// An in-memory SMTP + IMAP server for end-to-end tests. Messages accepted over
// SMTP are delivered to the INBOX of the same store that the IMAP side serves,
// so a test can send through SmtpClient and read back through ImapClient with
// the real protocol code on both ends. BODYSTRUCTURE and ENVELOPE are built by
// an independent MIME walker below, and strings with quotes or 8-bit bytes are
// sent as IMAP literals the way production servers do.
import type { SocketLike } from "../../src/network";

const encoder = new TextEncoder();

function toBinary(bytes: Uint8Array): string {
  let output = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    output += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return output;
}

function fromBinary(value: string): Uint8Array {
  return Uint8Array.from(value, (character) => character.charCodeAt(0) & 0xff);
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

export interface StoredMessage {
  uid: number;
  raw: Uint8Array;
  flags: string[];
  internalDate: string;
}

export interface Mailbox {
  name: string;
  specialUse?: string;
  uidNext: number;
  messages: StoredMessage[];
}

export interface SmtpEnvelope {
  from: string;
  recipients: string[];
  raw: Uint8Array;
}

export class MailStore {
  readonly mailboxes = new Map<string, Mailbox>();
  readonly smtpEnvelopes: SmtpEnvelope[] = [];
  readonly imapCommands: string[] = [];
  readonly smtpCommands: string[] = [];

  constructor() {
    this.mailboxes.set("INBOX", { name: "INBOX", uidNext: 1, messages: [] });
    this.mailboxes.set("Sent Messages", { name: "Sent Messages", specialUse: "\\Sent", uidNext: 1, messages: [] });
    this.mailboxes.set("Deleted Messages", { name: "Deleted Messages", specialUse: "\\Trash", uidNext: 1, messages: [] });
  }

  append(mailbox: string, raw: Uint8Array, flags: string[] = []): StoredMessage {
    const target = this.mailboxes.get(mailbox);
    if (!target) throw new Error(`No mailbox ${mailbox}`);
    const message = { uid: target.uidNext, raw, flags, internalDate: "02-Dec-2026 00:00:00 +0000" };
    target.uidNext += 1;
    target.messages.push(message);
    return message;
  }

  mailbox(name: string): Mailbox {
    const found = this.mailboxes.get(name);
    if (!found) throw new Error(`No mailbox ${name}`);
    return found;
  }
}

// ---------------------------------------------------------------------------
// Sockets

type Handler = (bytes: Uint8Array) => void;

class FakeSocket implements SocketLike {
  readonly readable: ReadableStream<Uint8Array>;
  readonly writable: WritableStream<Uint8Array>;
  readonly opened = Promise.resolve();
  private controller!: ReadableStreamDefaultController<Uint8Array>;

  constructor(private readonly session: { attach(socket: FakeSocket): void; receive: Handler }) {
    this.readable = new ReadableStream<Uint8Array>({
      start: (controller) => {
        this.controller = controller;
      },
    });
    this.writable = new WritableStream<Uint8Array>({
      write: (chunk) => this.session.receive(new Uint8Array(chunk)),
    });
    session.attach(this);
  }

  push(bytes: Uint8Array): void {
    // Deliver in 16 KiB records like a TLS socket would.
    for (let index = 0; index < bytes.length; index += 16 * 1024) {
      this.controller.enqueue(bytes.slice(index, index + 16 * 1024));
    }
  }

  startTls(): SocketLike {
    return new FakeSocket(this.session);
  }

  close(): void {
    try {
      this.controller.close();
    } catch {
      // Already closed.
    }
  }
}

abstract class LineSession {
  protected socket!: FakeSocket;
  private buffer = "";
  private pendingLiteral: { length: number; then: (data: Uint8Array) => void } | null = null;

  attach(socket: FakeSocket): void {
    this.socket = socket;
  }

  protected send(value: string | Uint8Array): void {
    this.socket.push(typeof value === "string" ? encoder.encode(value) : value);
  }

  protected expectLiteral(length: number, then: (data: Uint8Array) => void): void {
    this.pendingLiteral = { length, then };
  }

  receive(bytes: Uint8Array): void {
    this.buffer += toBinary(bytes);
    this.drain();
  }

  private drain(): void {
    while (true) {
      if (this.pendingLiteral) {
        if (this.buffer.length < this.pendingLiteral.length) return;
        const literal = this.pendingLiteral;
        this.pendingLiteral = null;
        const data = fromBinary(this.buffer.slice(0, literal.length));
        this.buffer = this.buffer.slice(literal.length);
        literal.then(data);
        continue;
      }
      const consumed = this.consume(this.buffer);
      if (consumed === 0) return;
      this.buffer = this.buffer.slice(consumed);
    }
  }

  /** Returns how many buffered characters were handled, or 0 to wait for more. */
  protected consume(buffer: string): number {
    const newline = buffer.indexOf("\r\n");
    if (newline < 0) return 0;
    this.line(buffer.slice(0, newline));
    return newline + 2;
  }

  protected abstract line(line: string): void;
}

// ---------------------------------------------------------------------------
// SMTP

class SmtpSession extends LineSession {
  private tls = false;
  private from = "";
  private recipients: string[] = [];
  private inData = false;

  constructor(private readonly store: MailStore) {
    super();
  }

  start(): void {
    this.send("220 fake.smtp ESMTP ready\r\n");
  }

  protected override consume(buffer: string): number {
    if (!this.inData) return super.consume(buffer);
    const end = buffer.indexOf("\r\n.\r\n");
    if (end < 0) return 0;
    const body = buffer.slice(0, end + 2).split("\r\n").map((line) => (line.startsWith("..") ? line.slice(1) : line)).join("\r\n");
    this.inData = false;
    for (const line of body.split("\r\n")) {
      if (line.length > 998) {
        this.send("554 5.6.0 Line too long\r\n");
        return end + 5;
      }
    }
    const raw = fromBinary(body);
    this.store.smtpEnvelopes.push({ from: this.from, recipients: [...this.recipients], raw });
    this.store.append("INBOX", raw);
    this.send("250 2.0.0 queued\r\n");
    return end + 5;
  }

  protected line(line: string): void {
    const verb = line.split(" ", 1)[0].toUpperCase();
    this.store.smtpCommands.push(verb);
    if (verb === "EHLO") {
      this.send(`250-fake.smtp\r\n250-SIZE 20971520\r\n${this.tls ? "" : "250-STARTTLS\r\n"}250 AUTH PLAIN LOGIN\r\n`);
    } else if (verb === "STARTTLS") {
      this.send("220 2.0.0 Ready to start TLS\r\n");
      this.tls = true;
    } else if (verb === "AUTH") {
      this.send("235 2.7.0 Authentication successful\r\n");
    } else if (verb === "MAIL") {
      this.from = line.match(/<([^>]*)>/u)?.[1] ?? "";
      this.recipients = [];
      this.send("250 2.1.0 OK\r\n");
    } else if (verb === "RCPT") {
      this.recipients.push(line.match(/<([^>]*)>/u)?.[1] ?? "");
      this.send("250 2.1.5 OK\r\n");
    } else if (verb === "DATA") {
      this.inData = true;
      this.send("354 End data with <CR><LF>.<CR><LF>\r\n");
    } else if (verb === "QUIT") {
      this.send("221 2.0.0 bye\r\n");
    } else {
      this.send("502 5.5.2 Unknown command\r\n");
    }
  }
}

// ---------------------------------------------------------------------------
// MIME walker used to answer BODYSTRUCTURE, ENVELOPE, and BODY[part]

interface MimeNode {
  headers: Array<[string, string]>;
  headerText: string;
  body: string;
  type: string;
  subtype: string;
  params: Array<[string, string]>;
  children: MimeNode[];
}

function splitHeaders(text: string): { headerText: string; headers: Array<[string, string]>; body: string } {
  const separator = text.indexOf("\r\n\r\n");
  const headerText = separator < 0 ? text : text.slice(0, separator + 4);
  const body = separator < 0 ? "" : text.slice(separator + 4);
  const unfolded = headerText.replace(/\r\n[ \t]+/gu, " ");
  const headers = unfolded.split("\r\n").filter(Boolean).flatMap((line): Array<[string, string]> => {
    const colon = line.indexOf(":");
    return colon > 0 ? [[line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim()]] : [];
  });
  return { headerText, headers, body };
}

function header(node: { headers: Array<[string, string]> }, name: string): string | null {
  return node.headers.find(([key]) => key === name)?.[1] ?? null;
}

function parseParams(value: string): { main: string; params: Array<[string, string]> } {
  const parts: string[] = [];
  let current = "";
  let quoted = false;
  for (const character of value) {
    if (character === '"') quoted = !quoted;
    if (character === ";" && !quoted) {
      parts.push(current);
      current = "";
    } else {
      current += character;
    }
  }
  parts.push(current);
  const [main, ...rest] = parts.map((part) => part.trim());
  return {
    main: main.toLowerCase(),
    params: rest.filter(Boolean).map((parameter): [string, string] => {
      const equals = parameter.indexOf("=");
      const key = parameter.slice(0, equals).trim();
      let raw = parameter.slice(equals + 1).trim();
      if (raw.startsWith('"') && raw.endsWith('"')) raw = raw.slice(1, -1).replace(/\\(.)/gu, "$1");
      return [key, raw];
    }),
  };
}

function parseNode(text: string): MimeNode {
  const { headerText, headers, body } = splitHeaders(text);
  const contentType = parseParams(header({ headers }, "content-type") ?? "text/plain; charset=us-ascii");
  const [type, subtype] = contentType.main.split("/");
  const node: MimeNode = { headers, headerText, body, type, subtype, params: contentType.params, children: [] };
  if (type === "multipart") {
    const boundary = contentType.params.find(([key]) => key.toLowerCase() === "boundary")?.[1];
    if (!boundary) throw new Error("multipart without boundary");
    const delimiter = `--${boundary}`;
    const sections = `\r\n${body}`.split(`\r\n${delimiter}`);
    for (const section of sections.slice(1)) {
      if (section.startsWith("--")) break;
      node.children.push(parseNode(section.replace(/^[ \t]*\r\n/u, "")));
    }
  }
  return node;
}

function imapString(value: string | null): string {
  if (value === null) return "NIL";
  // Quotes and 8-bit text become literals, as Dovecot and iCloud send them.
  if (/["\\\r\n]|[^\x20-\x7e]/u.test(value)) {
    const bytes = encoder.encode(value);
    return `{${bytes.length}}\r\n${toBinary(bytes)}`;
  }
  return `"${value}"`;
}

function paramList(params: Array<[string, string]>): string {
  if (!params.length) return "NIL";
  return `(${params.map(([key, value]) => `${imapString(key.toUpperCase())} ${imapString(value)}`).join(" ")})`;
}

function bodyStructure(node: MimeNode): string {
  if (node.type === "multipart") {
    const params = node.params.filter(([key]) => key.toLowerCase() === "boundary");
    return `(${node.children.map(bodyStructure).join("")} ${imapString(node.subtype.toUpperCase())} ${paramList(params)} NIL NIL NIL)`;
  }
  const encoding = (header(node, "content-transfer-encoding") ?? "7bit").toUpperCase();
  const id = header(node, "content-id");
  const disposition = header(node, "content-disposition");
  const dispositionValue = disposition
    ? (() => {
      const parsed = parseParams(disposition);
      return `(${imapString(parsed.main.toUpperCase())} ${paramList(parsed.params)})`;
    })()
    : "NIL";
  const size = node.body.length;
  const lines = node.type === "text" ? ` ${node.body.split("\r\n").length}` : "";
  return `(${imapString(node.type.toUpperCase())} ${imapString(node.subtype.toUpperCase())} ${paramList(node.params.filter(([key]) => key.toLowerCase() !== "boundary"))} ${imapString(id)} NIL ${imapString(encoding)} ${size}${lines} NIL ${dispositionValue} NIL NIL)`;
}

function findPart(root: MimeNode, path: string): MimeNode {
  let node = root;
  for (const index of path.split(".").map(Number)) {
    if (node.type !== "multipart") {
      if (index !== 1) throw new Error(`No part ${path}`);
      continue;
    }
    const child = node.children[index - 1];
    if (!child) throw new Error(`No part ${path}`);
    node = child;
  }
  return node;
}

function addressList(value: string | null): string {
  if (!value) return "NIL";
  const entries: string[] = [];
  let current = "";
  let depth = 0;
  let quoted = false;
  for (const character of value) {
    if (character === '"') quoted = !quoted;
    if (character === "<") depth += 1;
    if (character === ">") depth -= 1;
    if (character === "," && !quoted && depth === 0) {
      entries.push(current);
      current = "";
    } else {
      current += character;
    }
  }
  entries.push(current);
  return `(${entries.map((entry) => {
    const match = entry.trim().match(/^(.*?)\s*<([^>]+)>$/u);
    const name = match ? match[1].replace(/^"|"$/gu, "") : "";
    const address = match ? match[2] : entry.trim();
    const [mailbox, host] = address.split("@");
    return `(${name ? imapString(name) : "NIL"} NIL ${imapString(mailbox)} ${imapString(host ?? null)})`;
  }).join("")})`;
}

function envelope(node: MimeNode): string {
  return `(${[
    imapString(header(node, "date")),
    imapString(header(node, "subject")),
    addressList(header(node, "from")),
    addressList(header(node, "sender") ?? header(node, "from")),
    addressList(header(node, "reply-to") ?? header(node, "from")),
    addressList(header(node, "to")),
    addressList(header(node, "cc")),
    "NIL",
    imapString(header(node, "in-reply-to")),
    imapString(header(node, "message-id")),
  ].join(" ")})`;
}

// ---------------------------------------------------------------------------
// IMAP

class ImapSession extends LineSession {
  private selected: Mailbox | null = null;

  constructor(private readonly store: MailStore) {
    super();
  }

  start(): void {
    this.send("* OK fake IMAP ready\r\n");
  }

  protected line(line: string): void {
    const [tag, ...rest] = line.split(" ");
    const command = rest.join(" ");
    const verb = (rest[0] ?? "").toUpperCase();
    this.store.imapCommands.push(verb === "UID" ? `UID ${(rest[1] ?? "").toUpperCase()}` : verb);
    if (verb === "LOGIN") {
      this.send(`${tag} OK LOGIN completed\r\n`);
    } else if (verb === "CAPABILITY") {
      this.send(`* CAPABILITY IMAP4rev1 UIDPLUS MOVE SPECIAL-USE\r\n${tag} OK CAPABILITY completed\r\n`);
    } else if (verb === "LIST" || verb === "LSUB") {
      for (const mailbox of this.store.mailboxes.values()) {
        this.send(`* ${verb} (\\HasNoChildren${mailbox.specialUse ? ` ${mailbox.specialUse}` : ""}) "/" "${mailbox.name}"\r\n`);
      }
      this.send(`${tag} OK ${verb} completed\r\n`);
    } else if (verb === "SELECT" || verb === "EXAMINE") {
      const name = command.slice(verb.length + 1).replace(/^"|"$/gu, "");
      this.selected = this.store.mailbox(name);
      this.send(`* ${this.selected.messages.length} EXISTS\r\n${tag} OK ${verb} completed\r\n`);
    } else if (verb === "UID" && rest[1]?.toUpperCase() === "SEARCH") {
      this.send(`* SEARCH ${this.selected?.messages.map((message) => message.uid).join(" ") ?? ""}\r\n${tag} OK SEARCH completed\r\n`);
    } else if (verb === "UID" && rest[1]?.toUpperCase() === "FETCH") {
      this.fetch(tag, Number(rest[2]), rest.slice(3).join(" "));
    } else if (verb === "APPEND") {
      const match = command.match(/^APPEND "([^"]+)"(?: \(([^)]*)\))? \{(\d+)\}$/iu);
      if (!match) {
        this.send(`${tag} BAD APPEND\r\n`);
        return;
      }
      this.send("+ Ready for literal data\r\n");
      this.expectLiteral(Number(match[3]), (data) => {
        const stored = this.store.append(match[1], data, match[2] ? match[2].split(" ") : []);
        this.afterLiteral = () => this.send(`${tag} OK [APPENDUID 1 ${stored.uid}] APPEND completed\r\n`);
      });
    } else if (verb === "LOGOUT") {
      this.send(`* BYE\r\n${tag} OK LOGOUT completed\r\n`);
    } else if (line === "" && this.afterLiteral) {
      const done = this.afterLiteral;
      this.afterLiteral = null;
      done();
    } else {
      this.send(`${tag} BAD unsupported ${verb}\r\n`);
    }
  }

  private afterLiteral: (() => void) | null = null;

  private fetch(tag: string, uid: number, items: string): void {
    const message = this.selected?.messages.find((candidate) => candidate.uid === uid);
    if (!message) {
      this.send(`${tag} OK FETCH completed\r\n`);
      return;
    }
    const raw = toBinary(message.raw);
    const root = parseNode(raw);
    const fields: string[] = [`UID ${uid}`];
    const upper = items.toUpperCase();
    if (upper.includes("FLAGS")) fields.push(`FLAGS (${message.flags.join(" ")})`);
    if (upper.includes("RFC822.SIZE")) fields.push(`RFC822.SIZE ${message.raw.length}`);
    if (upper.includes("INTERNALDATE")) fields.push(`INTERNALDATE "${message.internalDate}"`);
    if (upper.includes("ENVELOPE")) fields.push(`ENVELOPE ${envelope(root)}`);
    if (upper.includes("BODYSTRUCTURE")) fields.push(`BODYSTRUCTURE ${bodyStructure(root)}`);
    const section = items.match(/BODY\.PEEK\[([^\]]*)\]/iu);
    if (section) {
      const name = section[1].toUpperCase();
      const content = name === ""
        ? raw
        : name === "HEADER"
          ? root.headerText
          : findPart(root, name).body;
      fields.push(`BODY[${section[1]}] {${content.length}}\r\n${content}`);
    }
    this.send(fromBinary(`* 1 FETCH (${fields.join(" ")})\r\n${tag} OK FETCH completed\r\n`));
  }
}

export function smtpConnector(store: MailStore): () => Promise<SocketLike> {
  return async () => {
    const session = new SmtpSession(store);
    const socket = new FakeSocket(session);
    session.start();
    return socket;
  };
}

export function imapConnector(store: MailStore): () => Promise<SocketLike> {
  return async () => {
    const session = new ImapSession(store);
    const socket = new FakeSocket(session);
    session.start();
    return socket;
  };
}

export { concat, fromBinary, toBinary };
