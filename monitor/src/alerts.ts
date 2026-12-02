import type { CheckResult, CheckStatus } from "./checks";

export interface MonitorState {
  /** Whether an outage alert is currently open. */
  alerting: boolean;
  consecutiveFailures: number;
  lastAlertAt?: number;
  lastRun?: {
    at: number;
    status: CheckStatus;
    results: CheckResult[];
  };
}

export const INITIAL_STATE: MonitorState = { alerting: false, consecutiveFailures: 0 };

export type Notification = "down" | "recovered" | "reminder";

export interface AlertPolicy {
  /** Consecutive failing runs before an outage alert opens, to absorb one-off blips. */
  failureThreshold: number;
  /** While an outage stays open, repeat the alert this often. 0 disables reminders. */
  reminderMs: number;
}

export function advanceState(
  previous: MonitorState,
  status: CheckStatus,
  results: CheckResult[],
  now: number,
  policy: AlertPolicy,
): { state: MonitorState; notify?: Notification } {
  const consecutiveFailures = status === "fail" ? previous.consecutiveFailures + 1 : 0;
  const base: MonitorState = {
    ...previous,
    consecutiveFailures,
    lastRun: { at: now, status, results },
  };
  if (status === "fail") {
    if (!previous.alerting && consecutiveFailures >= policy.failureThreshold) {
      return { state: { ...base, alerting: true, lastAlertAt: now }, notify: "down" };
    }
    if (previous.alerting && policy.reminderMs > 0 && now - (previous.lastAlertAt ?? 0) >= policy.reminderMs) {
      return { state: { ...base, lastAlertAt: now }, notify: "reminder" };
    }
    return { state: base };
  }
  if (previous.alerting) {
    return { state: { ...base, alerting: false, lastAlertAt: now }, notify: "recovered" };
  }
  return { state: base };
}

const ICON: Record<CheckStatus, string> = { pass: "✅", warn: "⚠️", fail: "❌" };

export function formatAlert(kind: Notification, target: string, results: readonly CheckResult[]): string {
  const host = new URL(target).host;
  const heading = kind === "recovered"
    ? `✅ mailboxer is healthy again on ${host}`
    : kind === "reminder"
      ? `⏰ mailboxer is still failing on ${host}`
      : `🚨 mailboxer is failing on ${host}`;
  const lines = results
    .filter((result) => kind === "recovered" || result.status !== "pass")
    .map((result) => `${ICON[result.status]} ${result.name}: ${result.detail ?? "ok"} (${result.latencyMs}ms)`);
  return [heading, ...lines].join("\n");
}

/**
 * Posts to a Slack, Discord, Google Chat, or generic webhook. The payload carries the
 * same message under `text` (Slack, Google Chat, Mattermost) and `content` (Discord),
 * plus structured fields for custom receivers.
 */
export async function sendWebhook(
  fetcher: typeof fetch,
  url: string,
  kind: Notification,
  message: string,
  results: readonly CheckResult[],
): Promise<boolean> {
  try {
    const response = await fetcher(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: message, content: message, event: kind, results }),
      signal: AbortSignal.timeout(10_000),
    });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}
