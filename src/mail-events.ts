import { ImapClient } from "./imap/client";
import type { MailboxStatus } from "./imap/parsers";
import { withSpan } from "./tracing";
import type { MailConfig } from "./types";

/**
 * MCP events for mail.
 *
 * Each IMAP mailbox is exposed as an MCP resource (`mailboxer://mailbox/{name}`).
 * Clients on protocol revision 2026-07-28 open a `subscriptions/listen` stream
 * with those URIs in `resourceSubscriptions`; while the stream is open, a
 * watcher holds an IMAP IDLE connection per mailbox (falling back to STATUS
 * polling) and publishes `notifications/resources/updated` for the mailbox
 * URI whenever messages arrive, are expunged, or change flags. The
 * notification carries only the URI: clients read the resource (an
 * authorized, scoped read) to see what changed.
 */

export const MAILBOX_URI_PREFIX = "mailboxer://mailbox/";
export const MAILBOX_URI_TEMPLATE = `${MAILBOX_URI_PREFIX}{mailbox}`;
export const MAX_WATCHED_MAILBOXES = 3;
const MAX_MAILBOX_NAME_LENGTH = 512;

export const IDLE_REFRESH_MS = 25 * 60 * 1000;
export const STATUS_POLL_MS = 60 * 1000;
const MIN_BACKOFF_MS = 5_000;
const MAX_BACKOFF_MS = 5 * 60 * 1000;

export function mailboxUri(mailbox: string): string {
  return `${MAILBOX_URI_PREFIX}${encodeURIComponent(mailbox)}`;
}

/** Returns the IMAP mailbox name for a mailbox resource URI, or null when the URI is not one. */
export function parseMailboxUri(uri: string): string | null {
  if (!uri.startsWith(MAILBOX_URI_PREFIX)) return null;
  const encoded = uri.slice(MAILBOX_URI_PREFIX.length);
  if (!encoded || /[?#]/u.test(encoded)) return null;
  let mailbox: string;
  try {
    mailbox = decodeURIComponent(encoded);
  } catch {
    return null;
  }
  if (!mailbox || mailbox.length > MAX_MAILBOX_NAME_LENGTH) return null;
  // Control characters are never valid in IMAP mailbox names.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/u.test(mailbox)) return null;
  return mailbox;
}

export interface MailboxSubscription {
  uri: string;
  mailbox: string;
}

export interface ListenRequest {
  id: string | number | null;
  resourceSubscriptions: string[];
}

/**
 * Reads a `subscriptions/listen` request without consuming the original body.
 * Returns null for any other request so the MCP handler serves it unchanged.
 */
export async function readListenRequest(request: Request): Promise<ListenRequest | null> {
  if (request.method !== "POST") return null;
  if (request.headers.get("mcp-method") !== "subscriptions/listen") return null;
  let body: unknown;
  try {
    body = await request.clone().json();
  } catch {
    return null;
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const message = body as { id?: unknown; method?: unknown; params?: { notifications?: { resourceSubscriptions?: unknown } } };
  if (message.method !== "subscriptions/listen") return null;
  const id = typeof message.id === "string" || typeof message.id === "number" ? message.id : null;
  const requested = message.params?.notifications?.resourceSubscriptions;
  const resourceSubscriptions = Array.isArray(requested) ? requested.filter((value): value is string => typeof value === "string") : [];
  return { id, resourceSubscriptions };
}

export class SubscriptionRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SubscriptionRequestError";
  }
}

/** Validates requested resource URIs and maps them onto IMAP mailboxes. */
export function mailboxSubscriptions(uris: string[]): MailboxSubscription[] {
  const unique = [...new Set(uris)];
  if (unique.length > MAX_WATCHED_MAILBOXES) {
    throw new SubscriptionRequestError(`At most ${MAX_WATCHED_MAILBOXES} mailbox subscriptions are allowed per listen stream`);
  }
  return unique.map((uri) => {
    const mailbox = parseMailboxUri(uri);
    if (!mailbox) throw new SubscriptionRequestError(`Unsupported resource subscription: ${uri.slice(0, 200)}`);
    return { uri, mailbox };
  });
}

export function listenErrorResponse(id: string | number | null, code: number, message: string): Response {
  return Response.json({ jsonrpc: "2.0", id, error: { code, message } }, { status: 200 });
}

function statusChanged(previous: MailboxStatus, next: MailboxStatus): boolean {
  return previous.messages !== next.messages
    || previous.unseen !== next.unseen
    || previous.uidNext !== next.uidNext
    || previous.uidValidity !== next.uidValidity;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done(): void {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}

export interface WatchOptions {
  config: MailConfig;
  subscription: MailboxSubscription;
  signal: AbortSignal;
  onChange: (uri: string) => void;
  onError?: (error: unknown) => void;
  openClient?: (config: MailConfig) => Promise<ImapClient>;
  idleRefreshMs?: number;
  pollMs?: number;
}

/**
 * Watches one mailbox until `signal` aborts. Uses IMAP IDLE when the server
 * advertises it, STATUS polling otherwise, and reconnects with exponential
 * backoff after failures.
 */
export async function watchMailbox(options: WatchOptions): Promise<void> {
  const { config, subscription, signal, onChange } = options;
  const openClient = options.openClient ?? ((value: MailConfig) => ImapClient.fromConfig(value));
  const idleRefreshMs = options.idleRefreshMs ?? IDLE_REFRESH_MS;
  const pollMs = options.pollMs ?? STATUS_POLL_MS;
  let backoff = MIN_BACKOFF_MS;
  let baseline: MailboxStatus | undefined;

  while (!signal.aborted) {
    let client: ImapClient | undefined;
    const closeOnAbort = () => client?.close();
    signal.addEventListener("abort", closeOnAbort, { once: true });
    try {
      client = await withSpan("mail.events.connect", {}, () => openClient(config));
      if (signal.aborted) break;
      const useIdle = client.supportsIdle();
      // A STATUS snapshot taken on every (re)connect lets us report changes
      // that happened while we were disconnected.
      const current = await client.status(subscription.mailbox);
      if (baseline && statusChanged(baseline, current)) onChange(subscription.uri);
      baseline = current;
      backoff = MIN_BACKOFF_MS;

      while (!signal.aborted) {
        if (useIdle) {
          const outcome = await client.idle(subscription.mailbox, { maxMs: idleRefreshMs, signal });
          if (outcome === "changed") onChange(subscription.uri);
          // IDLE leaves the mailbox selected; refresh the baseline lazily on reconnect.
        } else {
          await sleep(pollMs, signal);
          if (signal.aborted) break;
          const next = await client.status(subscription.mailbox);
          if (statusChanged(baseline, next)) onChange(subscription.uri);
          baseline = next;
        }
      }
    } catch (error) {
      if (signal.aborted) break;
      options.onError?.(error);
      await sleep(backoff, signal);
      backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
    } finally {
      signal.removeEventListener("abort", closeOnAbort);
      client?.close();
    }
  }
}

/**
 * Wraps a `subscriptions/listen` SSE response so that mailbox watchers run
 * exactly as long as the stream is open.
 */
export function attachMailboxWatchers(
  response: Response,
  requestSignal: AbortSignal,
  start: (signal: AbortSignal) => Promise<unknown>,
): Response {
  if (!response.body || !response.headers.get("content-type")?.includes("text/event-stream")) return response;
  const controller = new AbortController();
  const stop = () => controller.abort();
  if (requestSignal.aborted) stop();
  else requestSignal.addEventListener("abort", stop, { once: true });

  const reader = response.body.getReader();
  const body = new ReadableStream<Uint8Array>({
    start() {
      start(controller.signal).catch(() => undefined);
    },
    async pull(streamController) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          stop();
          streamController.close();
        } else {
          streamController.enqueue(value);
        }
      } catch (error) {
        stop();
        streamController.error(error);
      }
    },
    async cancel(reason) {
      stop();
      await reader.cancel(reason).catch(() => undefined);
    },
  });
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}
