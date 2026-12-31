import {
  AuthorizationError,
  CimdFetchError,
  type AuthRequest,
} from "@cloudflare/workers-oauth-provider";
import { z } from "zod";
import {
  AccountError,
  commitAccountDraft,
  findAccountDraft,
  newAccountDraft,
  verifyAccountSubmission,
  verifyMailboxOwner,
  type AccountDraft,
  type AccountSubmission,
} from "./accounts";
import {
  detectAccountPreset,
  renderUiPage,
  renderAuthPage,
  type AccountFormModel,
  type AccountFormStep,
  type DeleteAccountPageModel,
  type InstanceOperator,
  type LandingPageModel,
} from "./auth-ui";
import { getCredentialsEncryptionSecret } from "./config";
import { connectionNameFromResource } from "./connections";
import { documentPageModel, isDocumentSlug, renderDocumentHtml, renderGuideHtml, renderLandingHtml } from "../ui/server";
import { guidePageModel } from "./guides";
import { DOCUMENT_SLUGS, robotsText, sitemapXml } from "./site";
import { deleteAccountData, findAccountsByAddress, touchAccountActivity } from "./retention";
import { MailCredentialError } from "./credentials";
import { logFailure } from "./diagnostics";
import { AccountDiscoveryError, discoverAccountSettings, UnsupportedProviderError } from "./discovery";
import { passwordGuideForAddress } from "./discovery/known-providers";
import { LEGACY_AGENT_SETUP_PATH, LLMS_TXT_PATH, llmsTxt } from "./llms";
import { logEvent } from "./telemetry";
import {
  allowSignInAttempt,
  clearAccountFailures,
  isAccountLocked,
  recordAccountFailure,
} from "./rate-limit";
import type { DiscoveredAccountSettings } from "./discovery/types";
import {
  RESOURCE_SCOPES,
  SERVER_NAME,
  SERVER_VERSION,
  type OAuthEnv,
  type StoredMailAccount,
} from "./types";

const AUTH_STATE_TTL_SECONDS = 600;
const MAX_AUTH_ATTEMPTS = 5;
const MAX_FORM_BYTES = 16 * 1024;
const STATE_KEY_PREFIX = "mail-oauth:state:";
const STATE_COOKIE_NAME = "mcp_oauth_state";
const AUTH_SCOPES = [...RESOURCE_SCOPES, "offline_access"] as const;
const STATE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/u;
const THROTTLED_ACTIONS = new Set(["discover", "verify"]);
const ACCOUNT_LOCKED_MESSAGE = "Too many failed attempts for this account. Wait 15 minutes, then try again.";
interface StoredAuthState {
  request: AuthRequest;
  clientName: string;
  attempts: number;
  grantedScopes?: string[];
  /** Connection name from an `/mcp/<name>` resource, shown on the page. */
  connection?: string;
}

export interface CredentialAuthDependencies {
  verifyAccountSubmission?: typeof verifyAccountSubmission;
  discoverAccountSettings?: typeof discoverAccountSettings;
  verifyMailboxOwner?: typeof verifyMailboxOwner;
}

const authRequestSchema = z.object({
  responseType: z.string(),
  clientId: z.string(),
  redirectUri: z.string(),
  scope: z.array(z.string()),
  state: z.string(),
  codeChallenge: z.string().optional(),
  codeChallengeMethod: z.string().optional(),
  resource: z.union([z.string(), z.array(z.string())]).optional(),
  issuer: z.string().optional(),
}).passthrough();

const storedStateSchema = z.object({
  request: authRequestSchema,
  clientName: z.string().max(256),
  attempts: z.number().int().min(0).max(MAX_AUTH_ATTEMPTS),
  grantedScopes: z.array(z.string()).max(AUTH_SCOPES.length).optional(),
  connection: z.string().max(32).optional(),
});

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/gu, "");
}

function base64UrlDecode(value: string): Uint8Array {
  const padded = value.replace(/-/gu, "+").replace(/_/gu, "/") + "=".repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function asArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function randomToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

async function signState(value: string, secret: string): Promise<string> {
  const encodedSecret = new TextEncoder().encode(secret);
  const key = await crypto.subtle.importKey(
    "raw",
    asArrayBuffer(encodedSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return base64UrlEncode(new Uint8Array(signature));
}

async function verifyState(value: string, signature: string, secret: string): Promise<boolean> {
  try {
    const encodedSecret = new TextEncoder().encode(secret);
    const key = await crypto.subtle.importKey(
      "raw",
      asArrayBuffer(encodedSecret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
    return await crypto.subtle.verify(
      "HMAC",
      key,
      asArrayBuffer(base64UrlDecode(signature)),
      new TextEncoder().encode(value),
    );
  } catch {
    return false;
  }
}

function cookieValue(request: Request, name: string): string | null {
  const cookie = request.headers.get("Cookie") ?? "";
  for (const item of cookie.split(";")) {
    const [key, ...rest] = item.trim().split("=");
    if (key === name) return rest.join("=") || null;
  }
  return null;
}

function sameOriginFormSubmission(request: Request): boolean {
  const origin = request.headers.get("Origin");
  const requestOrigin = new URL(request.url).origin;
  if (origin) return origin === requestOrigin;
  const referer = request.headers.get("Referer");
  if (!referer) return false;
  try {
    return new URL(referer).origin === requestOrigin;
  } catch {
    return false;
  }
}

function secureCookieAttribute(request: Request): string {
  return new URL(request.url).protocol === "https:" ? "; Secure" : "";
}

function stateCookieName(state: string): string {
  return `${STATE_COOKIE_NAME}_${state}`;
}

function sameSiteCookieAttribute(request: Request): string {
  return new URL(request.url).protocol === "https:" ? "; SameSite=None" : "; SameSite=Lax";
}

function stateCookie(request: Request, state: string, signature: string): string {
  return `${stateCookieName(state)}=${state}.${signature}; Max-Age=${AUTH_STATE_TTL_SECONDS}; Path=/authorize; HttpOnly${sameSiteCookieAttribute(request)}${secureCookieAttribute(request)}`;
}

function clearStateCookie(request: Request, state: string): string {
  return `${stateCookieName(state)}=; Max-Age=0; Path=/authorize; HttpOnly${sameSiteCookieAttribute(request)}${secureCookieAttribute(request)}`;
}

function redirectWithCookie(url: string, cookie: string): Response {
  const redirect = Response.redirect(url, 302);
  const headers = new Headers(redirect.headers);
  headers.set("Cache-Control", "no-store");
  headers.set("Set-Cookie", cookie);
  return new Response(null, { status: redirect.status, headers });
}

function formActionSource(redirectUri: string): string {
  const redirect = new URL(redirectUri);
  // CSP cannot represent an opaque custom-scheme origin; the scheme is the
  // narrowest source expression available for those registered callbacks.
  return redirect.origin === "null" ? redirect.protocol : redirect.origin;
}

function errorRedirect(request: AuthRequest, code: string, description: string): Response {
  const redirect = new URL(request.redirectUri);
  redirect.searchParams.set("error", code);
  redirect.searchParams.set("error_description", description);
  if (request.state) redirect.searchParams.set("state", request.state);
  if (request.issuer) redirect.searchParams.set("iss", request.issuer);
  return new Response(null, {
    status: 302,
    headers: { Location: redirect.toString(), "Cache-Control": "no-store" },
  });
}

function jsonError(message: string, status: number): Response {
  return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

const RESTART_HINT = "Go back to the app you started from and choose Connect again.";

/**
 * Browsers that land on a dead end in the sign-in flow get a readable page;
 * API clients and tests keep the JSON error body.
 */
function flowError(
  request: Request,
  message: string,
  status: number,
  notice: { title: string; text: string; next?: string },
): Response {
  if (!(request.headers.get("Accept") ?? "").includes("text/html")) return jsonError(message, status);
  const headers = publicHeaders(request, "text/html; charset=utf-8");
  if (!isLocalDevelopmentRequest(request)) {
    headers.set(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'",
    );
  }
  const body = renderUiPage({ version: 1, kind: "notice", title: notice.title, text: notice.text, next: notice.next ?? RESTART_HINT });
  return new Response(body, { status, headers });
}

const EXPIRED_NOTICE = {
  title: "This sign-in link has expired",
  text: "Sign-in links stay open for a limited time and work once. Nothing was saved.",
};

function isLocalDevelopmentRequest(request: Request): boolean {
  const url = new URL(request.url);
  return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

function buildHtmlResponse(request: Request, body: string, formAction: string, status = 200, cookie?: string): Response {
  const headers = new Headers({
    "Cache-Control": "no-store",
    "Content-Type": "text/html; charset=utf-8",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  });
  if (!isLocalDevelopmentRequest(request)) {
    headers.set(
      "Content-Security-Policy",
      `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; form-action 'self' ${formAction}; base-uri 'none'; frame-ancestors 'none'`,
    );
  }
  if (cookie) headers.set("Set-Cookie", cookie);
  return new Response(body, { status, headers });
}

function landingPageModel(request: Request): LandingPageModel {
  const origin = new URL(request.url).origin;
  return {
    version: 1,
    kind: "landing",
    origin,
    mcpUrl: new URL("/mcp", origin).toString(),
    agentSetupUrl: new URL(LLMS_TXT_PATH, origin).toString(),
  };
}

function publicHeaders(request: Request, contentType: string): Headers {
  const headers = new Headers({
    "Cache-Control": "no-store",
    "Content-Type": contentType,
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  });
  if (!isLocalDevelopmentRequest(request)) {
    headers.set("Content-Security-Policy", "default-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  }
  return headers;
}

function landingHtmlResponse(request: Request, body: string): Response {
  const headers = publicHeaders(request, "text/html; charset=utf-8");
  if (!isLocalDevelopmentRequest(request)) {
    headers.set(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'",
    );
  }
  return new Response(request.method === "HEAD" ? null : body, { status: 200, headers });
}

function publicTextResponse(request: Request, body: string, contentType: string): Response {
  return new Response(request.method === "HEAD" ? null : body, {
    status: 200,
    headers: publicHeaders(request, contentType),
  });
}

function publicJsonResponse(request: Request, value: unknown): Response {
  return publicTextResponse(request, JSON.stringify(value), "application/json");
}

function methodNotAllowed(allow: string): Response {
  return new Response("Method not allowed", {
    status: 405,
    headers: {
      Allow: allow,
      "Cache-Control": "no-store",
      "Content-Type": "text/plain; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function asStoredState(value: unknown): StoredAuthState | null {
  const parsed = storedStateSchema.safeParse(value);
  return parsed.success ? parsed.data as StoredAuthState : null;
}

function requestedScopes(request: AuthRequest): Array<(typeof AUTH_SCOPES)[number]> {
  return AUTH_SCOPES.filter((scope) => request.scope.includes(scope));
}

function resourceScopes(scopes: readonly string[]): string[] {
  return scopes.filter((scope) => (RESOURCE_SCOPES as readonly string[]).includes(scope));
}

interface AccountFormValues {
  preset: "icloud" | "custom";
  address: string;
  enableMail: boolean;
  enableCalendar: boolean;
  enableContacts: boolean;
  imapHost: string;
  imapPort: string;
  imapTlsMode: "implicit" | "starttls";
  imapUser: string;
  smtpHost: string;
  smtpPort: string;
  smtpTlsMode: "implicit" | "starttls";
  smtpUser: string;
  sameSmtpCredentials: boolean;
  caldavUrl: string;
  carddavUrl: string;
  davUser: string;
}

function firstValue(form: URLSearchParams | undefined, names: readonly string[]): string {
  if (!form) return "";
  for (const name of names) {
    const value = form.get(name);
    if (value !== null) return value;
  }
  return "";
}

function accountFormValues(
  form?: URLSearchParams,
  existing?: StoredMailAccount,
  defaults = { mail: true, calendar: false, contacts: false },
): AccountFormValues {
  const config = existing?.config;
  const serviceOptionsPresent = form?.get("service_options_present") === "1";
  const customFieldsPresent = form?.get("custom_fields_present") === "1";
  const presetValue = firstValue(form, ["preset"]);
  const address = firstValue(form, ["address", "email", "icloud_email"]) || existing?.address || "";
  const preset = presetValue === "custom" || (!presetValue && existing?.preset === "custom")
    ? "custom"
    : presetValue === "icloud" || existing?.preset === "icloud"
      ? "icloud"
      : address ? detectAccountPreset(address) : "icloud";
  return {
    preset,
    address,
    enableMail: serviceOptionsPresent ? Boolean(form?.get("enable_mail")) : existing?.capabilities.mail ?? defaults.mail,
    enableCalendar: serviceOptionsPresent ? Boolean(form?.get("enable_calendar")) : existing?.capabilities.calendar ?? defaults.calendar,
    enableContacts: serviceOptionsPresent ? Boolean(form?.get("enable_contacts")) : existing?.capabilities.contacts ?? defaults.contacts,
    imapHost: firstValue(form, ["imap_host"]) || config?.imapHost || "",
    imapPort: firstValue(form, ["imap_port"]) || (config?.imapPort ? String(config.imapPort) : "993"),
    imapTlsMode: firstValue(form, ["imap_tls_mode"]) === "starttls" || config?.imapTlsMode === "starttls" ? "starttls" : "implicit",
    imapUser: firstValue(form, ["imap_user"]) || config?.imapUser || "",
    smtpHost: firstValue(form, ["smtp_host"]) || config?.smtpHost || "",
    smtpPort: firstValue(form, ["smtp_port"]) || (config?.smtpPort ? String(config.smtpPort) : "587"),
    smtpTlsMode: firstValue(form, ["smtp_tls_mode"]) === "implicit" || config?.smtpTlsMode === "implicit" ? "implicit" : "starttls",
    smtpUser: firstValue(form, ["smtp_user"]) || config?.smtpUser || "",
    sameSmtpCredentials: customFieldsPresent
      ? Boolean(form?.get("same_smtp_credentials"))
      : config ? config.smtpUser === config.imapUser && config.smtpPassword === config.password : true,
    caldavUrl: firstValue(form, ["caldav_url"]) || existing?.davConfig?.caldavUrl || "",
    carddavUrl: firstValue(form, ["carddav_url"]) || existing?.davConfig?.carddavUrl || "",
    davUser: firstValue(form, ["dav_user"]) || existing?.davConfig?.username || config?.imapUser || address,
  };
}

function accountFormModel(
  form?: URLSearchParams,
  existing?: StoredMailAccount,
  defaults?: { mail: boolean; calendar: boolean; contacts: boolean },
): AccountFormModel {
  const values = accountFormValues(form, existing, defaults);
  const passwordGuide = values.preset === "custom" ? passwordGuideForAddress(values.address) : undefined;
  return {
    preset: values.preset,
    ...(passwordGuide ? { passwordGuide } : {}),
    ...(form?.get("settings_detected") === "1" ? { detected: true } : {}),
    address: values.address,
    services: {
      mail: values.enableMail,
      calendar: values.enableCalendar,
      contacts: values.enableContacts,
    },
    imap: {
      host: values.imapHost,
      port: values.imapPort,
      tlsMode: values.imapTlsMode,
      user: values.imapUser,
    },
    smtp: {
      host: values.smtpHost,
      port: values.smtpPort,
      tlsMode: values.smtpTlsMode,
      user: values.smtpUser,
      sameCredentials: values.sameSmtpCredentials,
    },
    dav: {
      calendarUrl: values.caldavUrl,
      contactsUrl: values.carddavUrl,
      user: values.davUser,
    },
  };
}

/**
 * Where the authorization code will be sent. The page shows it next to the
 * client name so a person can spot a link that would hand their mailbox to an
 * app they did not start from: client names are self-declared at registration.
 */
export function redirectDestination(redirectUri: string): string {
  try {
    const url = new URL(redirectUri);
    return url.origin === "null" ? url.protocol.replace(/:$/u, "") : url.host;
  } catch {
    return "an unknown app";
  }
}

function clientIdentity(stored: StoredAuthState): { clientName: string; redirectHost: string; scopes: string[]; connection?: string } {
  return {
    clientName: stored.clientName,
    redirectHost: redirectDestination(stored.request.redirectUri),
    scopes: [...requestedScopes(stored.request)],
    ...(stored.connection ? { connection: stored.connection } : {}),
  };
}

function renderStartPage(
  state: string,
  stored: StoredAuthState,
  errorMessage?: string,
  form?: URLSearchParams,
  step: AccountFormStep = "email",
): string {
  const scopes = requestedScopes(stored.request);
  return renderAuthPage({
    version: 1,
    kind: "account-form",
    title: step === "email" ? "Connect your email" : "Set up your account",
    ...clientIdentity(stored),
    state,
    target: "start",
    step,
    account: accountFormModel(form, undefined, {
      mail: scopes.some((scope) => scope.startsWith("mail.")),
      calendar: scopes.some((scope) => scope.startsWith("calendar.")),
      contacts: scopes.some((scope) => scope.startsWith("contacts.")),
    }),
    ...(errorMessage ? { message: { kind: "error" as const, text: errorMessage } } : {}),
  });
}

function renderPasswordPage(
  state: string,
  stored: StoredAuthState,
  address: string,
  errorMessage?: string,
): string {
  const form = new URLSearchParams({ address, preset: detectAccountPreset(address) });
  const scopes = requestedScopes(stored.request);
  return renderAuthPage({
    version: 1,
    kind: "account-form",
    title: "Connect your account",
    ...clientIdentity(stored),
    state,
    target: "start",
    step: "password",
    account: accountFormModel(form, undefined, {
      mail: scopes.some((scope) => scope.startsWith("mail.")),
      calendar: scopes.some((scope) => scope.startsWith("calendar.")),
      contacts: scopes.some((scope) => scope.startsWith("contacts.")),
    }),
    ...(errorMessage ? { message: { kind: "error" as const, text: errorMessage } } : {}),
  });
}

function applyDiscoveredSettings(form: URLSearchParams, settings: DiscoveredAccountSettings, password: string): void {
  const preset = detectAccountPreset(form.get("address") ?? "");
  form.set("preset", preset);
  // When the person picked services on the password step, discovery may only
  // narrow that choice, never add a service they turned off.
  const chosen = form.get("service_options_present") === "1";
  const wants = {
    mail: !chosen || form.has("enable_mail"),
    calendar: !chosen || form.has("enable_calendar"),
    contacts: !chosen || form.has("enable_contacts"),
  };
  form.set("service_options_present", "1");
  form.delete("enable_mail");
  form.delete("enable_calendar");
  form.delete("enable_contacts");
  if (settings.mail && wants.mail) form.set("enable_mail", "1");
  if (settings.caldavUrl && wants.calendar) form.set("enable_calendar", "1");
  if (settings.carddavUrl && wants.contacts) form.set("enable_contacts", "1");
  if (preset === "icloud") {
    form.set("app_password", password);
    return;
  }
  form.set("custom_fields_present", "1");
  form.set("same_smtp_credentials", "1");
  if (settings.mail || settings.caldavUrl || settings.carddavUrl) form.set("settings_detected", "1");
  form.set("imap_password", password);
  if (settings.mail) {
    form.set("imap_host", settings.mail.imapHost);
    form.set("imap_port", String(settings.mail.imapPort));
    form.set("imap_tls_mode", settings.mail.imapTlsMode);
    form.set("imap_user", settings.mail.imapUser);
    form.set("smtp_host", settings.mail.smtpHost);
    form.set("smtp_port", String(settings.mail.smtpPort));
    form.set("smtp_tls_mode", settings.mail.smtpTlsMode);
    form.set("smtp_user", settings.mail.smtpUser);
  }
  if (settings.caldavUrl) form.set("caldav_url", settings.caldavUrl);
  if (settings.carddavUrl) form.set("carddav_url", settings.carddavUrl);
  form.set("dav_user", settings.davUser);
}

async function readBoundedBody(request: Request): Promise<Uint8Array> {
  const declaredLength = Number(request.headers.get("Content-Length") ?? "");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_FORM_BYTES) {
    throw new Error("Authorization form is too large");
  }
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > MAX_FORM_BYTES) {
      await reader.cancel();
      throw new Error("Authorization form is too large");
    }
    chunks.push(value);
  }
  reader.releaseLock();
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

async function readForm(request: Request): Promise<URLSearchParams> {
  const contentType = (request.headers.get("Content-Type") ?? "").split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "application/x-www-form-urlencoded") {
    throw new Error("Authorization form must use urlencoded data");
  }
  return new URLSearchParams(new TextDecoder().decode(await readBoundedBody(request)));
}

function assertCredentialConfiguration(env: OAuthEnv): void {
  getCredentialsEncryptionSecret(env);
  if (!env.OAUTH_KV) throw new Error("OAUTH_KV binding is not configured");
}

async function persistAuthState(env: OAuthEnv, state: string, stored: StoredAuthState): Promise<void> {
  await env.OAUTH_KV.put(`${STATE_KEY_PREFIX}${state}`, JSON.stringify(stored), {
    expirationTtl: AUTH_STATE_TTL_SECONDS,
  });
}

async function deleteWizardState(env: OAuthEnv, state: string): Promise<void> {
  await env.OAUTH_KV.delete(`${STATE_KEY_PREFIX}${state}`);
}

function accountSubmissionFromForm(form: URLSearchParams): AccountSubmission {
  const preset = firstValue(form, ["preset"]);
  if (preset !== "icloud" && preset !== "custom") throw new AccountError("Select a supported account provider");
  const numberValue = (name: string): number | undefined => {
    const value = form.get(name);
    if (value === null || value.trim() === "") return undefined;
    return Number(value);
  };
  const serviceOptionsPresent = form.get("service_options_present") === "1";
  const customFieldsPresent = form.get("custom_fields_present") === "1";
  return {
    preset,
    address: firstValue(form, ["address", "email", "icloud_email"]),
    appPassword: firstValue(form, ["app_password", "icloud_app_password"]) || undefined,
    enableMail: serviceOptionsPresent ? form.has("enable_mail") : undefined,
    enableCalendar: serviceOptionsPresent ? form.has("enable_calendar") : undefined,
    enableContacts: serviceOptionsPresent ? form.has("enable_contacts") : undefined,
    imapHost: firstValue(form, ["imap_host"]) || undefined,
    imapPort: numberValue("imap_port"),
    imapTlsMode: firstValue(form, ["imap_tls_mode"]) === "starttls" ? "starttls" : firstValue(form, ["imap_tls_mode"]) === "implicit" ? "implicit" : undefined,
    imapUser: firstValue(form, ["imap_user"]) || undefined,
    imapPassword: firstValue(form, ["imap_password"]) || undefined,
    smtpHost: firstValue(form, ["smtp_host"]) || undefined,
    smtpPort: numberValue("smtp_port"),
    smtpTlsMode: firstValue(form, ["smtp_tls_mode"]) === "implicit" ? "implicit" : firstValue(form, ["smtp_tls_mode"]) === "starttls" ? "starttls" : undefined,
    smtpUser: firstValue(form, ["smtp_user"]) || undefined,
    smtpPassword: firstValue(form, ["smtp_password"]) || undefined,
    sameSmtpCredentials: customFieldsPresent ? form.has("same_smtp_credentials") : undefined,
    caldavUrl: firstValue(form, ["caldav_url"]) || undefined,
    carddavUrl: firstValue(form, ["carddav_url"]) || undefined,
    davUser: firstValue(form, ["dav_user"]) || undefined,
  };
}

function automaticallyGrantedScopes(stored: StoredAuthState): string[] {
  return requestedScopes(stored.request);
}

function stateCookieFor(request: Request, state: string, secret: string): Promise<string> {
  return signState(state, secret).then((signature) => stateCookie(request, state, signature));
}

function isVerificationError(error: unknown): boolean {
  return error instanceof MailCredentialError || error instanceof AccountError || error instanceof z.ZodError;
}

function verificationFailureMessage(error?: unknown): string {
  if (error instanceof AccountError && error.message.startsWith("We couldn't connect ")) {
    return `${error.message}. Check those settings or turn off that service.`;
  }
  return "We couldn't sign in. Check the details and try again.";
}

async function beginCredentialAuthorization(request: Request, env: OAuthEnv): Promise<Response> {
  const htmlResponse = (body: string, formAction: string, status = 200, cookie?: string): Response =>
    buildHtmlResponse(request, body, formAction, status, cookie);
  let oauthRequest: AuthRequest;
  try {
    oauthRequest = await env.OAUTH_PROVIDER.parseAuthRequest(request);
  } catch (error) {
    if (!(error instanceof AuthorizationError)) throw error;
    if (!error.redirectUri) return flowError(request, error.description, 400, { title: "This sign-in link isn't valid", text: "The app that sent you here built a link mailboxer can't use. Nothing was saved." });
    return errorRedirect(
      {
        responseType: "code",
        clientId: "",
        redirectUri: error.redirectUri,
        scope: [],
        state: error.state ?? "",
        issuer: error.issuer,
      },
      error.code,
      error.description,
    );
  }

  let client: Awaited<ReturnType<OAuthEnv["OAUTH_PROVIDER"]["lookupClient"]>>;
  try {
    client = await env.OAUTH_PROVIDER.lookupClient(oauthRequest.clientId);
  } catch (error) {
    // A client ID that is a metadata URL the client's own server won't serve is the
    // client's fault, not ours: answer 400 rather than a 5xx outage signal.
    if (!(error instanceof CimdFetchError)) throw error;
    logFailure("oauth_client_metadata_unavailable", { method: request.method, path: "/authorize" }, error);
    return flowError(request, "Client metadata document could not be fetched", 400, {
      title: "This app's sign-in details are unavailable",
      text: "The app that sent you here publishes its identity at an address mailboxer couldn't read. Nothing was saved.",
      next: "Try again later, or contact the app's developer.",
    });
  }
  if (!client) return flowError(request, "Unknown OAuth client", 400, { title: "This sign-in link isn't valid", text: "The app that sent you here built a link mailboxer can't use. Nothing was saved." });
  if (oauthRequest.responseType !== "code") return flowError(request, "Only authorization code flow is supported", 400, { title: "This sign-in link isn't valid", text: "The app that sent you here built a link mailboxer can't use. Nothing was saved." });
  if (oauthRequest.codeChallengeMethod !== "S256" || !oauthRequest.codeChallenge) {
    return errorRedirect(oauthRequest, "invalid_request", "PKCE S256 is required");
  }
  if (!resourceScopes(requestedScopes(oauthRequest)).length) {
    return errorRedirect(oauthRequest, "invalid_scope", "Request at least one supported Email MCP permission");
  }

  assertCredentialConfiguration(env);
  const secret = getCredentialsEncryptionSecret(env);
  const state = randomToken(32);
  const stored: StoredAuthState = {
    request: oauthRequest,
    clientName: client.clientName?.slice(0, 256) || "MCP client",
    attempts: 0,
  };
  const connection = connectionNameFromResource(oauthRequest.resource, new URL(request.url).origin);
  if (connection) stored.connection = connection;
  await persistAuthState(env, state, stored);
  return htmlResponse(
    renderStartPage(state, stored),
    formActionSource(oauthRequest.redirectUri),
    200,
    await stateCookieFor(request, state, secret),
  );
}

async function completeAuthorization(
  request: Request,
  env: OAuthEnv,
  dependencies: Required<CredentialAuthDependencies>,
): Promise<Response> {
  const htmlResponse = (body: string, formAction: string, status = 200, cookie?: string): Response =>
    buildHtmlResponse(request, body, formAction, status, cookie);
  assertCredentialConfiguration(env);
  const form = await readForm(request);
  const stateToken = form.get("authorization_state")?.trim() ?? "";
  if (!STATE_TOKEN_PATTERN.test(stateToken)) return flowError(request, "Invalid authorization state", 400, EXPIRED_NOTICE);

  const secret = getCredentialsEncryptionSecret(env);
  const cookie = cookieValue(request, stateCookieName(stateToken));
  const [cookieState, cookieSignature] = cookie?.split(".") ?? [];
  const cookieValid = cookieState === stateToken && Boolean(cookieSignature) && await verifyState(stateToken, cookieSignature, secret);
  if (!cookieValid && !sameOriginFormSubmission(request)) {
    return flowError(request, "Invalid authorization state", 400, EXPIRED_NOTICE);
  }

  const stored = asStoredState(await env.OAUTH_KV.get(`${STATE_KEY_PREFIX}${stateToken}`, "json"));
  if (!stored) {
    return flowError(request, "Expired authorization state", 400, EXPIRED_NOTICE);
  }
  const callbackFormAction = formActionSource(stored.request.redirectUri);
  const requestedAction = form.get("action") ?? "verify";
  if (form.get("decision") !== "deny" && THROTTLED_ACTIONS.has(requestedAction) && !await allowSignInAttempt(env, request)) {
    return flowError(request, "Too many sign-in attempts. Wait a minute, then try again.", 429, {
      title: "Too many attempts from this network",
      text: "For your security, sign-in is paused for a minute.",
      next: "Wait a minute, then go back and try again.",
    });
  }

  if (form.get("decision") === "deny") {
    await deleteWizardState(env, stateToken);
    const denial = errorRedirect(stored.request, "access_denied", "Authorization was denied");
    return redirectWithCookie(
      denial.headers.get("Location") ?? stored.request.redirectUri,
      clearStateCookie(request, stateToken),
    );
  }

  const selectedScopes = automaticallyGrantedScopes(stored);
  const grantedResourceScopes = resourceScopes(selectedScopes);
  const action = requestedAction;
  async function finishAuthorization(draft: AccountDraft, options: { claimAddress?: boolean } = {}): Promise<Response> {
    const committed = await commitAccountDraft(env, draft, options);
    await touchAccountActivity(env, committed.userId);
    try {
      const result = await env.OAUTH_PROVIDER.completeAuthorization({
        request: stored!.request, userId: committed.userId, metadata: { clientName: stored!.clientName },
        scope: selectedScopes, props: { userId: committed.userId, accountVersion: 3, scopes: grantedResourceScopes },
      });
      return redirectWithCookie(result.redirectTo, clearStateCookie(request, stateToken));
    } finally {
      await deleteWizardState(env, stateToken);
    }
  }

  const stateWithSelection: StoredAuthState = { ...stored, grantedScopes: selectedScopes };

  if (action === "restart") {
    await persistAuthState(env, stateToken, stateWithSelection);
    return htmlResponse(
      renderStartPage(stateToken, stateWithSelection),
      callbackFormAction,
      200,
      await stateCookieFor(request, stateToken, secret),
    );
  }

  if (action === "lookup") {
    const addressResult = z.string().trim().email().max(320).safeParse(form.get("address") ?? "");
    if (!addressResult.success) {
      return htmlResponse(
        renderStartPage(stateToken, stateWithSelection, "Enter a valid email address.", form),
        callbackFormAction,
        400,
        await stateCookieFor(request, stateToken, secret),
      );
    }
    const address = addressResult.data.toLowerCase();
    form.set("address", address);
    // Known and new addresses get the same next page, so this step never
    // reveals whether an address has been connected before.
    await persistAuthState(env, stateToken, stateWithSelection);
    return htmlResponse(
      renderPasswordPage(stateToken, stateWithSelection, address),
      callbackFormAction,
      200,
      await stateCookieFor(request, stateToken, secret),
    );
  }

  if (action === "discover") {
    const addressResult = z.string().trim().email().max(320).safeParse(form.get("address") ?? "");
    const passwordResult = z.string().min(1).max(256).safeParse(form.get("new_account_password") ?? "");
    if (!addressResult.success || !passwordResult.success) {
      const address = addressResult.success ? addressResult.data.toLowerCase() : "";
      return htmlResponse(
        renderPasswordPage(stateToken, stateWithSelection, address, "Enter your account password."),
        callbackFormAction,
        400,
        await stateCookieFor(request, stateToken, secret),
      );
    }
    const address = addressResult.data.toLowerCase();
    form.set("address", address);
    if (await isAccountLocked(env, address)) {
      return htmlResponse(
        renderPasswordPage(stateToken, stateWithSelection, address, ACCOUNT_LOCKED_MESSAGE),
        callbackFormAction,
        429,
        await stateCookieFor(request, stateToken, secret),
      );
    }
    // Every sign-in discovers settings afresh, even for an address saved
    // before. Reusing saved servers would send the typed password to whatever
    // server the last record named, and anyone can save a record for any
    // address on a server they control.
    try {
      const settings = await dependencies.discoverAccountSettings(address);
      applyDiscoveredSettings(form, settings, passwordResult.data);
    } catch (error) {
      if (error instanceof UnsupportedProviderError) {
        return htmlResponse(
          renderPasswordPage(stateToken, stateWithSelection, address, error.message),
          callbackFormAction,
          400,
          await stateCookieFor(request, stateToken, secret),
        );
      }
      if (!(error instanceof AccountDiscoveryError)) {
        logFailure("account_discovery_failed", { operation: "autoconfigure" }, error);
      }
      form.set("preset", detectAccountPreset(address));
      form.set("service_options_present", "1");
      return htmlResponse(
        renderStartPage(stateToken, stateWithSelection, "We couldn't find all of your settings. Add or correct them below.", form, "config"),
        callbackFormAction,
        200,
        await stateCookieFor(request, stateToken, secret),
      );
    }
  }

  if (action !== "verify" && action !== "discover") return jsonError("Unknown authorization action", 400);
  const submission = accountSubmissionFromForm(form);
  const submittedAddress = submission.address.trim().toLowerCase();
  if (await isAccountLocked(env, submittedAddress)) {
    return htmlResponse(
      renderStartPage(stateToken, stateWithSelection, ACCOUNT_LOCKED_MESSAGE, form, "config"),
      callbackFormAction,
      429,
      await stateCookieFor(request, stateToken, secret),
    );
  }
  let verifiedAccount: StoredMailAccount;
  try {
    verifiedAccount = await dependencies.verifyAccountSubmission(env, submission, {});
  } catch (error) {
    if (!isVerificationError(error)) throw error;
    await recordAccountFailure(env, submittedAddress);
    const attempts = stored.attempts + 1;
    if (attempts >= MAX_AUTH_ATTEMPTS) {
      await deleteWizardState(env, stateToken);
      const response = flowError(request, "Account verification failed too many times", 401, {
        title: "We couldn't verify this account",
        text: "For your security, this sign-in was stopped after several failed attempts. Nothing was saved.",
      });
      response.headers.set("Set-Cookie", clearStateCookie(request, stateToken));
      return response;
    }
    const nextState: StoredAuthState = { ...stateWithSelection, attempts };
    await persistAuthState(env, stateToken, nextState);
    return htmlResponse(
      renderStartPage(stateToken, nextState, verificationFailureMessage(error), form, "config"),
      callbackFormAction,
      401,
      await stateCookieFor(request, stateToken, secret),
    );
  }

  await clearAccountFailures(env, verifiedAccount.address);
  const existing = await findAccountDraft(env, verifiedAccount);
  const draft = existing ? { ...existing, account: { ...verifiedAccount, accountId: existing.account.accountId } } : newAccountDraft(verifiedAccount);
  // Live verification just succeeded, so this sign-in may take over the
  // address index from a record that points at another server.
  return finishAuthorization(draft, { claimAddress: true });
}

/* ---------- Self-service account deletion ---------- */

export const DELETE_ACCOUNT_PATH = "/delete-account";
const DELETE_COOKIE_NAME = "mailboxer_delete";
const DELETE_FORM_TTL_SECONDS = 30 * 60;
const DELETE_SIGNATURE_CONTEXT = "mailboxer delete form v1\u0000";
const DELETE_NEXT_STEPS = "To finish, remove mailboxer from your apps and revoke the app password you created for it at your email provider.";

function deleteCookie(request: Request, value: string, maxAge: number): string {
  return `${DELETE_COOKIE_NAME}=${value}; Max-Age=${maxAge}; Path=${DELETE_ACCOUNT_PATH}; HttpOnly; SameSite=Strict${secureCookieAttribute(request)}`;
}

/** Renders the deletion form with a fresh token bound to a signed cookie. */
async function deleteAccountPage(
  request: Request,
  env: OAuthEnv,
  address = "",
  message?: DeleteAccountPageModel["message"],
  status = 200,
): Promise<Response> {
  const secret = getCredentialsEncryptionSecret(env);
  const token = randomToken(32);
  const signature = await signState(`${DELETE_SIGNATURE_CONTEXT}${token}`, secret);
  const body = renderUiPage({
    version: 1,
    kind: "delete-account",
    title: "Delete your account",
    token,
    address,
    ...(message ? { message } : {}),
  });
  return buildHtmlResponse(request, body, "'self'", status, deleteCookie(request, `${token}.${signature}`, DELETE_FORM_TTL_SECONDS));
}

async function deleteFormIsBound(request: Request, token: string, secret: string): Promise<boolean> {
  if (!STATE_TOKEN_PATTERN.test(token)) return false;
  const [cookieToken, signature] = cookieValue(request, DELETE_COOKIE_NAME)?.split(".") ?? [];
  return cookieToken === token && Boolean(signature) && await verifyState(`${DELETE_SIGNATURE_CONTEXT}${token}`, signature, secret);
}

/**
 * Deletes a saved account after the person proves, live, that they can sign
 * in to the mailbox now. The saved password is never compared: people often
 * no longer have the app password they connected with, and a new valid one is
 * just as good a proof. The servers come from discovery only, never from the
 * form or from a saved record, so a login proves control of the address.
 */
async function completeAccountDeletion(
  request: Request,
  env: OAuthEnv,
  dependencies: Required<CredentialAuthDependencies>,
): Promise<Response> {
  assertCredentialConfiguration(env);
  const secret = getCredentialsEncryptionSecret(env);
  const form = await readForm(request);
  if (!await deleteFormIsBound(request, form.get("delete_token")?.trim() ?? "", secret) && !sameOriginFormSubmission(request)) {
    return flowError(request, "Invalid deletion form", 400, {
      title: "This page has expired",
      text: "Nothing was deleted.",
      next: `Open ${new URL(DELETE_ACCOUNT_PATH, request.url).toString()} again and try once more.`,
    });
  }
  const error = (text: string) => ({ kind: "error" as const, text });
  const addressResult = z.string().trim().email().max(320).safeParse(form.get("address") ?? "");
  const address = addressResult.success ? addressResult.data.toLowerCase() : (form.get("address") ?? "").trim().slice(0, 320);
  const password = form.get("password") ?? "";
  if (!addressResult.success) return deleteAccountPage(request, env, address, error("Enter a valid email address."), 400);
  if (!password || password.length > 256) return deleteAccountPage(request, env, address, error("Enter the current password for this address."), 400);
  if (!await allowSignInAttempt(env, request)) {
    return deleteAccountPage(request, env, address, error("Too many attempts from this network. Wait a minute, then try again."), 429);
  }
  if (await isAccountLocked(env, address)) return deleteAccountPage(request, env, address, error(ACCOUNT_LOCKED_MESSAGE), 429);

  const fallback = "Ask your agent to delete it with the delete_account tool, from the connection that uses this address, or use the contact on the support page.";
  let settings: DiscoveredAccountSettings | undefined;
  if (detectAccountPreset(address) === "custom") {
    try {
      settings = await dependencies.discoverAccountSettings(address);
    } catch (discoveryError) {
      if (discoveryError instanceof UnsupportedProviderError) {
        return deleteAccountPage(request, env, address, error(discoveryError.message), 400);
      }
      if (!(discoveryError instanceof AccountDiscoveryError)) {
        logFailure("account_discovery_failed", { operation: "delete_account" }, discoveryError);
      }
      return deleteAccountPage(request, env, address, error(`We couldn't find the mail server for this address. ${fallback}`), 400);
    }
    if (!settings.mail) {
      return deleteAccountPage(request, env, address, error(`We couldn't find the mail server for this address. ${fallback}`), 400);
    }
  }

  let owner: Awaited<ReturnType<typeof verifyMailboxOwner>>;
  try {
    owner = await dependencies.verifyMailboxOwner(env, { address, password, ...(settings?.mail ? { mail: settings.mail } : {}) });
  } catch (verificationError) {
    if (!isVerificationError(verificationError)) throw verificationError;
    await recordAccountFailure(env, address);
    return deleteAccountPage(
      request,
      env,
      address,
      error("We couldn't sign in with this password. Use the password that works for this address today, such as a new app password."),
      401,
    );
  }
  await clearAccountFailures(env, owner.address);

  // The person just signed in to this address on the servers its domain
  // publishes, so every record saved for it is theirs to delete, including
  // older ones that name other servers.
  const records = await findAccountsByAddress(env, owner.address);
  for (const record of records) await deleteAccountData(env, env.OAUTH_PROVIDER, record.userId, record.account.address);
  logEvent("info", "account_deleted", { source: "web", records: records.length });
  const notice = records.length
    ? {
        title: "Your account is deleted",
        text: `mailboxer no longer keeps the address, server settings or password for ${owner.address}, and every app connected to it lost access. Your mail, calendars and contacts at your provider were not touched.`,
        next: DELETE_NEXT_STEPS,
      }
    : {
        title: "Nothing was saved for this address",
        text: `mailboxer has no saved details for ${owner.address}, so there was nothing to delete.`,
        next: DELETE_NEXT_STEPS,
      };
  const headers = publicHeaders(request, "text/html; charset=utf-8");
  if (!isLocalDevelopmentRequest(request)) {
    headers.set(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'",
    );
  }
  headers.set("Set-Cookie", deleteCookie(request, "", 0));
  return new Response(renderUiPage({ version: 1, kind: "notice", ...notice }), { status: 200, headers });
}

/** Optional operator details shown on the legal and support pages. */
function instanceOperator(env: OAuthEnv): InstanceOperator {
  const text = (value: string | undefined) => value?.trim().slice(0, 300) || undefined;
  const name = text(env.OPERATOR_NAME);
  const email = text(env.CONTACT_EMAIL);
  const registration = text(env.OPERATOR_REGISTRATION);
  const address = text(env.OPERATOR_ADDRESS);
  const publicationDirector = text(env.PUBLICATION_DIRECTOR);
  return {
    ...(name ? { name } : {}),
    ...(email && /^[^\s@<>"]+@[^\s@<>"]+$/u.test(email) ? { email } : {}),
    ...(registration ? { registration } : {}),
    ...(address ? { address } : {}),
    ...(publicationDirector ? { publicationDirector } : {}),
  };
}

function isCredentialConfigurationError(error: unknown): boolean {
  return error instanceof Error && (
    error.message.startsWith("Missing Worker secret or variable: MAIL_CREDENTIALS_ENCRYPTION_KEY") ||
    error.message.startsWith("MAIL_CREDENTIALS_ENCRYPTION_KEY must") ||
    error.message === "OAUTH_KV binding is not configured"
  );
}

export function createCredentialAuthHandler(dependencies: CredentialAuthDependencies = {}): ExportedHandler<OAuthEnv> {
  const resolved: Required<CredentialAuthDependencies> = {
    verifyAccountSubmission: dependencies.verifyAccountSubmission ?? verifyAccountSubmission,
    discoverAccountSettings: dependencies.discoverAccountSettings ?? discoverAccountSettings,
    verifyMailboxOwner: dependencies.verifyMailboxOwner ?? verifyMailboxOwner,
  };
  return {
    async fetch(request, env) {
      const url = new URL(request.url);
      try {
        if (url.pathname === "/authorize") {
          if (request.method === "GET") return await beginCredentialAuthorization(request, env);
          if (request.method === "POST") return await completeAuthorization(request, env, resolved);
          return methodNotAllowed("GET, POST");
        }
        if (url.pathname === DELETE_ACCOUNT_PATH) {
          if (request.method === "GET") {
            assertCredentialConfiguration(env);
            return await deleteAccountPage(request, env);
          }
          if (request.method === "POST") return await completeAccountDeletion(request, env, resolved);
          return methodNotAllowed("GET, POST");
        }
        if (url.pathname === "/") {
          if (request.method === "GET" || request.method === "HEAD") {
            return landingHtmlResponse(request, renderLandingHtml(landingPageModel(request)));
          }
          return methodNotAllowed("GET, HEAD");
        }
        const documentSlug = url.pathname.replace(/\/$/u, "").slice(1);
        if (isDocumentSlug(documentSlug)) {
          if (request.method === "GET" || request.method === "HEAD") {
            const page = documentPageModel(documentSlug, url.origin, instanceOperator(env));
            return landingHtmlResponse(request, renderDocumentHtml(page));
          }
          return methodNotAllowed("GET, HEAD");
        }
        const guide = guidePageModel(url.pathname, url.origin);
        if (guide) {
          if (request.method === "GET" || request.method === "HEAD") return landingHtmlResponse(request, renderGuideHtml(guide));
          return methodNotAllowed("GET, HEAD");
        }
        if (url.pathname === "/robots.txt" || url.pathname === "/sitemap.xml") {
          if (request.method === "GET" || request.method === "HEAD") {
            if (url.pathname === "/robots.txt") return publicTextResponse(request, robotsText(url.origin), "text/plain; charset=utf-8");
            return publicTextResponse(request, sitemapXml(url.origin, DOCUMENT_SLUGS), "application/xml; charset=utf-8");
          }
          return methodNotAllowed("GET, HEAD");
        }
        if (url.pathname === "/.well-known/mcp-registry-auth" && env.MCP_REGISTRY_AUTH?.trim()) {
          if (request.method === "GET" || request.method === "HEAD") {
            return publicTextResponse(request, env.MCP_REGISTRY_AUTH.trim(), "text/plain; charset=utf-8");
          }
          return methodNotAllowed("GET, HEAD");
        }
        // /agent-setup/prompt.md is the previous address of the same document;
        // setup prompts copied before the move still point at it.
        if (url.pathname === LLMS_TXT_PATH || url.pathname === LEGACY_AGENT_SETUP_PATH) {
          if (request.method === "GET" || request.method === "HEAD") {
            return publicTextResponse(request, llmsTxt(landingPageModel(request)), "text/markdown; charset=utf-8");
          }
          return methodNotAllowed("GET, HEAD");
        }
        if (url.pathname === "/.well-known/openai-apps-challenge" && env.OPENAI_APPS_CHALLENGE?.trim()) {
          if (request.method === "GET" || request.method === "HEAD") {
            return publicTextResponse(request, env.OPENAI_APPS_CHALLENGE.trim(), "text/plain; charset=utf-8");
          }
          return methodNotAllowed("GET, HEAD");
        }
        if (url.pathname === "/health") {
          if (request.method === "GET" || request.method === "HEAD") {
            return publicJsonResponse(request, { name: SERVER_NAME, version: SERVER_VERSION, endpoint: "/mcp", status: "ok" });
          }
          return methodNotAllowed("GET, HEAD");
        }
        return new Response("Not found", { status: 404 });
      } catch (error) {
        logFailure(
          "oauth_request_failed",
          { method: request.method, path: url.pathname },
          error,
        );
        if (isCredentialConfigurationError(error)) {
          return flowError(request, "Mail credential storage is not configured", 503, {
            title: "This mailboxer isn't set up yet",
            text: "Its owner still needs to add the encryption key that protects saved passwords.",
            next: "If you run this instance, follow the self-hosting guide in the README.",
          });
        }
        return flowError(request, "OAuth authorization failed", 502, {
          title: "Something went wrong on this server",
          text: "mailboxer couldn't finish the sign-in. Nothing was saved.",
        });
      }
    },
  };
}

export const credentialAuthHandler = createCredentialAuthHandler();
