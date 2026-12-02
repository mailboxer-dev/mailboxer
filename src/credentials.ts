import { z } from "zod";
import { icloudMailConfig } from "./config";
import { DavClient } from "./dav/client";
import type { DavService } from "./dav/types";
import { annotateSpanFailure, logFailure } from "./diagnostics";
import { ImapClient } from "./imap/client";
import { SmtpClient } from "./smtp/client";
import { withSpan } from "./tracing";
import { ICLOUD_DAV_CONFIG } from "./providers";
import type { AppEnv, MailConfig, MailCredentials } from "./types";
import { CALENDAR_SCOPES, CONTACT_SCOPES, MAIL_SCOPES } from "./types";

const credentialSubmissionSchema = z.object({
  email: z.string().trim().email().max(320),
  appPassword: z.string().trim().min(1).max(256),
});

export class MailCredentialError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MailCredentialError";
  }
}

export interface CredentialVerificationDependencies {
  imapOpen?: typeof ImapClient.open;
  smtpOpen?: typeof SmtpClient.open;
  davVerify?: (config: MailConfig, service: DavService) => Promise<void>;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function normalizeSubmission(input: unknown): { email: string; appPassword: string } {
  const parsed = credentialSubmissionSchema.safeParse(input);
  if (!parsed.success) throw new MailCredentialError("Enter a valid iCloud email and app-specific password");
  return {
    email: normalizeEmail(parsed.data.email),
    appPassword: parsed.data.appPassword,
  };
}

function imapUserCandidates(email: string): string[] {
  const localPart = email.split("@", 1)[0] ?? "";
  return [...new Set([localPart, email].filter((candidate) => candidate.length > 0))];
}

async function verifyImap(
  config: MailConfig,
  open: typeof ImapClient.open,
  candidate: number,
): Promise<void> {
  return withSpan(
    "mail.credentials.verify_imap",
    { "mail.credentials.imap_candidate": candidate },
    async (span) => {
      try {
        const client = await open(config);
        client.close();
      } catch (error) {
        annotateSpanFailure(span, error);
        throw error;
      }
    },
  );
}

async function verifySmtp(config: MailConfig, open: typeof SmtpClient.open): Promise<void> {
  return withSpan("mail.credentials.verify_smtp", {}, async (span) => {
    try {
      const client = await open(config);
      try {
        await client.authenticate();
      } finally {
        await client.quit().catch(() => undefined);
        client.close();
      }
    } catch (error) {
      annotateSpanFailure(span, error);
      throw error;
    }
  });
}

export async function verifyMailCredentials(
  env: AppEnv,
  input: unknown,
  scopesOrDependencies: readonly string[] | CredentialVerificationDependencies = MAIL_SCOPES,
  dependencyOverrides: CredentialVerificationDependencies = {},
): Promise<MailCredentials> {
  const submission = normalizeSubmission(input);
  const scopes: readonly string[] = Array.isArray(scopesOrDependencies) ? scopesOrDependencies : MAIL_SCOPES;
  const dependencies: CredentialVerificationDependencies = Array.isArray(scopesOrDependencies)
    ? dependencyOverrides
    : scopesOrDependencies as CredentialVerificationDependencies;
  const mailReadRequested = scopes.includes("mail.read");
  const mailWriteRequested = scopes.includes("mail.write");
  const mailRequested = mailReadRequested || mailWriteRequested;
  const calendarRequested = scopes.some((scope) => (CALENDAR_SCOPES as readonly string[]).includes(scope));
  const contactsRequested = scopes.some((scope) => (CONTACT_SCOPES as readonly string[]).includes(scope));
  if (!mailRequested && !calendarRequested && !contactsRequested) {
    throw new MailCredentialError("Select at least one supported iCloud permission");
  }
  const imapOpen = dependencies.imapOpen ?? ImapClient.open;
  const smtpOpen = dependencies.smtpOpen ?? SmtpClient.open;
  const davVerify = dependencies.davVerify ?? ((config: MailConfig, service: DavService) => (
    new DavClient(config, ICLOUD_DAV_CONFIG).verifyService(service)
  ));
  let verifiedConfig = icloudMailConfig({
    email: submission.email,
    imapUser: imapUserCandidates(submission.email)[0] ?? submission.email,
    appPassword: submission.appPassword,
  });

  if (mailRequested) {
    let imapVerified = false;
    let lastImapError: unknown;
    for (const [index, imapUser] of imapUserCandidates(submission.email).entries()) {
      const config = icloudMailConfig({
        email: submission.email,
        imapUser,
        appPassword: submission.appPassword,
      });
      try {
        await verifyImap(config, imapOpen, index + 1);
        verifiedConfig = config;
        imapVerified = true;
        break;
      } catch (error) {
        lastImapError = error;
        // Apple accepts either the local part or, for some accounts, the full address.
      }
    }

    if (!imapVerified) {
      logFailure(
        "icloud_credentials_verification_failed",
        {
          service: "imap",
          operation: "login",
          candidate_count: imapUserCandidates(submission.email).length,
        },
        lastImapError ?? new Error("No IMAP username candidate was accepted"),
      );
      throw new MailCredentialError("iCloud credentials could not be verified");
    }
    if (mailWriteRequested) {
      try {
        await verifySmtp(verifiedConfig, smtpOpen);
      } catch (error) {
        logFailure(
          "icloud_credentials_verification_failed",
          { service: "smtp", operation: "authenticate" },
          error,
        );
        throw new MailCredentialError("iCloud SMTP credentials could not be verified");
      }
    }
  }

  for (const service of [
    ...(calendarRequested ? ["calendar" as const] : []),
    ...(contactsRequested ? ["contacts" as const] : []),
  ]) {
    try {
      await davVerify(verifiedConfig, service);
    } catch (error) {
      logFailure(
        "icloud_credentials_verification_failed",
        { service, operation: "discover" },
        error,
      );
      throw new MailCredentialError("iCloud DAV credentials could not be verified");
    }
  }
  return {
    email: verifiedConfig.email,
    imapUser: verifiedConfig.imapUser,
    appPassword: verifiedConfig.password,
  };
}
