import { publicHttpsUrl } from "./discovery/http";
import { MessageTooLargeError } from "./imap/client";
import { encodeBase64, type ComposeAttachment } from "./mime";
import { withSpan } from "./tracing";
import { MAX_ATTACHMENT_BYTES } from "./types";

const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 30_000;

export class RemoteAttachmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RemoteAttachmentError";
  }
}

export interface RemoteAttachmentInput {
  url: string;
  filename?: string;
  mimeType?: string;
}

function safeUrl(value: string | URL): URL {
  try {
    return publicHttpsUrl(value);
  } catch {
    throw new RemoteAttachmentError("Attachment URL must be a public https:// URL");
  }
}

function filenameFrom(response: Response, url: URL): string {
  const disposition = response.headers.get("Content-Disposition") ?? "";
  const extended = disposition.match(/filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/u);
  if (extended) {
    try {
      return decodeURIComponent(extended[1].trim());
    } catch {
      // Fall through to the plain parameter.
    }
  }
  const plain = disposition.match(/filename\s*=\s*"?([^";]+)"?/u);
  if (plain) return plain[1].trim();
  const last = url.pathname.split("/").filter(Boolean).at(-1);
  if (last) {
    try {
      return decodeURIComponent(last);
    } catch {
      return last;
    }
  }
  return "attachment";
}

function mimeTypeFrom(response: Response): string {
  const value = (response.headers.get("Content-Type") ?? "").split(";", 1)[0].trim().toLowerCase();
  return /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/u.test(value) ? value : "application/octet-stream";
}

async function boundedBody(response: Response): Promise<Uint8Array> {
  const declared = Number(response.headers.get("Content-Length") ?? "");
  if (Number.isFinite(declared) && declared > MAX_ATTACHMENT_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    throw new MessageTooLargeError(`Attachment exceeds ${MAX_ATTACHMENT_BYTES} bytes`);
  }
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_ATTACHMENT_BYTES) {
        await reader.cancel();
        throw new MessageTooLargeError(`Attachment exceeds ${MAX_ATTACHMENT_BYTES} bytes`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

/**
 * Downloads a file for send_email from a public https:// URL. Only public
 * hostnames on port 443 are accepted (the Worker also runs with
 * global_fetch_strictly_public), redirects are re-validated hop by hop, and
 * the body is streamed with the same size cap as any other attachment.
 */
export async function fetchRemoteAttachment(
  input: RemoteAttachmentInput,
  fetcher: typeof fetch = globalThis.fetch,
): Promise<ComposeAttachment> {
  return withSpan("mail.attachment.fetch_url", {}, async (span) => {
    let url = safeUrl(input.url);
    for (let redirects = 0; ; redirects += 1) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
      try {
        const response = await fetcher(url, {
          method: "GET",
          redirect: "manual",
          headers: { Accept: "*/*", "User-Agent": "mailboxer/0.1" },
          signal: controller.signal,
        });
        span.setAttribute("http.response.status_code", response.status);
        if (response.status >= 300 && response.status < 400) {
          await response.body?.cancel().catch(() => undefined);
          const location = response.headers.get("Location");
          if (!location || redirects >= MAX_REDIRECTS) throw new RemoteAttachmentError("Attachment URL redirected too many times");
          url = safeUrl(new URL(location, url));
          continue;
        }
        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined);
          throw new RemoteAttachmentError(`Attachment URL returned HTTP ${response.status}`);
        }
        const bytes = await boundedBody(response);
        span.setAttribute("mail.attachment.bytes", bytes.byteLength);
        return {
          filename: input.filename ?? filenameFrom(response, url),
          mimeType: input.mimeType ?? mimeTypeFrom(response),
          contentBase64: encodeBase64(bytes),
        };
      } catch (error) {
        if (error instanceof RemoteAttachmentError || error instanceof MessageTooLargeError) throw error;
        throw new RemoteAttachmentError(controller.signal.aborted ? "Attachment URL timed out" : "Attachment URL could not be fetched");
      } finally {
        clearTimeout(timeout);
      }
    }
  });
}
