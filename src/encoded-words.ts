// RFC 2047 / RFC 2231 encoding helpers for outgoing headers. Decoding of
// incoming headers lives in imap/parsers.ts (postal-mime decodeWords).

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
