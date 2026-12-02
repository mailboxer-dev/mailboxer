import {
  asList,
  asString,
  decodeModifiedUtf7,
  parseImapValues,
  type ImapValue,
} from "./codec";
import { decodeEncodedWords, decodeMimeParameters } from "../encoded-words";
import type { AddressInfo, AttachmentPart, Mailbox, MessageMetadata } from "../types";

/** A text/plain or text/html body leaf found in BODYSTRUCTURE. */
export interface TextBodyPart {
  part: string;
  mimeType: "text/plain" | "text/html";
  charset: string;
  encoding: string;
  size: number;
}

function stringValue(value: ImapValue | undefined): string | null {
  return asString(value);
}

function headerText(value: ImapValue | undefined): string | null {
  const text = asString(value);
  return text === null ? null : decodeEncodedWords(text);
}

function parseAddressList(value: ImapValue | undefined): AddressInfo[] {
  return asList(value).flatMap((entry) => {
    const address = asList(entry);
    const name = headerText(address[0]) ?? "";
    const mailbox = stringValue(address[2]);
    const host = stringValue(address[3]);
    if (!mailbox) return [];
    return [{
      name,
      address: host ? `${mailbox}@${host}` : mailbox,
    }];
  });
}

function parameterMap(value: ImapValue | undefined): Map<string, string> {
  const parameters = asList(value);
  const entries: Array<[string, string]> = [];
  for (let index = 0; index + 1 < parameters.length; index += 2) {
    const key = stringValue(parameters[index]);
    const parameter = stringValue(parameters[index + 1]);
    if (key && parameter !== null) entries.push([key, parameter]);
  }
  return decodeMimeParameters(entries);
}

function dispositionInfo(node: ImapValue[]): { type: string | null; parameters: Map<string, string> } {
  for (const candidate of node) {
    const list = asList(candidate);
    const type = stringValue(list[0]);
    if (type && (type.toUpperCase() === "ATTACHMENT" || type.toUpperCase() === "INLINE")) {
      return { type: type.toLowerCase(), parameters: parameterMap(list[1]) };
    }
  }
  return { type: null, parameters: new Map() };
}

function collectAttachmentParts(
  node: ImapValue,
  part: string,
  output: AttachmentPart[],
  textParts: TextBodyPart[] = [],
): void {
  const list = asList(node);
  if (!list.length) return;

  if (Array.isArray(list[0])) {
    let child = 0;
    while (child < list.length && Array.isArray(list[child])) {
      collectAttachmentParts(list[child], part ? `${part}.${child + 1}` : `${child + 1}`, output, textParts);
      child += 1;
    }
    return;
  }

  const type = stringValue(list[0])?.toLowerCase() ?? "application";
  const subtype = stringValue(list[1])?.toLowerCase() ?? "octet-stream";
  const parameters = parameterMap(list[2]);
  const disposition = dispositionInfo(list);
  const filename =
    disposition.parameters.get("FILENAME") ??
    parameters.get("NAME") ??
    null;
  const mimeType = `${type}/${subtype}`;
  const sizeText = stringValue(list[6]);
  const size = sizeText && /^\d+$/u.test(sizeText) ? Number(sizeText) : 0;
  const encoding = stringValue(list[5])?.toLowerCase() ?? "binary";
  // A text part without a filename is a message body unless it is explicitly
  // marked as an attachment. Inline text bodies (Content-Disposition: inline,
  // as sent by Apple Mail) are bodies, not attachments.
  const isTextBody = type === "text" && !filename && disposition.type !== "attachment";
  if (isTextBody) {
    if (subtype === "plain" || subtype === "html") {
      textParts.push({
        part: part || "1",
        mimeType: `text/${subtype}`,
        charset: parameters.get("CHARSET") ?? "utf-8",
        encoding,
        size,
      });
    }
    return;
  }
  const contentId = stringValue(list[3])?.replace(/^<|>$/gu, "");
  output.push({
    part: part || "1",
    filename,
    mimeType,
    disposition: disposition.type,
    encoding,
    size,
    ...(contentId ? { contentId } : {}),
  });
}

export function parseAttachmentParts(value: ImapValue | undefined): AttachmentPart[] {
  return parseBodyStructure(value).attachments;
}

export function parseBodyStructure(value: ImapValue | undefined): { attachments: AttachmentPart[]; textParts: TextBodyPart[] } {
  const attachments: AttachmentPart[] = [];
  const textParts: TextBodyPart[] = [];
  if (value) collectAttachmentParts(value, "", attachments, textParts);
  return { attachments, textParts };
}

function quoteLiteral(bytes: Uint8Array): string {
  const text = new TextDecoder().decode(bytes);
  return `"${text.replace(/[\\"]/gu, "\\$&")}"`;
}

/**
 * Re-inlines IMAP literals ({n} followed by n raw bytes) into the response
 * text as quoted strings, so a subject, display name, or filename that the
 * server sent as a literal is parsed in place instead of shifting fields.
 */
export function inlineLiterals(lines: string[], literals: Uint8Array[]): string[] {
  let literalIndex = 0;
  const output: string[] = [];
  let pending = "";
  for (const line of lines) {
    const marker = line.match(/\{(\d+)\+?\}$/u);
    if (marker && literalIndex < literals.length) {
      pending += line.slice(0, -marker[0].length) + quoteLiteral(literals[literalIndex]);
      literalIndex += 1;
      continue;
    }
    output.push(pending + line);
    pending = "";
  }
  if (pending) output.push(pending);
  return output;
}

export function parseListLine(line: string): Mailbox | null {
  const marker = line.match(/^\*\s+(?:LIST|LSUB)\s+([\s\S]+)$/iu);
  if (!marker) return null;
  const values = parseImapValues(marker[1]);
  const attributes = asList(values[0]).flatMap((value) => {
    const attribute = asString(value);
    return attribute ? [attribute] : [];
  });
  const delimiter = asString(values[1]);
  const encodedName = asString(values[2]);
  if (!encodedName) return null;
  const name = decodeModifiedUtf7(encodedName);
  const specialUse = attributes.find((attribute) => /^\\(?:sent|trash|junk|drafts|archive|all)$/iu.test(attribute));
  return {
    name,
    delimiter,
    attributes,
    ...(specialUse ? { specialUse } : {}),
  };
}

function valueMap(value: ImapValue | undefined): Map<string, ImapValue> {
  const list = asList(value);
  const map = new Map<string, ImapValue>();
  for (let index = 0; index + 1 < list.length; index += 2) {
    const key = asString(list[index]);
    if (key) map.set(key.toUpperCase(), list[index + 1]);
  }
  return map;
}

export function parseFetchMetadata(lines: string[], literals: Uint8Array[] = []): MessageMetadata | null {
  return parseFetchStructure(lines, literals)?.metadata ?? null;
}

export function parseFetchStructure(
  rawLines: string[],
  literals: Uint8Array[] = [],
): { metadata: MessageMetadata; textParts: TextBodyPart[] } | null {
  const lines = inlineLiterals(rawLines, literals);
  const fetchStart = lines.findIndex((line) => /^\*\s+\d+\s+FETCH\s+/iu.test(line));
  if (fetchStart < 0) return null;
  const fetchLine = lines[fetchStart];
  const fetchIndex = fetchLine.toUpperCase().indexOf("FETCH");
  const responseText = lines
    .slice(fetchStart)
    .filter((line) => !/^[A-Z]\d+\s+(?:OK|NO|BAD)\b/iu.test(line))
    .join(" ");
  const values = parseImapValues(responseText.slice(fetchIndex + "FETCH".length).trim());
  const fields = valueMap(values[0]);
  const uidText = stringValue(fields.get("UID"));
  if (!uidText || !/^\d+$/u.test(uidText)) return null;
  const flags = asList(fields.get("FLAGS")).flatMap((flag) => {
    const value = asString(flag);
    return value ? [value] : [];
  });
  const sizeText = stringValue(fields.get("RFC822.SIZE"));
  const size = sizeText && /^\d+$/u.test(sizeText) ? Number(sizeText) : 0;
  const envelope = asList(fields.get("ENVELOPE"));
  const structure = parseBodyStructure(fields.get("BODYSTRUCTURE"));
  const metadata: MessageMetadata = {
    uid: Number(uidText),
    flags,
    size,
    internalDate: stringValue(fields.get("INTERNALDATE")),
    subject: headerText(envelope[1]),
    from: parseAddressList(envelope[2]),
    sender: parseAddressList(envelope[3]),
    replyTo: parseAddressList(envelope[4]),
    to: parseAddressList(envelope[5]),
    cc: parseAddressList(envelope[6]),
    bcc: parseAddressList(envelope[7]),
    inReplyTo: stringValue(envelope[8]),
    messageId: stringValue(envelope[9]),
    attachments: structure.attachments,
  };
  return { metadata, textParts: structure.textParts };
}

export function parseSearchResponse(lines: string[]): number[] {
  return lines
    .filter((candidate) => /^\*\s+SEARCH(?:\s|$)/iu.test(candidate))
    .flatMap((line) => line.replace(/^\*\s+SEARCH\s*/iu, "").trim().split(/\s+/u))
    .flatMap((value) => (/^\d+$/u.test(value) ? [Number(value)] : []));
}
