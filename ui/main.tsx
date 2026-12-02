import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  CalendarDays,
  Check,
  CircleAlert,
  ContactRound,
  Info,
  LockKeyhole,
  Mail,
} from "lucide-react";
import type {
  AuthPageModel,
  TlsMode,
  UiPageModel,
} from "../src/auth-ui";
import { decodeUiPageModel } from "../src/auth-ui";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { LandingPage } from "@/landing";
import "./styles.css";

const previewModel: AuthPageModel = {
  version: 1,
  kind: "account-form",
  title: "Connect mailboxer",
  clientName: "ChatGPT",
  state: "preview-state",
  target: "start",
  step: "email",
  account: {
    preset: "icloud",
    label: "Personal",
    address: "",
    services: { mail: true, calendar: true, contacts: true },
    imap: { host: "", port: "993", tlsMode: "implicit", user: "" },
    smtp: { host: "", port: "587", tlsMode: "starttls", user: "", sameCredentials: true },
    dav: { calendarUrl: "", contactsUrl: "", user: "" },
  },
};

function Hidden({ name, value }: { name: string; value: string }) {
  return <input type="hidden" name={name} value={value} />;
}

function ApplePasswordHelp({ includeWarning = false }: { includeWarning?: boolean }) {
  return (
    <>
      Use an <a href="https://support.apple.com/102654" target="_blank" rel="noreferrer" className="font-medium text-foreground underline underline-offset-4">app-specific password</a> from your Apple Account{includeWarning ? ", not your usual Apple password" : ""}.
    </>
  );
}

const STEPS = [
  { key: "email", label: "Email" },
  { key: "password", label: "Sign in" },
  { key: "config", label: "Settings" },
] as const;

function stepIndex(step: AuthPageModel["step"]): number {
  if (step === "email") return 0;
  if (step === "config") return 2;
  return 1;
}

function StepIndicator({ step }: { step: AuthPageModel["step"] }) {
  const current = stepIndex(step);
  return (
    <ol aria-label="Setup progress" className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
      {STEPS.map((item, index) => {
        const done = index < current;
        const active = index === current;
        return (
          <li key={item.key} className="flex items-center gap-2" aria-current={active ? "step" : undefined}>
            {index > 0 ? <span aria-hidden="true" className={cn("h-px w-5 sm:w-8", done || active ? "bg-primary/60" : "bg-border")} /> : null}
            <span
              aria-hidden="true"
              className={cn(
                "flex size-5 items-center justify-center rounded-full text-[11px] font-semibold",
                done && "bg-primary text-primary-foreground",
                active && "bg-primary text-primary-foreground ring-4 ring-primary/15",
                !done && !active && "border bg-card text-muted-foreground",
              )}
            >
              {done ? <Check className="size-3" strokeWidth={3} /> : index + 1}
            </span>
            <span className={cn(active ? "text-foreground" : undefined, !active && "hidden sm:inline")}>
              {item.label}
              {done ? <span className="sr-only"> (done)</span> : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function PageFrame({ page, children }: { page: AuthPageModel; children: React.ReactNode }) {
  const description = page.step === "email"
    ? "Start with the email address you want to connect."
    : page.step === "password"
      ? <>Enter the password for <span className="font-medium text-foreground">{page.account.address}</span> to connect this account.</>
      : <>Finish setting up <span className="font-medium text-foreground">{page.account.address}</span>.</>;
  const wide = page.step === "config";
  return (
    <div className="relative min-h-screen overflow-hidden">
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-gradient-to-b from-[#e6eefb] to-transparent" />
      <main className={cn("relative mx-auto flex min-h-screen w-full flex-col justify-center px-4 py-8 sm:px-6 sm:py-14", wide ? "max-w-2xl" : "max-w-xl")}>
        <header className="mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-1">
          <img src="/mailboxer-logo.png" alt="mailboxer" className="h-9 w-auto shrink-0" />
          <StepIndicator step={page.step} />
        </header>
        <Card className="gap-0 py-0 shadow-[0_18px_50px_rgba(16,33,61,0.08)] ring-foreground/[0.08]">
          <CardHeader className="gap-2 border-b px-6 pt-6 pb-5 sm:px-8 sm:pt-7 [.border-b]:pb-5">
            {page.clientName ? (
              <p className="inline-flex w-fit items-center gap-1.5 rounded-full bg-secondary px-2.5 py-1 text-xs font-medium text-secondary-foreground">
                <LockKeyhole aria-hidden="true" className="size-3" />
                Requested by {page.clientName}
              </p>
            ) : null}
            <CardTitle className="text-2xl font-semibold tracking-tight sm:text-[1.75rem]">{page.title}</CardTitle>
            <CardDescription className="text-[15px] leading-relaxed">{description}</CardDescription>
          </CardHeader>
          <CardContent className="px-6 py-6 sm:px-8 sm:py-7">
            {page.message?.kind === "error" ? (
              <Alert variant="destructive" className="mb-6 border-destructive/25 bg-destructive/[0.04] px-3.5 py-3">
                <CircleAlert aria-hidden="true" />
                <AlertTitle>We couldn't continue</AlertTitle>
                <AlertDescription>{page.message.text}</AlertDescription>
              </Alert>
            ) : page.message?.kind === "status" ? (
              <Alert className="mb-6 border-primary/20 bg-secondary/60 px-3.5 py-3">
                <Info aria-hidden="true" />
                <AlertDescription className="text-foreground">{page.message.text}</AlertDescription>
              </Alert>
            ) : null}
            {children}
          </CardContent>
        </Card>
        <p className="mt-5 px-1 text-center text-xs leading-relaxed text-balance text-muted-foreground">
          <LockKeyhole aria-hidden="true" className="mr-1.5 inline size-3.5 -translate-y-px" />
          <span>Your sign-in details are encrypted. Your email, calendars, and contacts are read only when you ask for them.</span>
        </p>
      </main>
    </div>
  );
}

function FormActions({ children }: { children: React.ReactNode }) {
  return (
    <div className="mt-7 flex flex-col-reverse gap-2 border-t pt-5 sm:flex-row sm:items-center sm:justify-between">
      {children}
    </div>
  );
}

function ServiceSwitch({
  name,
  title,
  checked,
  onChange,
  icon: Icon,
}: {
  name: string;
  title: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  icon: typeof Mail;
}) {
  const id = `service-${name}`;
  return (
    <Field orientation="horizontal" className="items-center px-4 py-3.5 transition-colors hover:bg-muted/50">
      {checked ? <Hidden name={name} value="1" /> : null}
      <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-md bg-secondary text-primary"><Icon className="size-4" /></span>
      <FieldLabel htmlFor={id} className="flex-1">{title}</FieldLabel>
      <Switch id={id} checked={checked} onCheckedChange={onChange} aria-label={title} />
    </Field>
  );
}

const SECURITY_OPTIONS = [
  { value: "implicit", label: "Encrypted from the start" },
  { value: "starttls", label: "Connect first, then encrypt" },
] as const;

function SecuritySelect({ name, value, onChange, direction }: { name: string; value: TlsMode; onChange: (value: TlsMode) => void; direction: "incoming" | "outgoing" }) {
  return (
    <Field>
      <FieldLabel>Connection security</FieldLabel>
      <Hidden name={name} value={value} />
      <Select items={SECURITY_OPTIONS} value={value} onValueChange={(next) => onChange(next as TlsMode)}>
        <SelectTrigger className="w-full" aria-label={`${direction} mail connection security`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {SECURITY_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  );
}

function AccountForm({ page }: { page: Extract<AuthPageModel, { kind: "account-form" }> }) {
  const [mail, setMail] = useState(page.account.services.mail);
  const [calendar, setCalendar] = useState(page.account.services.calendar);
  const [contacts, setContacts] = useState(page.account.services.contacts);
  const [sameSmtp, setSameSmtp] = useState(page.account.smtp.sameCredentials);
  const [imapTls, setImapTls] = useState(page.account.imap.tlsMode);
  const [smtpTls, setSmtpTls] = useState(page.account.smtp.tlsMode);
  const [appPassword, setAppPassword] = useState("");
  const [imapPassword, setImapPassword] = useState("");
  const [smtpPassword, setSmtpPassword] = useState("");
  const isCustom = page.account.preset === "custom";
  const defaultLabel = page.account.label || (isCustom ? page.account.address.split("@")[0] || "Email" : "iCloud");

  return (
    <PageFrame page={page}>
      <form method="post" action="/authorize">
        <Hidden name="authorization_state" value={page.state} />
        <Hidden name="target" value={page.target} />
        {page.step === "email" ? (
          <>
            <FieldGroup className="gap-4">
              <Field>
                <FieldLabel htmlFor="email-discovery">Email address</FieldLabel>
                <Input
                  id="email-discovery"
                  name="address"
                  type="email"
                  autoComplete="username"
                  maxLength={320}
                  defaultValue={page.account.address}
                  placeholder="you@example.com"
                  autoFocus
                  required
                />
                <FieldDescription>
                  Enter a previously connected email to sign in using its saved settings.
                </FieldDescription>
              </Field>
            </FieldGroup>
            <FormActions>
              <Button type="submit" name="decision" value="deny" variant="ghost">Cancel</Button>
              <Button type="submit" name="action" value="lookup" size="lg" className="sm:min-w-36">Continue</Button>
            </FormActions>
          </>
        ) : page.step === "password" ? (
          <>
            <Hidden name="address" value={page.account.address} />
            <FieldGroup className="gap-4">
              <Field>
                <FieldLabel htmlFor="account_password">Password</FieldLabel>
                <Input id="account_password" name="account_password" type="password" autoComplete="current-password" maxLength={256} autoFocus required />
                <FieldDescription>
                  {isCustom ? "Use the password for this email account." : <ApplePasswordHelp />}
                </FieldDescription>
                <p className="text-sm text-muted-foreground">
                  Changed your password?{" "}
                  <Button type="submit" name="action" value="new_password" variant="link" formNoValidate className="h-auto p-0 align-baseline font-medium">Use a new password</Button>
                </p>
              </Field>
            </FieldGroup>
            <FormActions>
              <Button type="submit" name="action" value="restart" variant="ghost" formNoValidate>Use a different email</Button>
              <Button type="submit" name="action" value="unlock" size="lg" className="sm:min-w-36">Connect account</Button>
            </FormActions>
          </>
        ) : page.step === "new-password" ? (
          <>
            <Hidden name="address" value={page.account.address} />
            <FieldGroup className="gap-4">
              <Field>
                <FieldLabel htmlFor="new_account_password">
                  {isCustom ? "Password" : "Apple app-specific password"}
                </FieldLabel>
                <Input
                  id="new_account_password"
                  name="new_account_password"
                  type="password"
                  autoComplete="current-password"
                  maxLength={256}
                  autoFocus
                  required
                />
                <FieldDescription>
                  {isCustom
                    ? "We'll find your provider settings and connect the available services automatically."
                    : <ApplePasswordHelp includeWarning />}
                </FieldDescription>
              </Field>
            </FieldGroup>
            <FormActions>
              <Button type="submit" name="action" value="restart" variant="ghost" formNoValidate>Use a different email</Button>
              <Button type="submit" name="action" value="discover" size="lg" className="sm:min-w-36">Continue</Button>
            </FormActions>
          </>
        ) : (
          <>
            <Hidden name="onboarding_step" value="config" />
            <Hidden name="preset" value={page.account.preset} />
            <Hidden name="address" value={page.account.address} />

            <FieldGroup className="gap-7">
              <FieldSet>
                <FieldLegend className="mb-1 text-xs font-semibold data-[variant=legend]:text-xs tracking-wider text-muted-foreground uppercase">Account</FieldLegend>
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor="label">Account name</FieldLabel>
                    <Input id="label" name="label" type="text" maxLength={80} defaultValue={defaultLabel} placeholder="Personal" required />
                  </Field>

                  {isCustom ? (
                    <>
                      <Hidden name="custom_fields_present" value="1" />
                      <div className="grid gap-4 sm:grid-cols-[1fr_7rem]">
                        <Field>
                          <FieldLabel htmlFor="imap_host">Incoming mail server</FieldLabel>
                          <Input id="imap_host" name="imap_host" maxLength={253} defaultValue={page.account.imap.host} placeholder="mail.example.com" required />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="imap_port">Port</FieldLabel>
                          <Input id="imap_port" name="imap_port" type="number" min={1} max={65535} defaultValue={page.account.imap.port} required />
                        </Field>
                      </div>
                      <SecuritySelect name="imap_tls_mode" value={imapTls} onChange={setImapTls} direction="incoming" />
                      <div className="grid gap-4 sm:grid-cols-2">
                        <Field>
                          <FieldLabel htmlFor="imap_user">Sign-in name</FieldLabel>
                          <Input id="imap_user" name="imap_user" autoComplete="username" maxLength={320} defaultValue={page.account.imap.user || page.account.address} required />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="imap_password">Password</FieldLabel>
                          <div className="flex gap-2">
                            <Input
                              id="imap_password"
                              name="imap_password"
                              type="password"
                              autoComplete="current-password"
                              maxLength={256}
                              value={imapPassword}
                              onChange={(event) => setImapPassword(event.target.value)}
                              required
                            />

                          </div>
                          <FieldDescription>
                            Use the password for this email account.
                          </FieldDescription>
                        </Field>
                      </div>
                    </>
                  ) : (
                    <Field>
                      <FieldLabel htmlFor="app_password">Apple app-specific password</FieldLabel>
                      <div className="flex gap-2">
                        <Input
                          id="app_password"
                          name="app_password"
                          type="password"
                          autoComplete="current-password"
                          maxLength={256}
                          placeholder="xxxx-xxxx-xxxx-xxxx"
                          value={appPassword}
                          onChange={(event) => setAppPassword(event.target.value)}
                          required
                        />

                      </div>
                      <FieldDescription>
                        <ApplePasswordHelp includeWarning />
                      </FieldDescription>
                    </Field>
                  )}
                </FieldGroup>
              </FieldSet>

              {isCustom ? (
                <FieldSet>
                  <FieldLegend className="mb-1 text-xs font-semibold data-[variant=legend]:text-xs tracking-wider text-muted-foreground uppercase">Outgoing mail</FieldLegend>
                  <FieldGroup>
                    <div className="grid gap-4 sm:grid-cols-[1fr_7rem]">
                      <Field>
                        <FieldLabel htmlFor="smtp_host">Outgoing mail server</FieldLabel>
                        <Input id="smtp_host" name="smtp_host" maxLength={253} defaultValue={page.account.smtp.host} placeholder="mail.example.com" required />
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="smtp_port">Port</FieldLabel>
                        <Input id="smtp_port" name="smtp_port" type="number" min={1} max={65535} defaultValue={page.account.smtp.port} required />
                      </Field>
                    </div>
                    <SecuritySelect name="smtp_tls_mode" value={smtpTls} onChange={setSmtpTls} direction="outgoing" />
                    <Field orientation="horizontal" className="rounded-lg border p-3">
                      {sameSmtp ? <Hidden name="same_smtp_credentials" value="1" /> : null}
                      <FieldContent>
                        <FieldLabel htmlFor="same-smtp">Use the same sign-in details</FieldLabel>
                        <FieldDescription>Most email providers use the same details for incoming and outgoing mail.</FieldDescription>
                      </FieldContent>
                      <Switch id="same-smtp" checked={sameSmtp} onCheckedChange={setSameSmtp} />
                    </Field>
                    {!sameSmtp ? (
                      <div className="grid gap-4 sm:grid-cols-2">
                        <Field>
                          <FieldLabel htmlFor="smtp_user">Outgoing sign-in name</FieldLabel>
                          <Input id="smtp_user" name="smtp_user" autoComplete="username" maxLength={320} defaultValue={page.account.smtp.user || page.account.address} required />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor="smtp_password">Outgoing password</FieldLabel>
                          <div className="flex gap-2">
                            <Input
                              id="smtp_password"
                              name="smtp_password"
                              type="password"
                              autoComplete="current-password"
                              maxLength={256}
                              value={smtpPassword}
                              onChange={(event) => setSmtpPassword(event.target.value)}
                              required
                            />

                          </div>
                          <FieldDescription>
                            Use the password for outgoing mail.
                          </FieldDescription>
                        </Field>
                      </div>
                    ) : null}
                  </FieldGroup>
                </FieldSet>
              ) : null}

              <FieldSet>
                <FieldLegend className="mb-1 text-xs font-semibold data-[variant=legend]:text-xs tracking-wider text-muted-foreground uppercase">What to connect</FieldLegend>
                <Hidden name="service_options_present" value="1" />
                <div className="overflow-hidden rounded-lg border bg-card">
                  <ServiceSwitch name="enable_mail" title="Mail" checked={mail} onChange={setMail} icon={Mail} />
                  <Separator />
                  <ServiceSwitch name="enable_calendar" title="Calendar" checked={calendar} onChange={setCalendar} icon={CalendarDays} />
                  <Separator />
                  <ServiceSwitch name="enable_contacts" title="Contacts" checked={contacts} onChange={setContacts} icon={ContactRound} />
                </div>
              </FieldSet>

              {isCustom && (calendar || contacts) ? (
                <FieldSet>
                  <FieldLegend className="mb-1 text-xs font-semibold data-[variant=legend]:text-xs tracking-wider text-muted-foreground uppercase">Calendar and contacts</FieldLegend>
                  <FieldGroup>
                    <Field>
                      <FieldLabel htmlFor="dav_user">Calendar and contacts sign-in name</FieldLabel>
                      <Input
                        id="dav_user"
                        name="dav_user"
                        autoComplete="username"
                        maxLength={320}
                        defaultValue={page.account.dav.user || page.account.imap.user || page.account.address}
                        required
                      />
                    </Field>
                    {calendar ? (
                      <Field>
                        <FieldLabel htmlFor="caldav_url">Calendar server address</FieldLabel>
                        <Input
                          id="caldav_url"
                          name="caldav_url"
                          type="url"
                          inputMode="url"
                          maxLength={2_048}
                          defaultValue={page.account.dav.calendarUrl}
                          placeholder="https://calendar.example.com/"
                          required
                        />
                      </Field>
                    ) : null}
                    {contacts ? (
                      <Field>
                        <FieldLabel htmlFor="carddav_url">Contacts server address</FieldLabel>
                        <Input
                          id="carddav_url"
                          name="carddav_url"
                          type="url"
                          inputMode="url"
                          maxLength={2_048}
                          defaultValue={page.account.dav.contactsUrl}
                          placeholder="https://contacts.example.com/"
                          required
                        />
                      </Field>
                    ) : null}
                    <FieldDescription>Find these addresses in your provider's calendar or contacts setup guide.</FieldDescription>
                  </FieldGroup>
                </FieldSet>
              ) : null}
            </FieldGroup>

            <FormActions>
              <Button type="submit" name="action" value="restart" variant="ghost" formNoValidate>Use a different email</Button>
              <Button type="submit" name="action" value="verify" size="lg" className="sm:min-w-36">
                Connect account
              </Button>
            </FormActions>
          </>
        )}
      </form>
    </PageFrame>
  );
}

function App({ page }: { page: UiPageModel }) {
  if (page.kind === "landing") return <LandingPage page={page} />;
  return <AccountForm page={page} />;
}

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("Missing authorization UI root");
const encodedModel = rootElement.dataset.page;
const page = encodedModel ? decodeUiPageModel(encodedModel) : previewModel;
createRoot(rootElement).render(<StrictMode><App page={page} /></StrictMode>);
