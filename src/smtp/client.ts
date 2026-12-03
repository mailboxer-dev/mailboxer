import { connect } from "cloudflare:sockets";
import {
  composeRfc822,
  dotStuffForSmtp,
  smtpRecipients,
  type ComposeInput,
  validateAddress,
} from "../mime";
import { ServerRefusedError, SocketConnection, withTimeout, type SocketLike } from "../network";
import type { MailConfig } from "../types";
import { containsAsciiControl } from "../security";
import { protocolCommandName, withSpan } from "../tracing";

const SMTP_TIMEOUT_MS = 30_000;

type SmtpTlsMode = "implicit" | "starttls";

type SmtpTransportConfig = MailConfig & {
  smtpTlsMode?: SmtpTlsMode;
  smtpUser?: string;
  smtpPassword?: string;
};

export const SMTP_SOCKET_OPTIONS = {
  secureTransport: "starttls",
  allowHalfOpen: false,
} as const;

export type SmtpConnector = (config: MailConfig) => Promise<SocketLike>;

function smtpTlsMode(config: MailConfig): SmtpTlsMode {
  const configured = (config as SmtpTransportConfig).smtpTlsMode;
  if (configured === "implicit" || configured === "starttls") return configured;
  if (configured !== undefined) throw new SmtpProtocolError("Unsupported SMTP TLS mode");
  return config.smtpPort === 465 ? "implicit" : "starttls";
}

function validateSmtpTransport(config: MailConfig, mode: SmtpTlsMode): void {
  if (mode === "implicit" && config.smtpPort !== 465) {
    throw new SmtpProtocolError("SMTP implicit TLS requires port 465");
  }
  if (mode === "starttls" && config.smtpPort !== 587 && config.smtpPort !== 2525) {
    throw new SmtpProtocolError("SMTP STARTTLS requires port 587 or 2525");
  }
}

export function smtpSocketOptions(config: MailConfig): {
  secureTransport: "on" | "starttls";
  allowHalfOpen: false;
} {
  const mode = smtpTlsMode(config);
  validateSmtpTransport(config, mode);
  return {
    secureTransport: mode === "implicit" ? "on" : "starttls",
    allowHalfOpen: false,
  };
}

async function defaultConnector(config: MailConfig): Promise<SocketLike> {
  const socket = connect(
    { hostname: config.smtpHost, port: config.smtpPort },
    smtpSocketOptions(config),
  );
  if (socket.opened) await socket.opened;
  return socket;
}

interface SmtpReply {
  code: number;
  lines: string[];
}

function base64Encode(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export class SmtpProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SmtpProtocolError";
  }
}

function smtpCredentials(config: MailConfig): { user: string; password: string } {
  const transportConfig = config as SmtpTransportConfig;
  return {
    user: transportConfig.smtpUser ?? config.email,
    password: transportConfig.smtpPassword ?? config.password,
  };
}

export class SmtpClient {
  private readonly connection: SocketConnection;
  private readonly config: MailConfig;
  private capabilities = new Set<string>();
  private authMechanisms = new Set<string>();
  private authenticated = false;

  private constructor(connection: SocketConnection, config: MailConfig) {
    this.connection = connection;
    this.config = config;
  }

  static async open(config: MailConfig, connector: SmtpConnector = defaultConnector): Promise<SmtpClient> {
    return withSpan(
      "mail.smtp.open",
      {
        "server.port": config.smtpPort,
        "mail.smtp.tls_mode": smtpTlsMode(config),
      },
      async (span) => {
        validateSmtpTransport(config, smtpTlsMode(config));
        const socket = await connector(config);
        const client = new SmtpClient(new SocketConnection(socket), config);
        try {
          const greeting = await client.readReply().catch((error: unknown) => {
            if (error instanceof Error && error.message === "Remote socket closed") {
              throw new ServerRefusedError("SMTP server closed the connection before its greeting");
            }
            throw error;
          });
          if (greeting.code === 421 || greeting.code === 554) {
            throw new ServerRefusedError(`SMTP server refused the connection with ${greeting.code}: ${greeting.lines.join(" ").slice(0, 160)}`);
          }
          client.expect(greeting, 220, "SMTP greeting");
          client.capabilities = await client.ehlo();
          span.setAttribute("mail.smtp.capability_count", client.capabilities.size);
          return client;
        } catch (error) {
          client.close();
          throw error;
        }
      },
    );
  }

  private async readReply(): Promise<SmtpReply> {
    const lines: string[] = [];
    let code: number | null = null;
    while (true) {
      const line = await withTimeout(this.connection.readLine(), SMTP_TIMEOUT_MS, "SMTP response");
      const match = line.match(/^(\d{3})([ -])(.*)$/u);
      if (!match) throw new SmtpProtocolError("Malformed SMTP response");
      const currentCode = Number(match[1]);
      if (code === null) code = currentCode;
      if (currentCode !== code) throw new SmtpProtocolError("Inconsistent SMTP response code");
      lines.push(match[3]);
      if (match[2] === " ") return { code, lines };
    }
  }

  private expect(reply: SmtpReply, expected: number, operation: string): void {
    // RFC 5321 §3.4: 251 "User not local; will forward" accepts the recipient like 250.
    if (expected === 250 && reply.code === 251) return;
    if (reply.code !== expected) throw new SmtpProtocolError(`${operation} failed with SMTP ${reply.code}`);
  }

  private async command(command: string, expected: number, safeName = protocolCommandName(command)): Promise<SmtpReply> {
    return withSpan(
      "mail.smtp.command",
      {
        "mail.smtp.command_name": safeName,
        "mail.smtp.expected_code": expected,
      },
      async (span) => {
        if (containsAsciiControl(command)) throw new SmtpProtocolError("SMTP command contains an injection character");
        await this.connection.writeText(`${command}\r\n`);
        const reply = await this.readReply();
        span.setAttribute("mail.smtp.response_code", reply.code);
        span.setAttribute("mail.smtp.response_line_count", reply.lines.length);
        this.expect(reply, expected, safeName);
        return reply;
      },
    );
  }

  private async ehlo(): Promise<Set<string>> {
    const reply = await this.command("EHLO mailboxer.invalid", 250);
    const capabilities = new Set<string>();
    const authMechanisms = new Set<string>();
    for (const line of reply.lines) {
      const tokens = line.trim().split(/\s+/u).filter(Boolean);
      const first = tokens[0]?.toUpperCase();
      if (!first) continue;
      const authMatch = line.trim().match(/^AUTH(?:=|\s+)(.+)$/iu);
      if (authMatch) {
        for (const mechanism of authMatch[1].split(/\s+/u)) {
          if (mechanism) authMechanisms.add(mechanism.toUpperCase());
        }
        capabilities.add("AUTH");
      } else {
        capabilities.add(first);
      }
    }
    this.authMechanisms = authMechanisms;
    return capabilities;
  }

  async authenticate(): Promise<void> {
    if (this.authenticated) return;
    return withSpan("mail.smtp.authenticate", {}, async (span) => {
      if (smtpTlsMode(this.config) === "starttls") {
        if (!this.capabilities.has("STARTTLS")) {
          throw new SmtpProtocolError("SMTP server does not advertise STARTTLS");
        }
        await this.command("STARTTLS", 220);
        await this.connection.startTls();
        this.capabilities = await this.ehlo();
      }

      const credentials = smtpCredentials(this.config);
      if (this.authMechanisms.has("PLAIN")) {
        const auth = base64Encode(`\u0000${credentials.user}\u0000${credentials.password}`);
        await this.command(`AUTH PLAIN ${auth}`, 235);
      } else if (this.authMechanisms.has("LOGIN")) {
        await this.command("AUTH LOGIN", 334);
        await this.command(base64Encode(credentials.user), 334, "AUTH LOGIN");
        await this.command(base64Encode(credentials.password), 235, "AUTH LOGIN");
      } else {
        throw new SmtpProtocolError("SMTP server does not advertise AUTH PLAIN or AUTH LOGIN");
      }
      this.authenticated = true;
      span.setAttribute("mail.smtp.authenticated", true);
    });
  }

  async send(input: ComposeInput): Promise<{ raw: Uint8Array; messageId: string }> {
    return withSpan(
      "mail.smtp.send",
      { "mail.smtp.input_attachment_count": input.attachments?.length ?? 0 },
      async (span) => {
        const composed = composeRfc822({ ...input, from: this.config.email });
        span.setAttribute("mail.smtp.message_bytes", composed.raw.byteLength);
        await this.authenticate();

        const from = validateAddress(this.config.email);
        const recipients = smtpRecipients(input);
        span.setAttribute("mail.smtp.recipient_count", recipients.length);
        await this.command(`MAIL FROM:<${from}>`, 250);
        for (const recipient of recipients) await this.command(`RCPT TO:<${recipient}>`, 250);
        await this.command("DATA", 354);
        await this.connection.writeBytes(dotStuffForSmtp(composed.raw));
        await this.connection.writeText(".\r\n");
        const delivered = await this.readReply();
        span.setAttribute("mail.smtp.delivery_code", delivered.code);
        this.expect(delivered, 250, "SMTP message delivery");
        return composed;
      },
    );
  }

  async quit(): Promise<void> {
    try {
      await this.command("QUIT", 221);
    } catch {
      // A successful DATA response is still a delivery result if QUIT is rejected.
    }
  }

  close(): void {
    this.connection.close();
  }

  static async sendWithConfig(config: MailConfig, input: ComposeInput): Promise<{ raw: Uint8Array; messageId: string }> {
    return withSpan("mail.smtp.session", {}, async () => {
      const client = await SmtpClient.open(config);
      try {
        return await client.send(input);
      } finally {
        await client.quit();
        client.close();
      }
    });
  }
}
