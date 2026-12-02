import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";

/** MCP server identity. Keep SERVER_VERSION in step with package.json and server.json (a test checks). */
export const SERVER_NAME = "mailboxer";
export const SERVER_VERSION = "0.1.0";

export const MAIL_SCOPES = ["mail.read", "mail.write"] as const;
export type MailScope = (typeof MAIL_SCOPES)[number];

export const CALENDAR_SCOPES = ["calendar.read", "calendar.write"] as const;
export type CalendarScope = (typeof CALENDAR_SCOPES)[number];

export const CONTACT_SCOPES = ["contacts.read", "contacts.write"] as const;
export type ContactScope = (typeof CONTACT_SCOPES)[number];

export const RESOURCE_SCOPES = [...MAIL_SCOPES, ...CALENDAR_SCOPES, ...CONTACT_SCOPES] as const;
export type ResourceScope = (typeof RESOURCE_SCOPES)[number];

export interface AuthProps {
  userId: string;
  /** Version 3 grants authorize one stored account. */
  accountVersion?: 3;
  /** Present only on legacy grants, which now require reconnecting. */
  credentialId?: string;
  scopes: string[];
}

export type MailAuthProps = AuthProps;

export function restrictPropsToTokenScope(props: unknown, scopes: string[]): AuthProps {
  const record = props && typeof props === "object" ? props as Record<string, unknown> : {};
  const userId = typeof record.userId === "string" ? record.userId : "";
  const credentialId = typeof record.credentialId === "string" ? record.credentialId : undefined;
  const resourceScopes = scopes.filter((scope) => (RESOURCE_SCOPES as readonly string[]).includes(scope));
  const accountVersion = record.accountVersion === 3 ? 3 as const : undefined;
  return { userId, ...(accountVersion ? { accountVersion } : {}), ...(credentialId ? { credentialId } : {}), scopes: resourceScopes };
}


/** Telemetry bindings are optional so installations without them keep working. */
export type AppEnv = Omit<Env, "METRICS" | "CF_VERSION_METADATA" | "AUTH_RATE_LIMITER"> & {
  METRICS?: AnalyticsEngineDataset;
  CF_VERSION_METADATA?: WorkerVersionMetadata;
  OAUTH_PROVIDER: OAuthHelpers;
  MAIL_CREDENTIALS_ENCRYPTION_KEY: string;
  /** Optional Workers Rate Limiting binding for sign-in attempts. */
  AUTH_RATE_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
  /** Optional name of the person or company running this instance, shown on the legal pages. */
  OPERATOR_NAME?: string;
  /** Optional contact address for support, privacy and deletion requests. */
  CONTACT_EMAIL?: string;
  /** Optional legal form, share capital and registration number, shown on /legal. */
  OPERATOR_REGISTRATION?: string;
  /** Optional registered office address, shown on /legal and /privacy. */
  OPERATOR_ADDRESS?: string;
  /** Optional name of the person responsible for the site's content, shown on /legal. */
  PUBLICATION_DIRECTOR?: string;
  /** Optional `v=MCPv1; k=…; p=…` record proving domain ownership to the official MCP Registry. */
  MCP_REGISTRY_AUTH?: string;
  /** Optional OpenAI Apps domain verification token, served at /.well-known/openai-apps-challenge. */
  OPENAI_APPS_CHALLENGE?: string;
};

export type OAuthEnv = AppEnv & { OAUTH_PROVIDER: OAuthHelpers };

export interface MailConfig {
  email: string;
  imapUser: string;
  password: string;
  imapHost: string;
  imapPort: number;
  imapTlsMode: "implicit" | "starttls";
  smtpHost: string;
  smtpPort: number;
  smtpTlsMode: "implicit" | "starttls";
  smtpUser: string;
  smtpPassword: string;
}

export type AccountPreset = "icloud" | "custom";
export type AccountCapability = "mail" | "calendar" | "contacts";

export interface AccountCapabilities {
  mail: boolean;
  calendar: boolean;
  contacts: boolean;
}

export interface AccountSummary {
  accountId: string;
  address: string;
  preset: AccountPreset;
  capabilities: AccountCapabilities;
}

export interface StoredMailAccount {
  accountId: string;
  /** Free-text name from records saved before connection names; never shown. */
  label?: string;
  preset: AccountPreset;
  address: string;
  capabilities: AccountCapabilities;
  config: MailConfig;
  davConfig?: DavConfig;
}

export interface AccountRecord {
  version: 3;
  userId: string;
  revision: number;
  account: StoredMailAccount;
}

export interface DavConfig {
  caldavUrl?: string;
  carddavUrl?: string;
  username?: string;
}

export interface MailCredentials {
  email: string;
  imapUser: string;
  appPassword: string;
}

export interface Mailbox {
  name: string;
  delimiter: string | null;
  attributes: string[];
  specialUse?: string;
}

export interface AddressInfo {
  name: string;
  address: string;
}

export interface AttachmentPart {
  part: string;
  filename: string | null;
  mimeType: string;
  disposition: string | null;
  encoding: string;
  size: number;
  contentId?: string;
}

export interface MessageMetadata {
  uid: number;
  flags: string[];
  size: number;
  internalDate: string | null;
  subject: string | null;
  from: AddressInfo[];
  sender: AddressInfo[];
  replyTo: AddressInfo[];
  to: AddressInfo[];
  cc: AddressInfo[];
  bcc: AddressInfo[];
  inReplyTo: string | null;
  messageId: string | null;
  attachments: AttachmentPart[];
}

export interface MessagePage {
  mailbox: string;
  messages: MessageMetadata[];
  nextBeforeUid: number | null;
}

export interface ParsedMessage {
  metadata: MessageMetadata;
  headers: Array<{ key: string; value: string }>;
  text: string | null;
  html: string | null;
  attachments: Array<{
    part: string | null;
    filename: string | null;
    mimeType: string;
    disposition: string | null;
    contentId?: string;
    contentBase64?: string;
    contentOmitted?: "not_requested" | "too_large";
    size: number;
  }>;
  /** "full" when the whole message was parsed, "text_parts" when only the text bodies of a large message were fetched. */
  bodySource?: "full" | "text_parts";
}

export interface SendResult {
  delivery: "sent";
  sentMailbox: string;
  sentSaved: boolean;
  sentSaveError?: string;
  messageId: string;
}

export const DEFAULT_PAGE_SIZE = 50;
/** Largest message that is downloaded and MIME-parsed whole by get_message. Larger messages fall back to fetching their text parts only. */
export const MAX_MESSAGE_BYTES = 2 * 1024 * 1024;
/** Largest decoded attachment that can be read, sent, or forwarded. */
export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
/** Base64 with CRLF every 76 characters: 4/3 of the bytes plus 2/76 for line breaks, with slack for headers. */
export const MAX_ENCODED_ATTACHMENT_BYTES = Math.ceil(MAX_ATTACHMENT_BYTES * 4 / 3 * 78 / 76) + 64 * 1024;
/** Largest outgoing RFC822 message, including base64 overhead. Below the 20 MB limit of iCloud and the 25 MB limit of Gmail. */
export const MAX_COMPOSED_MESSAGE_BYTES = 18 * 1024 * 1024;
/** Largest text or HTML body read from a message that is too large to parse whole. */
export const MAX_TEXT_BODY_BYTES = 1024 * 1024;
/** Attachments up to this size are inlined in get_message when content is requested. */
export const MAX_INLINE_ATTACHMENT_BYTES = 1024 * 1024;
export const MAX_ATTACHMENT_COUNT = 10;
