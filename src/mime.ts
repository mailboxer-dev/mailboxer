import PostalMime, { type Attachment, type Email } from "postal-mime";
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_COUNT,
  MAX_COMPOSED_MESSAGE_BYTES,
  MAX_INLINE_ATTACHMENT_BYTES,
  MAX_MESSAGE_BYTES,
  type AttachmentPart,
  type MessageMetadata,
  type ParsedMessage,
} from "./types";
import { containsAsciiControl } from "./security";
import { encodeHeaderWords, formatMimeParameter } from "./encoded-words";

export interface ComposeAttachment {
  filename: string;
  mimeType: string;
  contentBase64: string;
  /**
   * With a contentId and an HTML body, the part is sent inline in a
   * multipart/related container so `<img src="cid:...">` resolves.
   */
  contentId?: string;
}

export interface ComposeInput {
  from: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  replyTo?: string[];
  subject: string;
  text?: string;
  html?: string;
  attachments?: ComposeAttachment[];
  messageId?: string;
  inReplyTo?: string;
  references?: string[];
  date?: Date;
}

function base64Encode(bytes: Uint8Array): string {
  const chunks: string[] = [];
  for (let index = 0; index < bytes.length; index += 0x8000) {
    chunks.push(String.fromCharCode(...bytes.subarray(index, index + 0x8000)));
  }
  return btoa(chunks.join(""));
}

export function encodeBase64(bytes: Uint8Array): string {
  return base64Encode(bytes);
}

export function decodeBase64(value: string): Uint8Array {
  const compact = value.replace(/\s+/gu, "");
  if (!compact || compact.length % 4 === 1 || !/^[A-Za-z0-9+/]*={0,2}$/u.test(compact)) {
    throw new Error("Invalid base64 content");
  }
  const binary = atob(compact);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function normalizeCrlf(value: string): string {
  return value.replace(/\r\n/gu, "\n").replace(/\r/gu, "\n").replace(/\n/gu, "\r\n");
}

function encodeHeader(value: string): string {
  if (containsAsciiControl(value)) throw new Error("Header contains an invalid control character");
  if (/^[\x20-\x7e]*$/u.test(value)) return value;
  return encodeHeaderWords(value);
}

function parseMailbox(value: string): { name: string; address: string } {
  const input = value.trim();
  if (containsAsciiControl(input)) throw new Error("Address contains an injection character");
  const display = input.match(/^(.+?)\s*<([^<>\s]+)>$/u);
  const name = display ? display[1].trim().replace(/^"(.*)"$/u, "$1") : "";
  const address = (display ? display[2] : input).trim();
  if (
    address.length > 320 ||
    !/^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+$/iu.test(address)
  ) {
    throw new Error("Invalid email address");
  }
  if (name && (containsAsciiControl(name) || /[<>]/u.test(name))) throw new Error("Address display name is invalid");
  return { name, address };
}

export function validateAddress(value: string): string {
  const parsed = parseMailbox(value);
  return parsed.address;
}

function formatMailbox(value: string): string {
  const parsed = parseMailbox(value);
  if (!parsed.name) return parsed.address;
  return `${encodeHeaderWords(parsed.name)} <${parsed.address}>`;
}

/** Joins addresses with folding so a long recipient list stays within the 998-octet line limit. */
function addressHeader(name: string, values: string[]): string {
  return `${name}: ${values.join(",\r\n ")}`;
}

function normalizeFilename(value: string): string {
  const filename = value.trim();
  if (
    !filename ||
    filename.length > 255 ||
    containsAsciiControl(filename) ||
    filename.includes("/") ||
    filename.includes("\\")
  ) {
    throw new Error("Attachment filename is invalid");
  }
  return filename;
}

function wrapBase64(value: string): string {
  const lines: string[] = [];
  for (let index = 0; index < value.length; index += 76) lines.push(value.slice(index, index + 76));
  return lines.join("\r\n");
}

function isQpLiteral(byte: number): boolean {
  return (byte >= 33 && byte <= 126 && byte !== 61) || byte === 32 || byte === 9;
}

function hexByte(byte: number): string {
  return `=${byte.toString(16).toUpperCase().padStart(2, "0")}`;
}

/** RFC 2045 quoted-printable for CRLF-normalized text, with soft breaks at 76 characters. */
export function encodeQuotedPrintable(text: string): string {
  return text.split("\r\n").map((line) => {
    const bytes = new TextEncoder().encode(line);
    const output: string[] = [];
    let current = "";
    bytes.forEach((byte, index) => {
      const last = index === bytes.length - 1;
      // Trailing whitespace is encoded so transports cannot strip it, and a
      // leading period is encoded so naive SMTP relays cannot mangle it.
      let token = isQpLiteral(byte) && !(last && (byte === 32 || byte === 9)) ? String.fromCharCode(byte) : hexByte(byte);
      if (byte === 0x2e && current === "") token = hexByte(byte);
      if (current.length + token.length > (last ? 76 : 75)) {
        output.push(`${current}=`);
        current = token === "." ? hexByte(byte) : token;
      } else {
        current += token;
      }
    });
    output.push(current);
    return output.join("\r\n");
  }).join("\r\n");
}

function textPart(mimeType: "text/plain" | "text/html", content: string): string {
  // 7bit is only valid for ASCII with lines up to 998 octets; anything else is
  // quoted-printable so it survives servers that lack 8BITMIME.
  const sevenBit = !/[^\t\r\n\x20-\x7e]/u.test(content) && content.split("\r\n").every((line) => line.length <= 998);
  return sevenBit
    ? `Content-Type: ${mimeType}; charset=UTF-8\r\nContent-Transfer-Encoding: 7bit\r\n\r\n${content}`
    : `Content-Type: ${mimeType}; charset=UTF-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n${encodeQuotedPrintable(content)}`;
}

function multipart(subtype: string, parts: string[], extra = ""): string {
  const boundary = createBoundary(subtype);
  return `Content-Type: multipart/${subtype}; boundary="${boundary}"${extra}\r\n\r\n${parts.map((part) => `--${boundary}\r\n${part}\r\n`).join("")}--${boundary}--`;
}

function createBoundary(prefix: string): string {
  return `----mailboxer-${prefix}-${crypto.randomUUID()}`;
}

function attachmentPart(attachment: ComposeAttachment, inline: boolean): string {
  const filename = normalizeFilename(attachment.filename);
  const bytes = decodeBase64(attachment.contentBase64);
  if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
    throw new Error(`Attachment ${filename} exceeds ${MAX_ATTACHMENT_BYTES} bytes`);
  }
  if (!/^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+$/u.test(attachment.mimeType)) {
    throw new Error(`Attachment ${filename} has an invalid MIME type`);
  }
  const headers = [
    `Content-Type: ${attachment.mimeType.toLowerCase()};\r\n ${formatMimeParameter("name", filename)}`,
    "Content-Transfer-Encoding: base64",
    `Content-Disposition: ${inline ? "inline" : "attachment"};\r\n ${formatMimeParameter("filename", filename)}`,
  ];
  if (attachment.contentId) {
    if (containsAsciiControl(attachment.contentId) || /[<>\s]/u.test(attachment.contentId)) throw new Error("Attachment content ID is invalid");
    headers.push(`Content-ID: <${attachment.contentId}>`);
  }
  // Re-encode from the decoded bytes so the output is canonical base64.
  return `${headers.join("\r\n")}\r\n\r\n${wrapBase64(base64Encode(bytes))}`;
}

function composeBody(input: ComposeInput): string {
  const text = input.text === undefined ? null : normalizeCrlf(input.text);
  const html = input.html === undefined ? null : normalizeCrlf(input.html);
  if (text === null && html === null) throw new Error("At least one of text or html is required");
  const attachments = input.attachments ?? [];
  if (attachments.length > MAX_ATTACHMENT_COUNT) throw new Error("Too many attachments");

  let body: string;
  if (text !== null && html !== null) {
    body = multipart("alternative", [textPart("text/plain", text), textPart("text/html", html)]);
  } else if (text !== null) {
    body = textPart("text/plain", text);
  } else {
    body = textPart("text/html", html ?? "");
  }

  // Images referenced as cid: from the HTML body travel in multipart/related.
  const inline = html !== null ? attachments.filter((attachment) => attachment.contentId) : [];
  const regular = attachments.filter((attachment) => !inline.includes(attachment));
  if (inline.length) {
    body = multipart("related", [body, ...inline.map((attachment) => attachmentPart(attachment, true))]);
  }
  if (!regular.length) return body;
  return multipart("mixed", [body, ...regular.map((attachment) => attachmentPart(attachment, false))]);
}

function messageIdHeader(value: string, label: string): string {
  if (!/^<[^<>\s]+>$/u.test(value) || containsAsciiControl(value)) throw new Error(`${label} is invalid`);
  return value;
}

export function composeRfc822(input: ComposeInput): { raw: Uint8Array; messageId: string } {
  const from = formatMailbox(input.from);
  const to = input.to.map(formatMailbox);
  if (!to.length) throw new Error("At least one recipient is required");
  const cc = (input.cc ?? []).map(formatMailbox);
  const bcc = (input.bcc ?? []).map(formatMailbox);
  const replyTo = (input.replyTo ?? []).map(formatMailbox);
  if (input.subject.length > 998 || containsAsciiControl(input.subject)) {
    throw new Error("Subject is invalid or too long");
  }
  const domain = parseMailbox(input.from).address.split("@")[1];
  const messageId = messageIdHeader(input.messageId ?? `<${crypto.randomUUID()}@${domain}>`, "Message-ID");
  const inReplyTo = input.inReplyTo === undefined ? null : messageIdHeader(input.inReplyTo, "In-Reply-To");
  const references = (input.references ?? []).slice(-50).map((value) => messageIdHeader(value, "References"));
  const headers = [
    `Date: ${(input.date ?? new Date()).toUTCString()}`,
    `Message-ID: ${messageId}`,
    `From: ${from}`,
    addressHeader("To", to),
    ...(cc.length ? [addressHeader("Cc", cc)] : []),
    ...(replyTo.length ? [addressHeader("Reply-To", replyTo)] : []),
    ...(inReplyTo ? [`In-Reply-To: ${inReplyTo}`] : []),
    ...(references.length ? [`References: ${references.join("\r\n ")}`] : []),
    `Subject: ${encodeHeader(input.subject)}`,
    "MIME-Version: 1.0",
  ];
  const body = composeBody(input);
  const rawText = `${headers.join("\r\n")}\r\n${body}\r\n`;
  const raw = new TextEncoder().encode(rawText);
  if (raw.byteLength > MAX_COMPOSED_MESSAGE_BYTES) {
    throw new Error(`Composed message exceeds ${MAX_COMPOSED_MESSAGE_BYTES} bytes`);
  }
  // Bcc is deliberately used by SMTP as envelope recipients and is not emitted in RFC822.
  void bcc;
  return { raw, messageId };
}

export function smtpRecipients(input: ComposeInput): string[] {
  return [...input.to, ...(input.cc ?? []), ...(input.bcc ?? [])].map(validateAddress);
}

export function dotStuffForSmtp(raw: Uint8Array): Uint8Array {
  const text = new TextDecoder().decode(raw).replace(/\r\n/gu, "\n").replace(/\r/gu, "\n");
  const normalized = text
    .split("\n")
    .map((line) => (line.startsWith(".") ? `.${line}` : line))
    .join("\r\n");
  const withTerminator = normalized.endsWith("\r\n") ? normalized : `${normalized}\r\n`;
  return new TextEncoder().encode(withTerminator);
}

function contentToBase64(content: Attachment["content"]): string {
  if (typeof content === "string") return content.replace(/\s+/gu, "");
  if (content instanceof Uint8Array) return base64Encode(content);
  if (content instanceof ArrayBuffer) return base64Encode(new Uint8Array(content));
  return "";
}

function normalizedAttachmentValue(value: string | null | undefined): string | null {
  const normalized = value?.trim().toLowerCase();
  return normalized || null;
}

function normalizedAttachmentContentId(value: string | null | undefined): string | null {
  return normalizedAttachmentValue(value)?.replace(/^<|>$/gu, "") || null;
}

function attachmentPartScore(
  attachment: Pick<Attachment, "filename" | "mimeType" | "disposition"> & { contentId?: string },
  candidate: AttachmentPart,
): number {
  const filename = normalizedAttachmentValue(attachment.filename);
  const candidateFilename = normalizedAttachmentValue(candidate.filename);
  const contentId = normalizedAttachmentContentId(attachment.contentId);
  const candidateContentId = normalizedAttachmentContentId(candidate.contentId);
  const mimeType = normalizedAttachmentValue(attachment.mimeType);
  const candidateMimeType = normalizedAttachmentValue(candidate.mimeType);
  const disposition = normalizedAttachmentValue(attachment.disposition);
  const candidateDisposition = normalizedAttachmentValue(candidate.disposition);

  // A present but conflicting identity is not a usable match. This keeps an
  // extra PostalMime attachment (for example text/calendar) from consuming
  // the part descriptor for a later ticket.
  if (contentId && candidateContentId && contentId !== candidateContentId) return -1;
  if (mimeType && candidateMimeType && mimeType !== candidateMimeType) return -1;

  let score = 0;
  if (filename && candidateFilename && filename === candidateFilename) score += 100;
  if (contentId && candidateContentId && contentId === candidateContentId) score += 50;
  if (mimeType && candidateMimeType && mimeType === candidateMimeType) score += 10;
  if (disposition && candidateDisposition && disposition === candidateDisposition) score += 1;
  return score;
}

function matchAttachmentPart(
  attachment: Pick<Attachment, "filename" | "mimeType" | "disposition"> & { contentId?: string },
  parts: AttachmentPart[],
  used: Set<string>,
): AttachmentPart | undefined {
  return parts
    .filter((candidate) => !used.has(candidate.part))
    .map((candidate, index) => ({ candidate, index, score: attachmentPartScore(attachment, candidate) }))
    .filter(({ score }) => score >= 0)
    .sort((left, right) => right.score - left.score || left.index - right.index)[0]?.candidate;
}

export interface ParseOptions {
  /** Inline base64 bodies for attachments up to MAX_INLINE_ATTACHMENT_BYTES. Defaults to false. */
  includeAttachmentContent?: boolean;
}

export async function parseRfc822(
  raw: Uint8Array,
  metadata: MessageMetadata,
  attachmentParts: AttachmentPart[],
  options: ParseOptions = {},
): Promise<ParsedMessage> {
  if (raw.byteLength > MAX_MESSAGE_BYTES) throw new Error(`Message exceeds ${MAX_MESSAGE_BYTES} bytes`);
  const email: Email = await PostalMime.parse(raw, {
    attachmentEncoding: "base64",
    maxHeadersSize: 128 * 1024,
    maxNestingDepth: 20,
    maxRfc822NestingDepth: 5,
  });
  const usedAttachmentParts = new Set<string>();
  const attachments = email.attachments.slice(0, MAX_ATTACHMENT_COUNT).map((attachment) => {
    const contentBase64 = contentToBase64(attachment.content);
    const size = (() => {
      try {
        return contentBase64 ? decodeBase64(contentBase64).byteLength : 0;
      } catch {
        throw new Error("Parsed attachment did not have valid base64 content");
      }
    })();
    if (size > MAX_ATTACHMENT_BYTES) throw new Error("Parsed attachment exceeds the safety limit");
    const part = matchAttachmentPart(attachment, attachmentParts, usedAttachmentParts);
    if (part) usedAttachmentParts.add(part.part);
    const contentId = attachment.contentId?.replace(/^<|>$/gu, "") || undefined;
    const include = options.includeAttachmentContent === true && size <= MAX_INLINE_ATTACHMENT_BYTES;
    return {
      part: part?.part ?? null,
      filename: attachment.filename,
      mimeType: attachment.mimeType,
      disposition: attachment.disposition,
      ...(contentId ? { contentId } : {}),
      size,
      ...(include
        ? { contentBase64 }
        : { contentOmitted: options.includeAttachmentContent ? "too_large" as const : "not_requested" as const }),
    };
  });
  return {
    metadata,
    headers: email.headers.slice(0, 200).map((header) => ({ key: header.key, value: header.value.slice(0, 8192) })),
    text: email.text ?? null,
    html: email.html ?? null,
    attachments,
    bodySource: "full",
  };
}

function decodeCharset(bytes: Uint8Array, charset: string): string {
  try {
    return new TextDecoder(charset.trim().toLowerCase() || "utf-8").decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

/**
 * Builds a ParsedMessage for a message too large to download whole, from its
 * header block and its separately fetched text/plain and text/html parts.
 * Attachment bodies are never included; get_attachment fetches them by part.
 */
export async function parseLargeMessage(
  header: Uint8Array,
  metadata: MessageMetadata,
  bodies: Array<{ mimeType: "text/plain" | "text/html"; charset: string; encoding: string; content: Uint8Array }>,
): Promise<ParsedMessage> {
  const headerEmail: Email = await PostalMime.parse(header, { maxHeadersSize: 128 * 1024 });
  const decode = (mimeType: "text/plain" | "text/html"): string | null => {
    const body = bodies.find((candidate) => candidate.mimeType === mimeType);
    return body ? decodeCharset(decodeContentTransfer(body.content, body.encoding), body.charset) : null;
  };
  return {
    metadata,
    headers: headerEmail.headers.slice(0, 200).map((entry) => ({ key: entry.key, value: entry.value.slice(0, 8192) })),
    text: decode("text/plain"),
    html: decode("text/html"),
    attachments: metadata.attachments.map((attachment) => ({
      part: attachment.part,
      filename: attachment.filename,
      mimeType: attachment.mimeType,
      disposition: attachment.disposition,
      ...(attachment.contentId ? { contentId: attachment.contentId } : {}),
      size: estimatedDecodedSize(attachment),
      contentOmitted: "not_requested" as const,
    })),
    bodySource: "text_parts",
  };
}

/** BODYSTRUCTURE reports the encoded size; this estimates the decoded size. */
export function estimatedDecodedSize(part: Pick<AttachmentPart, "size" | "encoding">): number {
  if (part.encoding.toLowerCase() !== "base64") return part.size;
  return Math.floor(part.size * 76 / 78 * 3 / 4);
}

export function decodeContentTransfer(raw: Uint8Array, encoding: string): Uint8Array {
  const normalized = encoding.toLowerCase();
  if (normalized === "base64") return decodeBase64(new TextDecoder().decode(raw));
  if (normalized !== "quoted-printable") return raw;
  const bytes: number[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    if (raw[index] !== 0x3d) {
      bytes.push(raw[index]);
      continue;
    }
    if (raw[index + 1] === 0x0d && raw[index + 2] === 0x0a) {
      index += 2;
      continue;
    }
    if (raw[index + 1] === 0x0a) {
      index += 1;
      continue;
    }
    const first = raw[index + 1];
    const second = raw[index + 2];
    const hex = String.fromCharCode(first ?? 0, second ?? 0);
    if (!/^[0-9a-f]{2}$/iu.test(hex)) throw new Error("Invalid quoted-printable content");
    bytes.push(Number.parseInt(hex, 16));
    index += 2;
  }
  return Uint8Array.from(bytes);
}
