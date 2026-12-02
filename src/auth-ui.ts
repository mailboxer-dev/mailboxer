import type { GuidePageModel } from "./guides";

export type AccountFormTarget = "start";
export type AccountFormStep = "email" | "password" | "config";
export type AccountPreset = "icloud" | "custom";
export type TlsMode = "implicit" | "starttls";

const ICLOUD_EMAIL_DOMAINS = new Set(["icloud.com", "me.com", "mac.com"]);

export function detectAccountPreset(address: string): AccountPreset {
  const domain = address.trim().toLowerCase().split("@").at(-1) ?? "";
  return ICLOUD_EMAIL_DOMAINS.has(domain) ? "icloud" : "custom";
}

export interface AccountFormModel {
  preset: AccountPreset;
  /** Provider-specific password instructions, for providers Mailboxer knows. */
  passwordGuide?: {
    provider: string;
    kind: "app-password" | "account-password" | "unsupported";
    label: string;
    text: string;
    helpUrl: string;
  };
  /** The server settings came from autodetection, so the form can fold them away. */
  detected?: boolean;
  address: string;
  services: {
    mail: boolean;
    calendar: boolean;
    contacts: boolean;
  };
  imap: {
    host: string;
    port: string;
    tlsMode: TlsMode;
    user: string;
  };
  smtp: {
    host: string;
    port: string;
    tlsMode: TlsMode;
    user: string;
    sameCredentials: boolean;
  };
  dav: {
    calendarUrl: string;
    contactsUrl: string;
    user: string;
  };
}

/**
 * Data used by the public onboarding page.
 *
 * Keep this model deliberately small: the page is rendered by the same
 * bundled React entrypoint as the authorization wizard, but it does not need
 * to know anything about OAuth state or account credentials.
 */
export interface LandingPageModel {
  version: 1;
  kind: "landing";
  origin: string;
  mcpUrl: string;
  agentSetupUrl: string;
}

interface AuthPageBase {
  version: 1;
  clientName: string;
  /** Host (or app scheme) that receives the authorization code. */
  redirectHost?: string;
  /** OAuth scopes the client asked for, such as `mail.write`. */
  scopes?: string[];
  /** Name of the connection being set up, from an `/mcp/<name>` address. */
  connection?: string;
  title: string;
  message?: {
    kind: "error" | "status";
    text: string;
  };
}

export type AuthPageModel = AuthPageBase & {
  kind: "account-form";
  state: string;
  target: AccountFormTarget;
  step: AccountFormStep;
  account: AccountFormModel;
};

/**
 * A dead end in the sign-in flow (expired link, too many attempts). It tells
 * the person what happened and how to start again from their agent.
 */
export interface NoticePageModel {
  version: 1;
  kind: "notice";
  title: string;
  text: string;
  next: string;
}

/**
 * The self-service page that deletes a saved account. The person proves they
 * own the address with its current password; `token` ties the form to the
 * cookie set when the page was served.
 */
export interface DeleteAccountPageModel {
  version: 1;
  kind: "delete-account";
  title: string;
  token: string;
  address: string;
  message?: {
    kind: "error" | "status";
    text: string;
  };
}

export type DocumentSlug = "docs" | "privacy" | "terms" | "support" | "legal";

/** Who runs this instance, from the optional OPERATOR_NAME and CONTACT_EMAIL variables. */
export interface InstanceOperator {
  name?: string;
  email?: string;
  /** Legal form, share capital and registration, for example "SAS with share capital of €1,000, RCS Lyon 981 365 760". */
  registration?: string;
  /** Registered office address. */
  address?: string;
  /** Person legally responsible for the site's content (directeur de la publication). */
  publicationDirector?: string;
}

/**
 * A static, server-rendered page: documentation, privacy policy, terms or
 * support. Each instance serves its own copy, so the text names the instance's
 * host and, when configured, the person who runs it.
 */
export interface DocumentPageModel {
  version: 1;
  kind: "document";
  slug: DocumentSlug;
  title: string;
  description: string;
  origin: string;
  mcpUrl: string;
  operator: InstanceOperator;
}

export type UiPageModel = LandingPageModel | AuthPageModel | NoticePageModel | DocumentPageModel | GuidePageModel | DeleteAccountPageModel;

function base64UrlEncodeUtf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/gu, "");
}

function decodePageModel(value: string): UiPageModel {
  const normalized = value.replace(/-/gu, "+").replace(/_/gu, "/");
  const binary = atob(normalized + "=".repeat((4 - (normalized.length % 4)) % 4));
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes)) as UiPageModel;
}

export function decodeUiPageModel(value: string): UiPageModel {
  return decodePageModel(value);
}

export function decodeAuthPageModel(value: string): AuthPageModel {
  // Keep the original decoder's permissive behavior for authorization
  // callers. New callers that need to distinguish the public page should use
  // decodeUiPageModel instead.
  return decodePageModel(value) as AuthPageModel;
}

function escapeAttribute(value: string): string {
  return value.replace(/&/gu, "&amp;").replace(/"/gu, "&quot;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;");
}

export interface RenderUiPageOptions {
  /** Server-rendered markup for the root element. */
  markup?: string;
  /** Absolute canonical URL, for public pages search engines should index. */
  canonicalUrl?: string;
  /** Translations of this page, as absolute URLs, for hreflang links. */
  alternates?: ReadonlyArray<{ lang: string; url: string }>;
}

function pageTitle(page: UiPageModel): string {
  if (page.kind === "landing") return "mailboxer: give your agent a mailbox";
  return `${page.title} · mailboxer`;
}

function pageDescription(page: UiPageModel): string | undefined {
  if (page.kind === "landing") {
    return "Give your agent a mailbox. Connect your own email, calendar, and contacts to ChatGPT, Claude, Codex, or any MCP client. Works with iCloud and any IMAP, SMTP, CalDAV, or CardDAV provider. Open source.";
  }
  if (page.kind === "document" || page.kind === "guide") return page.description;
  return undefined;
}

export function renderUiPage(page: UiPageModel, options: RenderUiPageOptions = {}): string {
  const model = escapeAttribute(base64UrlEncodeUtf8(JSON.stringify(page)));
  const title = pageTitle(page);
  const description = pageDescription(page);
  const isPublic = page.kind === "landing" || page.kind === "document" || page.kind === "guide";
  // Documents and guides are plain HTML; everything else needs the client bundle.
  const needsScript = page.kind !== "document" && page.kind !== "guide";
  const lang = page.kind === "guide" ? page.lang : "en";
  const noScriptMessage = page.kind === "notice" || page.kind === "account-form"
    ? "This authorization screen requires JavaScript."
    : page.kind === "delete-account"
      ? "This page requires JavaScript."
      : page.kind === "landing" && !options.markup
        ? "This onboarding page requires JavaScript."
        : "";
  const origin = "origin" in page ? page.origin : undefined;
  const socialImage = origin ? new URL("/mailboxer-logo.png", origin).toString() : undefined;
  const meta = [
    description ? `<meta name="description" content="${escapeAttribute(description)}">` : "",
    isPublic ? "" : `<meta name="robots" content="noindex">`,
    options.canonicalUrl ? `<link rel="canonical" href="${escapeAttribute(options.canonicalUrl)}">` : "",
    ...(options.alternates ?? []).map((alternate) => `<link rel="alternate" hreflang="${escapeAttribute(alternate.lang)}" href="${escapeAttribute(alternate.url)}">`),
    isPublic && lang !== "en" ? `<meta property="og:locale" content="fr_FR">` : "",
    isPublic ? `<meta property="og:type" content="website">` : "",
    isPublic ? `<meta property="og:site_name" content="mailboxer">` : "",
    isPublic ? `<meta property="og:title" content="${escapeAttribute(title)}">` : "",
    isPublic && description ? `<meta property="og:description" content="${escapeAttribute(description)}">` : "",
    isPublic && options.canonicalUrl ? `<meta property="og:url" content="${escapeAttribute(options.canonicalUrl)}">` : "",
    isPublic && socialImage ? `<meta property="og:image" content="${escapeAttribute(socialImage)}">` : "",
    isPublic ? `<meta name="twitter:card" content="summary">` : "",
  ].filter(Boolean).join("\n    ");
  return `<!doctype html>
<html lang="${lang}">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta name="color-scheme" content="light">
    <meta name="theme-color" content="#c9dcee">
    ${meta}
    <title>${escapeAttribute(title)}</title>
    <link rel="icon" type="image/png" href="/favicon.png">
    <link rel="stylesheet" href="/style.css">
  </head>
  <body>
    <div id="root"${needsScript ? ` data-page="${model}"` : ""}>${options.markup ?? ""}</div>
    ${noScriptMessage ? `<noscript>${noScriptMessage}</noscript>` : ""}
    ${needsScript ? `<script type="module" src="/auth.js"></script>` : ""}
  </body>
</html>`;
}

/** Render an authorization page while retaining the pre-onboarding API. */
export function renderAuthPage(page: AuthPageModel): string {
  return renderUiPage(page);
}
