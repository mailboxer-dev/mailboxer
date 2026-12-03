import { connect } from "cloudflare:sockets";
import {
  formatUidSet,
  quoteImapMailboxName,
  quoteImapString,
} from "./codec";
import {
  inlineLiterals,
  isMailboxChangeLine,
  parseFetchStructure,
  parseListLine,
  parseSearchResponse,
  parseStatusResponse,
  type MailboxStatus,
  type TextBodyPart,
} from "./parsers";
import {
  MAX_ATTACHMENT_BYTES,
  MAX_COMPOSED_MESSAGE_BYTES,
  MAX_ENCODED_ATTACHMENT_BYTES,
  MAX_MESSAGE_BYTES,
  type Mailbox,
  type MessageMetadata,
} from "../types";
import type { MailConfig } from "../types";
import { ServerRefusedError, SocketConnection, withTimeout, type SocketLike } from "../network";
import { compileSearch, type SearchFilters } from "./search";
import { protocolCommandName, withSpan } from "../tracing";

const IMAP_TIMEOUT_MS = 30_000;
const MAX_PROTOCOL_LITERAL_BYTES = MAX_MESSAGE_BYTES;
const MAX_PROTOCOL_LINE_BYTES = 256 * 1024;
// `* SEARCH` returns every matching UID on one line; large mailboxes need ~8 bytes per message.
const MAX_SEARCH_LINE_BYTES = 8 * 1024 * 1024;

export class ImapProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImapProtocolError";
  }
}

export class MessageTooLargeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MessageTooLargeError";
  }
}

export type IdleOutcome = "changed" | "timeout" | "aborted";

export interface IdleOptions {
  /** Maximum time to stay in IDLE before returning "timeout" (RFC 2177 asks clients to re-issue IDLE at least every 29 minutes). */
  maxMs: number;
  signal?: AbortSignal;
}

export interface ImapResponse {
  tag: string;
  status: "OK" | "NO" | "BAD" | "UNKNOWN";
  lines: string[];
  literals: Uint8Array[];
}

export type ImapConnector = (config: MailConfig) => Promise<SocketLike>;

type ImapTlsMode = "implicit" | "starttls";

type ImapTransportConfig = MailConfig & {
  imapTlsMode?: ImapTlsMode;
};

function imapTlsMode(config: MailConfig): ImapTlsMode {
  const configured = (config as ImapTransportConfig).imapTlsMode;
  if (configured === "implicit" || configured === "starttls") return configured;
  if (configured !== undefined) throw new ImapProtocolError("Unsupported IMAP TLS mode");
  return config.imapPort === 143 ? "starttls" : "implicit";
}

function validateImapTransport(config: MailConfig, mode: ImapTlsMode): void {
  if (mode === "implicit" && config.imapPort !== 993) {
    throw new ImapProtocolError("IMAP implicit TLS requires port 993");
  }
  if (mode === "starttls" && config.imapPort !== 143) {
    throw new ImapProtocolError("IMAP STARTTLS requires port 143");
  }
}

export function imapSocketOptions(config: MailConfig): {
  secureTransport: "on" | "starttls";
  allowHalfOpen: false;
} {
  const mode = imapTlsMode(config);
  validateImapTransport(config, mode);
  return {
    secureTransport: mode === "implicit" ? "on" : "starttls",
    allowHalfOpen: false,
  };
}

async function defaultConnector(config: MailConfig): Promise<SocketLike> {
  const socket = connect(
    { hostname: config.imapHost, port: config.imapPort },
    imapSocketOptions(config),
  );
  if (socket.opened) await socket.opened;
  return socket;
}

function statusFromLine(line: string, tag: string): ImapResponse["status"] {
  const match = line.match(new RegExp(`^${tag}\\s+(OK|NO|BAD)\\b`, "iu"));
  if (!match) return "UNKNOWN";
  return match[1].toUpperCase() as ImapResponse["status"];
}

function capabilityTokens(lines: string[]): Set<string> {
  const capabilities = new Set<string>();
  for (const line of lines) {
    const match = line.match(/^\*\s+CAPABILITY\s+(.+)$/iu);
    if (!match) continue;
    for (const capability of match[1].split(/\s+/u)) capabilities.add(capability.toUpperCase());
  }
  return capabilities;
}

function flagList(flags: string[]): string {
  if (!flags.length) throw new Error("At least one flag is required");
  return `(${flags.join(" ")})`;
}

export class ImapClient {
  private readonly connection: SocketConnection;
  private readonly config: MailConfig;
  private tagNumber = 0;
  private selectedMailbox: string | null = null;
  private selectedReadOnly = true;
  private capabilities = new Set<string>();

  private constructor(connection: SocketConnection, config: MailConfig) {
    this.connection = connection;
    this.config = config;
  }

  static async open(config: MailConfig, connector: ImapConnector = defaultConnector): Promise<ImapClient> {
    return withSpan(
      "mail.imap.open",
      {
        "server.port": config.imapPort,
        "mail.imap.tls_mode": imapTlsMode(config),
      },
      async (span) => {
        validateImapTransport(config, imapTlsMode(config));
        const socket = await connector(config);
        const client = new ImapClient(new SocketConnection(socket), config);
        try {
          await client.initialize();
          span.setAttribute("mail.imap.capability_count", client.capabilities.size);
          return client;
        } catch (error) {
          client.close();
          throw error;
        }
      },
    );
  }

  private nextTag(): string {
    this.tagNumber += 1;
    return `A${this.tagNumber.toString(16).padStart(4, "0")}`;
  }

  private async initialize(): Promise<void> {
    let greeting: string;
    try {
      greeting = await withTimeout(this.connection.readLine(), IMAP_TIMEOUT_MS, "IMAP greeting");
    } catch (error) {
      if (error instanceof Error && error.message === "Remote socket closed") {
        throw new ServerRefusedError("IMAP server closed the connection before its greeting");
      }
      throw error;
    }
    if (/^\*\s+BYE\b/iu.test(greeting)) {
      throw new ServerRefusedError(`IMAP server refused the connection: ${greeting.slice(0, 160)}`);
    }
    if (!/^\*\s+(?:OK|PREAUTH)\b/iu.test(greeting)) {
      throw new ImapProtocolError("IMAP server did not provide an OK greeting");
    }

    const preAuthenticated = /^\*\s+PREAUTH\b/iu.test(greeting);
    if (imapTlsMode(this.config) === "starttls") {
      const beforeTls = await this.command("CAPABILITY");
      this.capabilities = capabilityTokens(beforeTls.lines);
      if (!this.supports("STARTTLS")) {
        throw new ImapProtocolError("IMAP server does not advertise STARTTLS");
      }
      await this.command("STARTTLS");
      await this.connection.startTls();

      // RFC 2595 requires capabilities to be refreshed after STARTTLS.
      const afterTls = await this.command("CAPABILITY");
      this.capabilities = capabilityTokens(afterTls.lines);
    }

    if (!preAuthenticated) {
      await this.command(`LOGIN ${quoteImapString(this.config.imapUser)} ${quoteImapString(this.config.password)}`);
    }

    if (imapTlsMode(this.config) === "implicit") {
      const response = await this.command("CAPABILITY");
      this.capabilities = capabilityTokens(response.lines);
    }

    // NetEase (163.com, 126.com) refuses SELECT with "Unsafe Login" until the
    // client identifies itself with RFC 2971 ID. Other servers just log it.
    if (this.supports("ID")) {
      try {
        await this.command('ID ("name" "Mailboxer" "vendor" "Mailboxer")');
      } catch (error) {
        if (!(error instanceof ImapProtocolError)) throw error;
      }
    }
  }

  private async readResponse(
    tag: string,
    maxLiteralBytes: number,
    maxLineBytes = MAX_PROTOCOL_LINE_BYTES,
  ): Promise<ImapResponse> {
    const lines: string[] = [];
    const literals: Uint8Array[] = [];
    while (true) {
      let line = await withTimeout(this.connection.readLine(maxLineBytes), IMAP_TIMEOUT_MS, "IMAP response");
      while (true) {
        lines.push(line);
        const literal = line.match(/\{(\d+)(?:\+)?\}$/u);
        if (!literal) break;
        const length = Number(literal[1]);
        if (!Number.isSafeInteger(length)) throw new ImapProtocolError("Invalid IMAP literal length");
        if (length > maxLiteralBytes) {
          throw new MessageTooLargeError(`IMAP literal exceeds ${maxLiteralBytes} bytes`);
        }
        literals.push(
          await withTimeout(
            this.connection.readExactly(length),
            IMAP_TIMEOUT_MS,
            "IMAP literal",
          ),
        );
        line = await withTimeout(this.connection.readLine(), IMAP_TIMEOUT_MS, "IMAP literal suffix");
      }
      const responseStatus = statusFromLine(line, tag);
      if (responseStatus !== "UNKNOWN") {
        return { tag, status: responseStatus, lines, literals };
      }
    }
  }

  private async command(
    command: string,
    maxLiteralBytes = MAX_PROTOCOL_LITERAL_BYTES,
    maxLineBytes = MAX_PROTOCOL_LINE_BYTES,
  ): Promise<ImapResponse> {
    return withSpan(
      "mail.imap.command",
      {
        "mail.imap.command_name": protocolCommandName(command),
        "mail.imap.max_literal_bytes": maxLiteralBytes,
      },
      async (span) => {
        const tag = this.nextTag();
        await this.connection.writeText(`${tag} ${command}\r\n`);
        const response = await this.readResponse(tag, maxLiteralBytes, maxLineBytes);
        span.setAttribute("mail.imap.response_status", response.status);
        span.setAttribute("mail.imap.literal_count", response.literals.length);
        if (response.status !== "OK") {
          throw new ImapProtocolError(`IMAP ${response.status} response for ${command.split(" ")[0]}`);
        }
        return response;
      },
    );
  }

  private async selectMailbox(mailbox: string, readOnly: boolean): Promise<void> {
    if (this.selectedMailbox === mailbox && (!this.selectedReadOnly || readOnly)) return;
    await this.command(`${readOnly ? "EXAMINE" : "SELECT"} ${quoteImapMailboxName(mailbox)}`);
    this.selectedMailbox = mailbox;
    this.selectedReadOnly = readOnly;
  }

  private supports(capability: string): boolean {
    return this.capabilities.has(capability.toUpperCase());
  }

  supportsIdle(): boolean {
    return this.supports("IDLE");
  }

  async status(mailbox: string): Promise<MailboxStatus> {
    return withSpan("mail.imap.status", {}, async () => {
      const response = await this.command(
        `STATUS ${quoteImapMailboxName(mailbox)} (MESSAGES UNSEEN UIDNEXT UIDVALIDITY)`,
        64 * 1024,
      );
      return parseStatusResponse(response.lines);
    });
  }

  /**
   * Waits in RFC 2177 IDLE on a read-only selected mailbox until the server
   * reports a change, `maxMs` elapses, or `signal` aborts. A change reported
   * while entering or leaving IDLE also counts as "changed".
   */
  async idle(mailbox: string, options: IdleOptions): Promise<IdleOutcome> {
    if (!this.supportsIdle()) throw new ImapProtocolError("IMAP server does not advertise IDLE");
    return withSpan("mail.imap.idle", { "mail.imap.idle_max_ms": options.maxMs }, async (span) => {
      await this.selectMailbox(mailbox, true);
      const tag = this.nextTag();
      await this.connection.writeText(`${tag} IDLE\r\n`);

      let changed = false;
      while (true) {
        const line = await withTimeout(this.connection.readLine(), IMAP_TIMEOUT_MS, "IMAP IDLE continuation");
        if (/^\+/u.test(line)) break;
        if (statusFromLine(line, tag) !== "UNKNOWN") throw new ImapProtocolError("IMAP server rejected IDLE");
        if (/^\*\s+BYE\b/iu.test(line)) throw new ImapProtocolError("IMAP server closed the connection");
        if (isMailboxChangeLine(line)) changed = true;
      }

      const nextLine = (): Promise<string> => {
        const pending = this.connection.readLine();
        pending.catch(() => undefined);
        return pending;
      };

      let timer: ReturnType<typeof setTimeout> | undefined;
      let removeAbort: (() => void) | undefined;
      const stop = new Promise<"timeout" | "aborted">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), options.maxMs);
        if (options.signal?.aborted) resolve("aborted");
        const onAbort = () => resolve("aborted");
        options.signal?.addEventListener("abort", onAbort, { once: true });
        removeAbort = () => options.signal?.removeEventListener("abort", onAbort);
      });

      let outcome: IdleOutcome | undefined = changed ? "changed" : undefined;
      let pending = nextLine();
      let serverEnded = false;
      try {
        while (outcome === undefined) {
          const next = await Promise.race([pending.then((line) => ({ line })), stop.then((reason) => ({ reason }))]);
          if ("reason" in next) {
            outcome = next.reason;
            break;
          }
          pending = nextLine();
          if (/^\*\s+BYE\b/iu.test(next.line)) throw new ImapProtocolError("IMAP server closed the connection");
          if (statusFromLine(next.line, tag) !== "UNKNOWN") {
            serverEnded = true;
            outcome = "timeout";
          } else if (isMailboxChangeLine(next.line)) {
            outcome = "changed";
          }
        }
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        removeAbort?.();
      }

      span.setAttribute("mail.imap.idle_outcome", outcome);
      if (outcome === "aborted") return outcome;
      if (!serverEnded) {
        await this.connection.writeText("DONE\r\n");
        let line = await withTimeout(pending, IMAP_TIMEOUT_MS, "IMAP IDLE completion");
        while (statusFromLine(line, tag) === "UNKNOWN") {
          if (isMailboxChangeLine(line)) outcome = "changed";
          line = await withTimeout(this.connection.readLine(), IMAP_TIMEOUT_MS, "IMAP IDLE completion");
        }
        if (statusFromLine(line, tag) !== "OK") throw new ImapProtocolError("IMAP IDLE did not complete");
      }
      return outcome;
    });
  }

  async listMailboxes(subscribedOnly = false): Promise<Mailbox[]> {
    return withSpan(
      "mail.imap.list_mailboxes",
      { "mail.imap.subscribed_only": subscribedOnly },
      async (span) => {
        const response = await this.command(`${subscribedOnly ? "LSUB" : "LIST"} "" "*"`);
        const mailboxes = response.lines.flatMap((line) => {
          const mailbox = parseListLine(line);
          return mailbox ? [mailbox] : [];
        });
        span.setAttribute("mail.imap.mailbox_count", mailboxes.length);
        return mailboxes;
      },
    );
  }

  async search(mailbox: string, filters: SearchFilters): Promise<number[]> {
    return withSpan(
      "mail.imap.search",
      {
        "mail.imap.search_filter_count": Object.values(filters).filter((value) => value !== undefined).length,
      },
      async (span) => {
        await this.selectMailbox(mailbox, true);
        const response = await this.command(
          `UID SEARCH ${compileSearch(filters)}`,
          MAX_PROTOCOL_LITERAL_BYTES,
          MAX_SEARCH_LINE_BYTES,
        );
        const uids = parseSearchResponse(response.lines);
        span.setAttribute("mail.imap.result_uid_count", uids.length);
        return uids;
      },
    );
  }

  async fetchMetadata(mailbox: string, uid: number): Promise<MessageMetadata> {
    return (await this.fetchStructure(mailbox, uid)).metadata;
  }

  async fetchStructure(mailbox: string, uid: number): Promise<{ metadata: MessageMetadata; textParts: TextBodyPart[] }> {
    if (!Number.isSafeInteger(uid) || uid < 1) throw new Error("UID must be a positive integer");
    return withSpan("mail.imap.fetch_metadata", {}, async (span) => {
      await this.selectMailbox(mailbox, true);
      const response = await this.command(
        `UID FETCH ${uid} (UID FLAGS RFC822.SIZE INTERNALDATE ENVELOPE BODYSTRUCTURE)`,
        512 * 1024,
      );
      const structure = parseFetchStructure(response.lines, response.literals);
      if (!structure) throw new ImapProtocolError("IMAP response did not contain message metadata");
      span.setAttribute("mail.imap.message_size_bytes", structure.metadata.size);
      span.setAttribute("mail.imap.attachment_count", structure.metadata.attachments.length);
      return structure;
    });
  }

  /**
   * Fetches metadata for several messages with one `UID FETCH` instead of one
   * round trip per message. Returns them in the order of `uids`; UIDs the
   * server no longer has (expunged meanwhile) are left out.
   */
  async fetchMetadataBatch(mailbox: string, uids: number[]): Promise<MessageMetadata[]> {
    if (!uids.length) return [];
    for (const uid of uids) {
      if (!Number.isSafeInteger(uid) || uid < 1) throw new Error("UID must be a positive integer");
    }
    return withSpan("mail.imap.fetch_metadata_batch", { "mail.imap.uid_count": uids.length }, async (span) => {
      await this.selectMailbox(mailbox, true);
      const response = await this.command(
        `UID FETCH ${formatUidSet(uids)} (UID FLAGS RFC822.SIZE INTERNALDATE ENVELOPE BODYSTRUCTURE)`,
        512 * 1024,
      );
      const byUid = new Map<number, MessageMetadata>();
      for (const group of splitFetchResponses(inlineLiterals(response.lines, response.literals))) {
        const structure = parseFetchStructure(group);
        if (structure) byUid.set(structure.metadata.uid, structure.metadata);
      }
      const messages = uids.flatMap((uid) => {
        const metadata = byUid.get(uid);
        return metadata ? [metadata] : [];
      });
      span.setAttribute("mail.imap.result_count", messages.length);
      return messages;
    });
  }

  /** Fetches only the header block of a message, bounded to 256 KiB. */
  async fetchHeader(mailbox: string, uid: number): Promise<Uint8Array> {
    if (!Number.isSafeInteger(uid) || uid < 1) throw new Error("UID must be a positive integer");
    await this.selectMailbox(mailbox, true);
    const response = await this.command(`UID FETCH ${uid} (UID BODY.PEEK[HEADER])`, 256 * 1024);
    const raw = response.literals[0];
    if (!raw) throw new ImapProtocolError("IMAP response did not contain message headers");
    return raw;
  }

  async fetchRaw(mailbox: string, uid: number, expectedSize?: number): Promise<Uint8Array> {
    if (!Number.isSafeInteger(uid) || uid < 1) throw new Error("UID must be a positive integer");
    if (expectedSize !== undefined && expectedSize > MAX_MESSAGE_BYTES) {
      throw new MessageTooLargeError(`Message exceeds ${MAX_MESSAGE_BYTES} bytes`);
    }
    return withSpan(
      "mail.imap.fetch_message",
      { "mail.imap.expected_size_bytes": expectedSize },
      async (span) => {
        await this.selectMailbox(mailbox, true);
        const response = await this.command(
          `UID FETCH ${uid} (UID RFC822.SIZE BODY.PEEK[])`,
          MAX_MESSAGE_BYTES,
        );
        const raw = response.literals[0];
        if (!raw) throw new ImapProtocolError("IMAP response did not contain message content");
        if (raw.byteLength > MAX_MESSAGE_BYTES) {
          throw new MessageTooLargeError(`Message exceeds ${MAX_MESSAGE_BYTES} bytes`);
        }
        span.setAttribute("mail.imap.bytes", raw.byteLength);
        return raw;
      },
    );
  }

  /**
   * Fetches one body part in its transfer encoding. `expectedSize` is the
   * BODYSTRUCTURE size, which is the encoded size (base64 is ~4/3 of the
   * decoded bytes), so it is checked against the encoded limit; callers check
   * the decoded size against MAX_ATTACHMENT_BYTES.
   */
  async fetchBodyPart(mailbox: string, uid: number, part: string, expectedSize?: number): Promise<Uint8Array> {
    if (!Number.isSafeInteger(uid) || uid < 1) throw new Error("UID must be a positive integer");
    if (!/^\d+(?:\.\d+)*$/u.test(part)) throw new Error("Invalid IMAP body part");
    if (expectedSize !== undefined && expectedSize > MAX_ENCODED_ATTACHMENT_BYTES) {
      throw new MessageTooLargeError(`Attachment exceeds ${MAX_ATTACHMENT_BYTES} bytes`);
    }
    return withSpan(
      "mail.imap.fetch_attachment",
      { "mail.imap.expected_size_bytes": expectedSize },
      async (span) => {
        await this.selectMailbox(mailbox, true);
        const response = await this.command(
          `UID FETCH ${uid} (UID BODY.PEEK[${part}])`,
          MAX_ENCODED_ATTACHMENT_BYTES,
        );
        const raw = response.literals[0];
        if (!raw) throw new ImapProtocolError("IMAP response did not contain attachment content");
        span.setAttribute("mail.imap.bytes", raw.byteLength);
        return raw;
      },
    );
  }

  async setFlags(mailbox: string, uids: number[], add: string[], remove: string[]): Promise<void> {
    return withSpan(
      "mail.imap.set_flags",
      {
        "mail.imap.uid_count": uids.length,
        "mail.imap.add_flag_count": add.length,
        "mail.imap.remove_flag_count": remove.length,
      },
      async () => {
        await this.selectMailbox(mailbox, false);
        const uidSet = formatUidSet(uids);
        if (add.length) await this.command(`UID STORE ${uidSet} +FLAGS.SILENT ${flagList(add)}`);
        if (remove.length) await this.command(`UID STORE ${uidSet} -FLAGS.SILENT ${flagList(remove)}`);
      },
    );
  }

  async moveMessages(source: string, destination: string, uids: number[]): Promise<void> {
    return withSpan(
      "mail.imap.move_messages",
      { "mail.imap.uid_count": uids.length },
      async (span) => {
        const uidSet = formatUidSet(uids);
        await this.selectMailbox(source, false);
        if (this.supports("MOVE")) {
          span.setAttribute("mail.imap.move_strategy", "move");
          await this.command(`UID MOVE ${uidSet} ${quoteImapMailboxName(destination)}`);
          return;
        }
        if (!this.supports("UIDPLUS")) {
          throw new ImapProtocolError("The IMAP server does not advertise MOVE or UIDPLUS");
        }
        span.setAttribute("mail.imap.move_strategy", "copy_delete");
        await this.command(`UID COPY ${uidSet} ${quoteImapMailboxName(destination)}`);
        await this.command(`UID STORE ${uidSet} +FLAGS.SILENT (\\Deleted)`);
        await this.command(`UID EXPUNGE ${uidSet}`);
      },
    );
  }

  async deleteMessages(mailbox: string, uids: number[], permanent: boolean): Promise<string> {
    return withSpan(
      "mail.imap.delete_messages",
      { "mail.imap.uid_count": uids.length, "mail.imap.permanent": permanent },
      async (span) => {
        const uidSet = formatUidSet(uids);
        if (permanent) {
          await this.selectMailbox(mailbox, false);
          if (!this.supports("UIDPLUS")) {
            throw new ImapProtocolError("Permanent deletion requires IMAP UIDPLUS support");
          }
          span.setAttribute("mail.imap.delete_strategy", "permanent");
          await this.command(`UID STORE ${uidSet} +FLAGS.SILENT (\\Deleted)`);
          await this.command(`UID EXPUNGE ${uidSet}`);
          return mailbox;
        }

        const trash = (await this.listMailboxes()).find((candidate) => candidate.specialUse?.toLowerCase() === "\\trash");
        if (!trash) throw new ImapProtocolError("No IMAP mailbox advertised with the \\Trash special-use flag");
        if (trash.name.toLowerCase() === mailbox.toLowerCase()) {
          await this.selectMailbox(mailbox, false);
          await this.command(`UID STORE ${uidSet} +FLAGS.SILENT (\\Deleted)`);
          // Deleting from Trash means deleting for good. UID EXPUNGE removes only
          // these messages; without UIDPLUS a plain EXPUNGE would also purge
          // anything else flagged \Deleted, so the flag is left for the client.
          if (this.supports("UIDPLUS")) {
            span.setAttribute("mail.imap.delete_strategy", "trash_expunge");
            await this.command(`UID EXPUNGE ${uidSet}`);
          } else {
            span.setAttribute("mail.imap.delete_strategy", "trash_flag");
          }
          return trash.name;
        }
        span.setAttribute("mail.imap.delete_strategy", "trash_move");
        await this.moveMessages(mailbox, trash.name, uids);
        return trash.name;
      },
    );
  }

  async appendToSent(raw: Uint8Array): Promise<string> {
    return withSpan(
      "mail.imap.append_sent",
      { "mail.imap.bytes": raw.byteLength },
      async (span) => {
        const sent = (await this.listMailboxes()).find((candidate) => candidate.specialUse?.toLowerCase() === "\\sent");
        if (!sent) throw new ImapProtocolError("No IMAP mailbox advertised with the \\Sent special-use flag");
        if (raw.byteLength > MAX_COMPOSED_MESSAGE_BYTES) throw new MessageTooLargeError("Sent message is too large");
        const tag = this.nextTag();
        await this.connection.writeText(
          `${tag} APPEND ${quoteImapMailboxName(sent.name)} (\\Seen) {${raw.byteLength}}\r\n`,
        );
        // Servers may send untagged data (EXISTS, alerts) before the "+" continuation.
        while (true) {
          const line = await withTimeout(this.connection.readLine(), IMAP_TIMEOUT_MS, "IMAP APPEND continuation");
          if (/^\+/u.test(line)) break;
          if (!/^\*\s/u.test(line)) throw new ImapProtocolError("IMAP server rejected APPEND literal");
          if (/^\*\s+BYE\b/iu.test(line)) throw new ImapProtocolError("IMAP server closed the connection");
        }
        await this.connection.writeBytes(raw);
        await this.connection.writeText("\r\n");
        const response = await this.readResponse(tag, 64 * 1024);
        span.setAttribute("mail.imap.response_status", response.status);
        span.setAttribute("mail.imap.literal_count", response.literals.length);
        if (response.status !== "OK") throw new ImapProtocolError("IMAP APPEND failed");
        return sent.name;
      },
    );
  }

  close(): void {
    this.connection.close();
  }

  static async fromConfig(config: MailConfig): Promise<ImapClient> {
    return ImapClient.open(config);
  }
}

/** Splits literal-inlined response lines into one group per `* n FETCH` response. */
function splitFetchResponses(lines: string[]): string[][] {
  const groups: string[][] = [];
  for (const line of lines) {
    if (/^\*\s+\d+\s+FETCH\s+/iu.test(line)) groups.push([line]);
    else if (groups.length && !/^\*\s/u.test(line)) groups.at(-1)?.push(line);
  }
  return groups;
}

export async function withImapConfig<T>(config: MailConfig, operation: (client: ImapClient) => Promise<T>): Promise<T> {
  return withSpan("mail.imap.session", {}, async () => {
    const client = await ImapClient.fromConfig(config);
    try {
      return await operation(client);
    } finally {
      client.close();
    }
  });
}
