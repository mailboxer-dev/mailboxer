import { AccountError } from "./accounts";
import { MailCredentialError } from "./credentials";
import { DavPayloadTooLargeError, DavProtocolError } from "./dav/client";
import { DavCursorError } from "./dav/cursor";
import { IcalendarParseError } from "./dav/ical";
import { VcardParseError } from "./dav/vcard";
import { ImapProtocolError, MessageTooLargeError } from "./imap/client";
import { SmtpProtocolError } from "./smtp/client";
import { RemoteAttachmentError } from "./remote-attachment";
import { AsyncLocalStorage } from "node:async_hooks";
import { errorTypeOf, logEvent, recordMetric } from "./telemetry";
import { withSpan, type TraceAttributes } from "./tracing";
import type { AuthProps, ResourceScope } from "./types";
import { z } from "zod";

export function textResult(value: unknown, isError = false): { content: [{ type: "text"; text: string }]; isError?: boolean } {
  return {
    content: [{ type: "text", text: JSON.stringify(value) }],
    ...(isError ? { isError: true } : {}),
  };
}

interface ToolInvocationState {
  errorType?: string;
}

const toolInvocation = new AsyncLocalStorage<ToolInvocationState>();

/** Remembers the class of the failure a tool is about to report, for telemetry only. */
export function noteToolError(error: unknown): void {
  const state = toolInvocation.getStore();
  if (state && state.errorType === undefined) state.errorType = errorTypeOf(error);
}

export function publicError(error: unknown): string {
  noteToolError(error);
  if (error instanceof MessageTooLargeError || error instanceof DavPayloadTooLargeError) return error.message;
  if (error instanceof ImapProtocolError || error instanceof SmtpProtocolError || error instanceof DavProtocolError) return error.message;
  if (error instanceof IcalendarParseError || error instanceof VcardParseError || error instanceof DavCursorError) return error.message;
  if (error instanceof MailCredentialError) return error.message;
  if (error instanceof RemoteAttachmentError) return error.message;
  if (error instanceof AccountError) return error.message;
  if (error instanceof Error && error.message.startsWith("Missing Worker")) return "Account credentials are not configured";
  if (error instanceof Error && error.message.startsWith("Missing required scope:")) return error.message;
  if (error instanceof z.ZodError) return "Input failed validation";
  return "Email account operation failed";
}

export function requireScope(props: AuthProps, scope: ResourceScope): void {
  if (!props?.userId || !props.scopes.includes(scope)) {
    throw new Error(`Missing required scope: ${scope}`);
  }
}

export interface ToolCorrelation {
  accountId?: string;
  mailbox?: string;
  uid?: number;
  part?: string;
  calendarHref?: string;
}

async function correlationKey(field: string, value: string | undefined): Promise<string | undefined> {
  if (!value) return undefined;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${field}\u0000${value}`));
  return Array.from(new Uint8Array(digest).slice(0, 12), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function correlationAttributes(values: ToolCorrelation): Promise<TraceAttributes> {
  const [accountKey, mailboxKey, calendarHrefKey] = await Promise.all([
    correlationKey("account", values.accountId),
    correlationKey("mailbox", values.mailbox),
    correlationKey("calendar-href", values.calendarHref),
  ]);
  return {
    "mcp.tool.invocation_id": crypto.randomUUID(),
    "mcp.tool.account_key": accountKey,
    "mcp.tool.mailbox_key": mailboxKey,
    "mcp.tool.uid": values.uid,
    "mcp.tool.part": values.part,
    "mcp.tool.calendar_href_key": calendarHrefKey,
  };
}

function isErrorResult(value: unknown): boolean {
  return Boolean(value && typeof value === "object" && (value as { isError?: unknown }).isError === true);
}

export async function withToolSpan<T>(
  name: string,
  operation: () => Promise<T>,
  correlation: ToolCorrelation = {},
): Promise<T> {
  const attributes = await correlationAttributes(correlation);
  return withSpan(`mcp.tool.${name}`, {
    "mcp.tool.name": name,
    ...attributes,
  }, async (span) => {
    const state: ToolInvocationState = {};
    const started = Date.now();
    let outcome: "ok" | "error" = "error";
    try {
      const result = await toolInvocation.run(state, operation);
      outcome = isErrorResult(result) ? "error" : "ok";
      return result;
    } catch (error) {
      if (state.errorType === undefined) state.errorType = errorTypeOf(error);
      throw error;
    } finally {
      const durationMs = Date.now() - started;
      const errorType = outcome === "error" ? state.errorType ?? "ToolError" : undefined;
      span.setAttribute("mcp.tool.outcome", outcome);
      span.setAttribute("mcp.tool.duration_ms", durationMs);
      if (errorType) span.setAttribute("error.type", errorType);
      recordMetric({ kind: "tool", name, outcome, durationMs, errorType });
      logEvent(outcome === "ok" ? "info" : "warn", "mcp_tool_completed", {
        tool: name,
        outcome,
        duration_ms: durationMs,
        ...(errorType ? { error_type: errorType } : {}),
        invocation_id: attributes["mcp.tool.invocation_id"],
        account_key: attributes["mcp.tool.account_key"],
      });
    }
  });
}
