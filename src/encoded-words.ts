// Header text decoding (RFC 2047 encoded-words and RFC 2231 parameters) and
// encoding helpers shared by the IMAP parser and the MIME composer.

const ENCODED_WORD = /=\?([^?\s]+)\?([BbQq])\?([^?\s]*)\?=/gu;

function bytesFromBinaryString(value: string): Uint8Array {
  return Uint8Array.from(value, (character) => character.charCodeAt(0) & 0xff);
}

function decodeWithCharset(bytes: Uint8Array, charset: string): string {
  const label = charset.split("*", 1)[0]?.trim().toLowerCase() || "utf-8";
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

function decodeQ(value: string): Uint8Array {
  const bytes: number[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (character === "_") {
      bytes.push(0x20);
    } else if (character === "=" && /^[0-9a-f]{2}$/iu.test(value.slice(index + 1, index + 3))) {
      bytes.push(Number.parseInt(value.slice(index + 1, index + 3), 16));
      index += 2;
    } else {
      bytes.push(character.charCodeAt(0) & 0xff);
    }
  }
  return Uint8Array.from(bytes);
}

function decodeB(value: string): Uint8Array | null {
  try {
    return bytesFromBinaryString(atob(value.replace(/=+$/u, "").padEnd(Math.ceil(value.replace(/=+$/u, "").length / 4) * 4, "=")));
  } catch {
    return null;
  }
}

/** Decodes RFC 2047 encoded-words. Whitespace between adjacent words is dropped as the RFC requires. */
export function decodeEncodedWords(value: string): string {
  if (!value.includes("=?")) return value;
  const collapsed = value.replace(/(\?=)\s+(?==\?)/gu, "$1");
  return collapsed.replace(ENCODED_WORD, (match, charset: string, encoding: string, text: string) => {
    const bytes = encoding.toUpperCase() === "B" ? decodeB(text) : decodeQ(text);
    return bytes ? decodeWithCharset(bytes, charset) : match;
  });
}

function percentDecode(value: string): Uint8Array {
  const bytes: number[] = [];
  for (let index = 0; index < value.length; index += 1) {
    if (value[index] === "%" && /^[0-9a-f]{2}$/iu.test(value.slice(index + 1, index + 3))) {
      bytes.push(Number.parseInt(value.slice(index + 1, index + 3), 16));
      index += 2;
    } else {
      for (const byte of new TextEncoder().encode(value[index])) bytes.push(byte);
    }
  }
  return Uint8Array.from(bytes);
}

/**
 * Collapses MIME parameters into plain values: joins RFC 2231 continuations
 * (`NAME*0*`, `NAME*1`), decodes extended `charset'lang'value` segments and
 * any RFC 2047 encoded-words that non-conforming senders put in quoted values.
 * Keys are returned upper-cased.
 */
export function decodeMimeParameters(entries: Array<[string, string]>): Map<string, string> {
  const plain = new Map<string, string>();
  const segmented = new Map<string, Array<{ index: number; extended: boolean; value: string }>>();
  for (const [rawKey, value] of entries) {
    const key = rawKey.toUpperCase();
    const match = key.match(/^([^*]+)\*(?:(\d+)\*?|)$/u);
    if (!match) {
      plain.set(key, value);
      continue;
    }
    const name = match[1];
    const index = match[2] === undefined ? 0 : Number(match[2]);
    const extended = match[2] === undefined || key.endsWith("*");
    const segments = segmented.get(name) ?? [];
    segments.push({ index, extended, value });
    segmented.set(name, segments);
  }
  const result = new Map<string, string>();
  for (const [key, value] of plain) result.set(key, decodeEncodedWords(value));
  for (const [name, segments] of segmented) {
    segments.sort((left, right) => left.index - right.index);
    let charset = "utf-8";
    const bytes: number[] = [];
    segments.forEach((segment, position) => {
      let value = segment.value;
      if (segment.extended && position === 0) {
        const parts = value.match(/^([^']*)'[^']*'([\s\S]*)$/u);
        if (parts) {
          charset = parts[1] || charset;
          value = parts[2];
        }
      }
      const decoded = segment.extended ? percentDecode(value) : new TextEncoder().encode(value);
      for (const byte of decoded) bytes.push(byte);
    });
    // An extended parameter wins over a plain fallback with the same name.
    result.set(name, decodeWithCharset(Uint8Array.from(bytes), charset));
  }
  return result;
}

function utf8Base64(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/**
 * Encodes non-ASCII header text as one or more RFC 2047 B-words, each at most
 * 75 characters, never splitting a UTF-8 sequence. Words are joined with a
 * folding whitespace so long values stay within the 998-octet line limit.
 */
export function encodeHeaderWords(value: string): string {
  const words: string[] = [];
  let chunk = "";
  for (const character of value) {
    const candidate = chunk + character;
    // 45 UTF-8 bytes encode to 60 base64 characters: 12 + 60 = 72 per word.
    if (new TextEncoder().encode(candidate).byteLength > 45 && chunk) {
      words.push(`=?UTF-8?B?${utf8Base64(chunk)}?=`);
      chunk = character;
    } else {
      chunk = candidate;
    }
  }
  if (chunk) words.push(`=?UTF-8?B?${utf8Base64(chunk)}?=`);
  return words.join("\r\n ");
}

function isPlainAscii(value: string): boolean {
  return /^[\x20-\x7e]*$/u.test(value);
}

/**
 * Formats a filename-like MIME parameter. ASCII values use a quoted string;
 * others use RFC 2231 extended syntax (split into continuations) plus an
 * RFC 2047 fallback that older clients such as Outlook still rely on.
 */
export function formatMimeParameter(name: string, value: string): string {
  if (isPlainAscii(value)) {
    return `${name}="${value.replace(/["\\]/gu, "\\$&")}"`;
  }
  const encoded = Array.from(new TextEncoder().encode(value), (byte) => {
    const character = String.fromCharCode(byte);
    return /[A-Za-z0-9!#$&+.^_`|~-]/u.test(character) ? character : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }).join("");
  const segments: string[] = [];
  let rest = `UTF-8''${encoded}`;
  while (rest.length) {
    let size = Math.min(60, rest.length);
    // Do not split a %XX escape across continuation segments.
    const tail = rest.slice(Math.max(0, size - 2), size);
    if (size < rest.length && tail.includes("%")) size -= 2 - tail.indexOf("%");
    segments.push(rest.slice(0, size));
    rest = rest.slice(size);
  }
  const extended = segments.length === 1
    ? `${name}*=${segments[0]}`
    : segments.map((segment, index) => `${name}*${index}*=${segment}`).join(";\r\n ");
  return `${name}="${encodeHeaderWords(value)}";\r\n ${extended}`;
}
