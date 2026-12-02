import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import type {
  AuthPageModel,
  DeleteAccountPageModel,
  NoticePageModel,
  TlsMode,
  UiPageModel,
} from "../src/auth-ui";
import { decodeUiPageModel } from "../src/auth-ui";
import { NumberBox, currentHost } from "@/components/postal";
import { DocumentPage } from "@/documents";
import { LandingPage } from "@/landing";
import { cn } from "@/lib/utils";
import "./styles.css";

const previewModel: AuthPageModel = {
  version: 1,
  kind: "account-form",
  title: "Connect your email",
  clientName: "ChatGPT",
  redirectHost: "chatgpt.com",
  scopes: ["mail.read", "mail.write", "calendar.read", "calendar.write", "contacts.read", "contacts.write"],
  state: "preview-state",
  target: "start",
  step: "email",
  account: {
    preset: "icloud",
    address: "",
    services: { mail: true, calendar: true, contacts: true },
    imap: { host: "", port: "993", tlsMode: "implicit", user: "" },
    smtp: { host: "", port: "587", tlsMode: "starttls", user: "", sameCredentials: true },
    dav: { calendarUrl: "", contactsUrl: "", user: "" },
  },
};

type FormPage = Extract<AuthPageModel, { kind: "account-form" }>;

function Hidden({ name, value }: { name: string; value: string }) {
  return <input type="hidden" name={name} value={value} />;
}

function ApplePasswordHelp({ includeWarning = false }: { includeWarning?: boolean }) {
  return (
    <>
      Use an <a href="https://support.apple.com/102654" target="_blank" rel="noreferrer" className="font-semibold text-ink underline">app-specific password</a> from your Apple Account{includeWarning ? ", not your usual Apple password" : ""}.
    </>
  );
}

type PasswordGuide = NonNullable<FormPage["account"]["passwordGuide"]>;

function PasswordHelp({ guide }: { guide: PasswordGuide }) {
  return (
    <>
      {guide.text}{" "}
      <a href={guide.helpUrl} target="_blank" rel="noreferrer" className="font-semibold text-ink underline">
        {guide.kind === "unsupported" ? "Why" : guide.kind === "app-password" ? "How to create it" : "Provider help"}
      </a>.
    </>
  );
}

/* ---------- Printed form primitives ---------- */

function FieldLabel({ htmlFor, children }: { htmlFor: string; children: React.ReactNode }) {
  return <label htmlFor={htmlFor} className="block text-[15px] font-semibold">{children}</label>;
}

function Hint({ id, children }: { id?: string; children: React.ReactNode }) {
  return <p id={id} className="mt-2 text-[14px] leading-[1.45] text-ink-soft">{children}</p>;
}

const ERROR_ID = "form-error";

function describedBy(invalid: boolean | undefined, hintId: string | undefined): string | undefined {
  return [invalid ? ERROR_ID : null, hintId].filter(Boolean).join(" ") || undefined;
}

function TextField({
  id,
  label,
  hint,
  className,
  ...input
}: React.ComponentProps<"input"> & { id: string; label: string; hint?: React.ReactNode }) {
  return (
    <div className={className}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <input
        id={id}
        className="typed-field mt-1"
        aria-describedby={describedBy(input["aria-invalid"] === true, hint ? `${id}-hint` : undefined)}
        {...input}
      />
      {hint ? <Hint id={`${id}-hint`}>{hint}</Hint> : null}
    </div>
  );
}

function PasswordField({
  id,
  name,
  label,
  hint,
  autoFocus,
  placeholder,
  invalid,
}: {
  id: string;
  name: string;
  label: string;
  hint?: React.ReactNode;
  autoFocus?: boolean;
  placeholder?: string;
  invalid?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="relative mt-1">
        <input
          id={id}
          name={name}
          type={visible ? "text" : "password"}
          autoComplete="current-password"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={256}
          placeholder={placeholder}
          autoFocus={autoFocus}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy(invalid, hint ? `${id}-hint` : undefined)}
          required
          className="typed-field pr-16"
        />
        <button
          type="button"
          className="absolute top-1/2 right-0 -translate-y-1/2 px-2 py-1 text-[14px] font-semibold text-ink underline underline-offset-4 decoration-ink/40 hover:decoration-ink"
          aria-controls={id}
          aria-pressed={visible}
          onClick={() => setVisible((value) => !value)}
        >
          {visible ? "Hide" : "Show"}
        </button>
      </div>
      {hint ? <Hint id={`${id}-hint`}>{hint}</Hint> : null}
    </div>
  );
}

function SelectField({ id, name, label, value, onChange, options, hint }: {
  hint?: React.ReactNode;
  id: string;
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<{ value: string; label: string }>;
}) {
  return (
    <div>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="relative mt-1">
        <select id={id} name={name} value={value} onChange={(event) => onChange(event.target.value)} aria-describedby={hint ? `${id}-hint` : undefined} className="typed-field appearance-none pr-8 font-mono">
          {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
        <svg aria-hidden="true" viewBox="0 0 12 8" className="pointer-events-none absolute top-1/2 right-1 h-2 w-3 -translate-y-1/2 text-ink"><path d="M1 1l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.75" /></svg>
      </div>
      {hint ? <Hint id={`${id}-hint`}>{hint}</Hint> : null}
    </div>
  );
}

function CheckRow({ id, name, label, description, checked, onChange }: {
  id: string;
  name: string;
  label: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label htmlFor={id} className="flex cursor-pointer items-start gap-3 py-2.5">
      <input id={id} name={name} value="1" type="checkbox" className="printed-check mt-0.5" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span>
        <span className="block text-[16px] font-semibold">{label}</span>
        {description ? <span className="mt-0.5 block text-[14px] leading-[1.45] text-ink-soft">{description}</span> : null}
      </span>
    </label>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="border-t border-ink/40 pt-6">
      <legend className="float-left mb-4 w-full text-[17px] font-semibold">{title}</legend>
      <div className="clear-both space-y-6">{children}</div>
    </fieldset>
  );
}

/* ---------- Frame ---------- */

const CAPABILITIES: Record<"mail" | "calendar" | "contacts", { label: string; read: string; write: string }> = {
  mail: { label: "Mail", read: "read and search your messages", write: "send, move, and delete messages" },
  calendar: { label: "Calendar", read: "read your events", write: "create, change, and delete events" },
  contacts: { label: "Contacts", read: "read your contacts", write: "add, change, and delete contacts" },
};

function Capabilities({ page }: { page: FormPage }) {
  const scopes = page.scopes ?? [];
  const rows = (Object.keys(CAPABILITIES) as Array<keyof typeof CAPABILITIES>).flatMap((service) => {
    const read = scopes.includes(`${service}.read`);
    const write = scopes.includes(`${service}.write`);
    if (!read && !write) return [];
    const capability = CAPABILITIES[service];
    return [{ service, label: capability.label, text: [read ? capability.read : null, write ? capability.write : null].filter(Boolean).join(", and ") }];
  });
  if (rows.length === 0) return null;
  return (
    <div className="mt-6">
      <p className="text-[15px] font-semibold">If you connect, {page.clientName} will be able to:</p>
      <ul className="mt-2 space-y-1.5 text-[15px] leading-6">
        {rows.map((row) => (
          <li key={row.service} className="grid grid-cols-[6.5rem_1fr] gap-2">
            <span className="font-semibold">{row.label}</span>
            <span>{row.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const STEPS = ["Email", "Password", "Settings"] as const;

function stepIndex(step: FormPage["step"]): number {
  if (step === "email") return 0;
  if (step === "config") return 2;
  return 1;
}

function StepTrail({ step }: { step: FormPage["step"] }) {
  const current = stepIndex(step);
  return (
    <ol aria-label="Sign-in steps" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[14px]">
      {STEPS.map((label, index) => (
        <li key={label} className="flex items-center gap-2" aria-current={index === current ? "step" : undefined}>
          <NumberBox n={index + 1} active={index === current} done={index < current} />
          <span className={index === current ? "font-semibold text-ink" : "text-ink-soft"}>
            {label}
            {index < current ? <span className="sr-only"> (done)</span> : null}
          </span>
        </li>
      ))}
    </ol>
  );
}

function CardShell({ wide = false, children }: { wide?: boolean; children: React.ReactNode }) {
  return (
    <div className="min-h-screen px-3 py-6 sm:px-6 sm:py-12">
      <main className={cn("mx-auto w-full", wide ? "max-w-[40rem]" : "max-w-[34rem]")}>
        <div className="mb-5 flex items-center justify-between px-1">
          <img src="/mailboxer-logo.png" alt="mailboxer" className="h-8 w-auto" />
          <span className="font-mono text-[13px] text-ink-soft">{currentHost()}</span>
        </div>
        <div className="postal-card px-3 pt-6 pb-3 sm:px-4 sm:pt-7 sm:pb-4">
          <div className="print-frame px-5 py-7 sm:px-8 sm:py-9">{children}</div>
        </div>
      </main>
    </div>
  );
}

function ClientNotice({ page }: { page: FormPage }) {
  return (
    <div className="tape -mx-1 px-4 py-3 text-[14.5px] leading-[1.5]" data-testid="client-notice">
      <p>
        <span className="font-semibold">{page.clientName}</span>
        {" is asking to use your mailbox"}
        {page.connection ? <> for the connection <span className="font-mono font-bold">{page.connection}</span></> : null}
        {". After you connect, you'll be sent to "}
        <span className="font-mono font-bold">{page.redirectHost ?? "the app"}</span>.
      </p>
      <p className="mt-1 text-ink-soft">
        Apps choose their own names. Only continue if you started this from an app you trust and that address is where you expect to go.
      </p>
    </div>
  );
}

/** Each connection serves one mailbox; a second one needs its own address. */
function AnotherAccountNote({ page }: { page: FormPage }) {
  const example = `${window.location.origin}/mcp/work`;
  return (
    <p className="mt-6 text-[14px] leading-6 text-ink-soft" data-testid="another-account">
      Each connection uses one email address. To connect another one, add mailboxer again in {page.clientName} with a
      named address such as <span className="font-mono text-ink">{example}</span>.
    </p>
  );
}

function PageFrame({ page, children }: { page: FormPage; children: React.ReactNode }) {
  const description = page.step === "email"
    ? "Enter the email address you want to connect."
    : page.step === "password"
      ? <>Enter the password for <span className="font-mono font-bold text-ink">{page.account.address}</span>. mailboxer will find its settings.</>
      : <>Check the settings for <span className="font-mono font-bold text-ink">{page.account.address}</span>.</>;
  return (
    <CardShell wide={page.step === "config"}>
      <ClientNotice page={page} />
      <div className="mt-7">
        <StepTrail step={page.step} />
      </div>
      <h1 className="mt-6 text-[2rem] leading-[1.1] font-bold tracking-[-0.025em] text-balance sm:text-[2.375rem]">{page.title}</h1>
      <p className="mt-3 text-[16.5px] leading-7 text-ink-soft">{description}</p>
      {page.step !== "config" ? <Capabilities page={page} /> : null}
      {page.message ? (
        <div
          id={ERROR_ID}
          role={page.message.kind === "error" ? "alert" : "status"}
          className={cn(
            "mt-6 border-[1.5px] px-4 py-3 text-[15px] leading-6",
            page.message.kind === "error" ? "border-correction text-correction" : "border-ink/50 text-ink",
          )}
        >
          {page.message.text}
          {page.message.kind === "error" && page.step === "config" ? " For your security, enter your password again." : null}
        </div>
      ) : null}
      <div className="mt-8">{children}</div>
    </CardShell>
  );
}

/* ---------- Submission ---------- */

const PENDING_LABEL: Record<string, string> = {
  lookup: "Looking up…",
  unlock: "Checking your account…",
  discover: "Finding your settings…",
  verify: "Checking your account…",
  delete: "Checking and deleting…",
};

/** Posts once, keeps the clicked button's value, and stamps the pending state. */
function useSubmitOnce() {
  const [pending, setPending] = useState<string | null>(null);
  const sent = useRef(false);
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    if (sent.current) {
      event.preventDefault();
      return;
    }
    sent.current = true;
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    setPending(submitter?.value ?? "verify");
  };
  return { pending, onSubmit };
}

function PrimaryStamp({ value, pending, children }: { value: string; pending: string | null; children: React.ReactNode }) {
  const isPending = pending === value;
  return (
    <button
      type="submit"
      name="action"
      value={value}
      className="stamp w-full min-h-12 text-[17px]"
      aria-disabled={pending ? true : undefined}
      data-pressed={isPending}
    >
      {isPending ? <span className="stamp-land inline-block" aria-live="polite">{PENDING_LABEL[value] ?? "Sending…"}</span> : children}
    </button>
  );
}

function Actions({ pending, primary, secondary, clientName }: {
  pending: string | null;
  primary: React.ReactNode;
  secondary?: React.ReactNode;
  clientName: string;
}) {
  return (
    <div className="mt-9">
      {primary}
      <div className="mt-4 flex flex-col items-center gap-1 text-[15px] sm:flex-row sm:justify-between">
        {secondary ?? <span />}
        <button
          type="submit"
          name="decision"
          value="deny"
          formNoValidate
          aria-disabled={pending ? true : undefined}
          className="px-1 py-1.5 text-ink-soft underline-offset-4 hover:text-ink hover:underline"
        >
          Cancel and return to {clientName}
        </button>
      </div>
    </div>
  );
}

function SecondaryAction({ value, children, pending }: { value: string; children: React.ReactNode; pending: string | null }) {
  return (
    <button
      type="submit"
      name="action"
      value={value}
      formNoValidate
      aria-disabled={pending ? true : undefined}
      className="px-1 py-1.5 font-semibold text-ink underline underline-offset-4 hover:no-underline"
    >
      {children}
    </button>
  );
}

/* ---------- Steps ---------- */

const SECURITY_OPTIONS = [
  { value: "implicit", label: "SSL/TLS" },
  { value: "starttls", label: "STARTTLS" },
] as const;

const SECURITY_HINT = "SSL/TLS encrypts from the start. STARTTLS encrypts after connecting. Your provider's help pages say which one to use.";

type FailedPart = "imap" | "smtp" | "calendar" | "contacts";

/** The server names the services it could not reach ("We couldn't connect calendar, contacts"). */
function failedParts(message: FormPage["message"]): Set<FailedPart> {
  const parts = new Set<FailedPart>();
  if (message?.kind !== "error") return parts;
  const text = message.text.toLowerCase();
  if (!text.startsWith("we couldn't connect ")) return parts;
  if (text.includes("incoming mail")) parts.add("imap");
  if (text.includes("outgoing mail")) parts.add("smtp");
  if (text.includes("calendar")) parts.add("calendar");
  if (text.includes("contacts")) parts.add("contacts");
  return parts;
}

function ServiceChecks({ mail, calendar, contacts, setMail, setCalendar, setContacts }: {
  mail: boolean;
  calendar: boolean;
  contacts: boolean;
  setMail: (value: boolean) => void;
  setCalendar: (value: boolean) => void;
  setContacts: (value: boolean) => void;
}) {
  return (
    <div className="divide-y divide-dashed divide-ink/40 border-y border-dashed border-ink/40">
      <Hidden name="service_options_present" value="1" />
      <CheckRow id="enable-mail" name="enable_mail" label="Mail" checked={mail} onChange={setMail} />
      <CheckRow id="enable-calendar" name="enable_calendar" label="Calendar" checked={calendar} onChange={setCalendar} />
      <CheckRow id="enable-contacts" name="enable_contacts" label="Contacts" checked={contacts} onChange={setContacts} />
    </div>
  );
}

const TLS_LABEL: Record<TlsMode, string> = { implicit: "SSL/TLS", starttls: "STARTTLS" };

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** What autodetection found, in one glance, so most people never open the fields. */
function DetectedSettings({ page, services, imapTls, smtpTls }: {
  page: FormPage;
  services: { mail: boolean; calendar: boolean; contacts: boolean };
  imapTls: TlsMode;
  smtpTls: TlsMode;
}) {
  const { imap, smtp, dav } = page.account;
  const rows = [
    services.mail && imap.host ? { label: "Incoming mail", value: `${imap.host}, port ${imap.port}, ${TLS_LABEL[imapTls]}` } : null,
    services.mail && smtp.host ? { label: "Outgoing mail", value: `${smtp.host}, port ${smtp.port}, ${TLS_LABEL[smtpTls]}` } : null,
    services.calendar && dav.calendarUrl ? { label: "Calendar", value: hostOf(dav.calendarUrl) } : null,
    services.contacts && dav.contactsUrl ? { label: "Contacts", value: hostOf(dav.contactsUrl) } : null,
  ].filter((row): row is { label: string; value: string } => row !== null);
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby="detected-title" className="border-t border-ink/40 pt-6">
      <h2 id="detected-title" className="text-[17px] font-semibold">Server settings</h2>
      <p className="mt-1 text-[15px] leading-6 text-ink-soft">Found automatically for {page.account.address.split("@").at(-1)}.</p>
      <dl className="mt-4 divide-y divide-dashed divide-ink/40 border-y border-dashed border-ink/40">
        {rows.map((row) => (
          <div key={row.label} className="grid gap-x-4 gap-y-0.5 py-2.5 sm:grid-cols-[8.5rem_1fr]">
            <dt className="text-[15px] font-semibold">{row.label}</dt>
            <dd className="min-w-0 font-mono text-[15px] [overflow-wrap:anywhere]">{row.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/**
 * Server fields. When they were detected they sit folded under "Advanced
 * settings"; a required field left empty unfolds them so the browser can
 * point at it.
 */
function Advanced({ folded, initiallyOpen, children }: { folded: boolean; initiallyOpen: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const details = ref.current;
    if (!details) return;
    const open = () => { details.open = true; };
    details.addEventListener("invalid", open, true);
    return () => details.removeEventListener("invalid", open, true);
  }, [folded]);
  if (!folded) return <>{children}</>;
  return (
    <details ref={ref} open={initiallyOpen || undefined} className="group -mt-3">
      <summary className="flex cursor-pointer list-none items-center gap-2 py-2 text-[15px] font-semibold underline decoration-ink/40 underline-offset-4 hover:decoration-ink [&::-webkit-details-marker]:hidden">
        <svg aria-hidden="true" viewBox="0 0 8 12" className="h-3 w-2 transition-transform group-open:rotate-90"><path d="M1 1l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.75" /></svg>
        Advanced settings
      </summary>
      <p className="mt-1 text-[14px] leading-[1.45] text-ink-soft">Change these only if your provider gives you different ones.</p>
      <div className="mt-6 space-y-9">{children}</div>
    </details>
  );
}

function AccountForm({ page }: { page: FormPage }) {
  const [mail, setMail] = useState(page.account.services.mail);
  const [calendar, setCalendar] = useState(page.account.services.calendar);
  const [contacts, setContacts] = useState(page.account.services.contacts);
  const [sameSmtp, setSameSmtp] = useState(page.account.smtp.sameCredentials);
  const [imapTls, setImapTls] = useState<TlsMode>(page.account.imap.tlsMode);
  const [smtpTls, setSmtpTls] = useState<TlsMode>(page.account.smtp.tlsMode);
  const { pending, onSubmit } = useSubmitOnce();
  const isCustom = page.account.preset === "custom";
  const guide = page.account.passwordGuide;
  const hasError = page.message?.kind === "error";
  const nothingSelected = !mail && !calendar && !contacts;
  const storedOn = <>Encrypted and stored by the mailboxer at <span className="font-mono">{currentHost()}</span>.</>;
  const services = { mail, calendar, contacts, setMail, setCalendar, setContacts };
  const failed = failedParts(page.message);
  const folded = isCustom && page.account.detected === true;
  const imapUserField = <TextField id="imap_user" label="Sign-in name" name="imap_user" autoComplete="username" maxLength={320} defaultValue={page.account.imap.user || page.account.address} required />;
  const invalid = (part: FailedPart) => failed.has(part) || undefined;

  useEffect(() => {
    if (page.step !== "config" || !hasError) return;
    document.querySelector<HTMLElement>('form [aria-invalid="true"]')?.focus();
  }, [page.step, hasError]);

  return (
    <PageFrame page={page}>
      <form method="post" action="/authorize" onSubmit={onSubmit} aria-busy={pending ? true : undefined}>
        <Hidden name="authorization_state" value={page.state} />
        <Hidden name="target" value={page.target} />
        {page.step === "email" ? (
          <>
            <TextField
              id="email-discovery"
              label="Email address"
              name="address"
              type="email"
              autoComplete="username"
              maxLength={320}
              defaultValue={page.account.address}
              placeholder="you@example.com"
              autoFocus
              required
              aria-invalid={hasError || undefined}
              hint="We'll look up your provider's settings."
            />
            <Actions pending={pending} clientName={page.clientName} primary={<PrimaryStamp value="lookup" pending={pending}>Continue</PrimaryStamp>} />
            <AnotherAccountNote page={page} />
          </>
        ) : page.step === "password" ? (
          <>
            <Hidden name="address" value={page.account.address} />
            <PasswordField
              id="new_account_password"
              name="new_account_password"
              label={isCustom ? guide?.label ?? "Password" : "Apple app-specific password"}
              placeholder={isCustom ? undefined : "xxxx-xxxx-xxxx-xxxx"}
              autoFocus
              invalid={hasError}
              hint={<>{isCustom ? guide ? <PasswordHelp guide={guide} /> : "The password you use to sign in to this email account." : <ApplePasswordHelp includeWarning />} {storedOn}</>}
            />
            <div className="mt-8">
              <p className="text-[15px] font-semibold">What to connect</p>
              <div className="mt-2">
                <ServiceChecks {...services} />
              </div>
              {nothingSelected ? <Hint>Choose at least one.</Hint> : null}
            </div>
            <Actions
              pending={pending}
              clientName={page.clientName}
              primary={<PrimaryStamp value="discover" pending={pending}>Connect account</PrimaryStamp>}
              secondary={<SecondaryAction value="restart" pending={pending}>Use a different email</SecondaryAction>}
            />
          </>
        ) : (
          <>
            <Hidden name="onboarding_step" value="config" />
            <Hidden name="preset" value={page.account.preset} />
            <Hidden name="address" value={page.account.address} />
            {page.account.detected ? <Hidden name="settings_detected" value="1" /> : null}
            <div className="space-y-9">
              <Section title="What to connect">
                <ServiceChecks {...services} />
                {nothingSelected ? <Hint>Choose at least one.</Hint> : null}
              </Section>

              <Section title="Account">
                {isCustom ? (
                  <>
                    <Hidden name="custom_fields_present" value="1" />
                    {folded ? null : imapUserField}
                    <PasswordField id="imap_password" name="imap_password" label={guide?.label ?? "Password"} invalid={hasError} hint={guide ? <><PasswordHelp guide={guide} /> {storedOn}</> : storedOn} />
                  </>
                ) : (
                  <PasswordField
                    id="app_password"
                    name="app_password"
                    label="Apple app-specific password"
                    placeholder="xxxx-xxxx-xxxx-xxxx"
                    invalid={hasError}
                    hint={<><ApplePasswordHelp includeWarning /> {storedOn}</>}
                  />
                )}
              </Section>

              {folded ? (
                <DetectedSettings page={page} services={{ mail, calendar, contacts }} imapTls={imapTls} smtpTls={smtpTls} />
              ) : null}

              <Advanced folded={folded} initiallyOpen={failed.size > 0}>
                {isCustom ? (
                  <Section title="Incoming mail">
                    {folded ? imapUserField : null}
                    <div className="grid gap-6 sm:grid-cols-[1fr_6.5rem]">
                      <TextField id="imap_host" label="Server" name="imap_host" maxLength={253} defaultValue={page.account.imap.host} placeholder="imap.example.com" aria-invalid={invalid("imap")} required autoCapitalize="none" spellCheck={false} />
                      <TextField id="imap_port" label="Port" name="imap_port" type="text" inputMode="numeric" pattern="[0-9]*" maxLength={5} defaultValue={page.account.imap.port} aria-invalid={invalid("imap")} required />
                    </div>
                    <SelectField id="imap_tls_mode" name="imap_tls_mode" label="Security" value={imapTls} onChange={(value) => setImapTls(value as TlsMode)} options={SECURITY_OPTIONS} hint={SECURITY_HINT} />
                  </Section>
                ) : null}

                {isCustom ? (
                  <Section title="Outgoing mail">
                    <div className="grid gap-6 sm:grid-cols-[1fr_6.5rem]">
                      <TextField id="smtp_host" label="Server" name="smtp_host" maxLength={253} defaultValue={page.account.smtp.host} placeholder="smtp.example.com" aria-invalid={invalid("smtp")} required autoCapitalize="none" spellCheck={false} />
                      <TextField id="smtp_port" label="Port" name="smtp_port" type="text" inputMode="numeric" pattern="[0-9]*" maxLength={5} defaultValue={page.account.smtp.port} aria-invalid={invalid("smtp")} required />
                    </div>
                    <SelectField id="smtp_tls_mode" name="smtp_tls_mode" label="Security" value={smtpTls} onChange={(value) => setSmtpTls(value as TlsMode)} options={SECURITY_OPTIONS} hint={SECURITY_HINT} />
                    <CheckRow
                      id="same-smtp"
                      name="same_smtp_credentials"
                      label="Use the same sign-in name and password"
                      description="Most providers use the same details for incoming and outgoing mail."
                      checked={sameSmtp}
                      onChange={setSameSmtp}
                    />
                    {!sameSmtp ? (
                      <>
                        <TextField id="smtp_user" label="Outgoing sign-in name" name="smtp_user" autoComplete="username" maxLength={320} defaultValue={page.account.smtp.user || page.account.address} required />
                        <PasswordField id="smtp_password" name="smtp_password" label="Outgoing password" />
                      </>
                    ) : null}
                  </Section>
                ) : null}

                {isCustom && (calendar || contacts) ? (
                  <Section title="Calendar and contacts">
                    <TextField
                      id="dav_user"
                      label="Sign-in name"
                      name="dav_user"
                      autoComplete="username"
                      maxLength={320}
                      defaultValue={page.account.dav.user || page.account.imap.user || page.account.address}
                      required
                    />
                    {calendar ? (
                      <TextField id="caldav_url" label="Calendar server address" name="caldav_url" type="url" inputMode="url" maxLength={2_048} defaultValue={page.account.dav.calendarUrl} placeholder="https://calendar.example.com/" aria-invalid={invalid("calendar")} required />
                    ) : null}
                    {contacts ? (
                      <TextField id="carddav_url" label="Contacts server address" name="carddav_url" type="url" inputMode="url" maxLength={2_048} defaultValue={page.account.dav.contactsUrl} placeholder="https://contacts.example.com/" aria-invalid={invalid("contacts")} required />
                    ) : null}
                    <Hint>Your provider's help pages list these as CalDAV and CardDAV addresses.</Hint>
                  </Section>
                ) : null}
              </Advanced>
            </div>

            <Actions
              pending={pending}
              clientName={page.clientName}
              primary={<PrimaryStamp value="verify" pending={pending}>Connect account</PrimaryStamp>}
              secondary={<SecondaryAction value="restart" pending={pending}>Use a different email</SecondaryAction>}
            />
          </>
        )}
      </form>
    </PageFrame>
  );
}

function NoticePage({ page }: { page: NoticePageModel }) {
  return (
    <CardShell>
      <h1 className="text-[2rem] leading-[1.1] font-bold tracking-[-0.025em] text-balance sm:text-[2.375rem]">{page.title}</h1>
      <p className="mt-4 text-[17px] leading-7">{page.text}</p>
      <p className="mt-6 border-t border-dashed border-ink/50 pt-5 text-[17px] leading-7 font-semibold">{page.next}</p>
    </CardShell>
  );
}

/** Self-service deletion: the current password proves ownership, checked live with the provider. */
function DeleteAccountPage({ page }: { page: DeleteAccountPageModel }) {
  const { pending, onSubmit } = useSubmitOnce();
  const hasError = page.message?.kind === "error";
  return (
    <CardShell>
      <h1 className="text-[2rem] leading-[1.1] font-bold tracking-[-0.025em] text-balance sm:text-[2.375rem]">{page.title}</h1>
      <p className="mt-3 text-[16.5px] leading-7 text-ink-soft">
        mailboxer keeps your email address, server settings and password, encrypted, so your agent can reach your mailbox.
        Enter the address and the password that works for it today to delete them. Every app connected to this address loses access right away.
      </p>
      {page.message ? (
        <div
          id={ERROR_ID}
          role={hasError ? "alert" : "status"}
          className={cn(
            "mt-6 border-[1.5px] px-4 py-3 text-[15px] leading-6",
            hasError ? "border-correction text-correction" : "border-ink/50 text-ink",
          )}
        >
          {page.message.text}
        </div>
      ) : null}
      <form method="post" action="/delete-account" onSubmit={onSubmit} aria-busy={pending ? true : undefined} className="mt-8">
        <Hidden name="delete_token" value={page.token} />
        <div className="grid gap-6">
          <TextField
            id="delete-address"
            label="Email address"
            name="address"
            type="email"
            autoComplete="username"
            maxLength={320}
            defaultValue={page.address}
            placeholder="you@example.com"
            autoFocus={!page.address}
            required
            aria-invalid={hasError || undefined}
          />
          <PasswordField
            id="delete-password"
            name="password"
            label="Current password"
            autoFocus={Boolean(page.address)}
            invalid={hasError}
            hint="mailboxer checks it with your provider and doesn't keep it. For iCloud and other providers that use app passwords, you can create a new one: the one you saved before isn't needed."
          />
        </div>
        <div className="mt-9">
          <PrimaryStamp value="delete" pending={pending}>Delete my account</PrimaryStamp>
        </div>
        <p className="mt-6 text-[14px] leading-6 text-ink-soft">
          Your mail, calendars and contacts at your provider are not touched. You can connect again later by signing in from your app.
        </p>
      </form>
    </CardShell>
  );
}

function App({ page }: { page: UiPageModel }) {
  if (page.kind === "landing") return <LandingPage page={page} />;
  if (page.kind === "notice") return <NoticePage page={page} />;
  if (page.kind === "document") return <DocumentPage page={page} />;
  if (page.kind === "delete-account") return <DeleteAccountPage page={page} />;
  // Guides are server-rendered without the client bundle.
  if (page.kind === "guide") return null;
  return <AccountForm page={page} />;
}

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("Missing authorization UI root");
const encodedModel = rootElement.dataset.page;
const page = encodedModel ? decodeUiPageModel(encodedModel) : previewModel;
const app = <StrictMode><App page={page} /></StrictMode>;
// The landing page arrives server-rendered; attach to that markup instead of replacing it.
if (page.kind === "landing" && rootElement.firstElementChild) hydrateRoot(rootElement, app);
else createRoot(rootElement).render(app);
