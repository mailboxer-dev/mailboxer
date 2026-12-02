import type { DocumentPageModel, DocumentSlug, InstanceOperator } from "../src/auth-ui";
import { Row } from "@/landing";
import { GITHUB_URL, ISSUES_URL, SELF_HOST_URL, SiteFooter, SiteHeader } from "@/site";

/** Effective date of the current privacy policy and terms. Update it whenever their text changes. */
export const LEGAL_EFFECTIVE_DATE = "December 2, 2026";

/** How long an account can go unused before its saved details are deleted. */
export const INACTIVE_ACCOUNT_MONTHS = 12;

export const DOCUMENTS: Record<DocumentSlug, { title: string; description: string }> = {
  docs: {
    title: "Documentation",
    description: "How to connect mailboxer to ChatGPT, Claude, Codex, or another MCP client, what each tool does, and how your data is handled.",
  },
  privacy: {
    title: "Privacy policy",
    description: "What mailboxer stores, what it never keeps, who it shares data with, and how to delete your account.",
  },
  terms: {
    title: "Terms of service",
    description: "The terms for using this mailboxer instance to connect an AI agent to your email, calendar, and contacts.",
  },
  support: {
    title: "Support",
    description: "How to get help with mailboxer, report a problem, or ask for your account to be deleted.",
  },
  legal: {
    title: "Legal notice",
    description: "Who publishes and hosts this mailboxer service (mentions légales).",
  },
};

const prose = "space-y-4 text-[17px] leading-7";
const list = "list-disc space-y-2 pl-5 text-[17px] leading-7 marker:text-ink-soft";
const link = "font-semibold underline underline-offset-2";

function operatorLabel(operator: InstanceOperator, host: string): string {
  return operator.name ? `${operator.name}, who runs ${host}` : `the person who runs ${host}`;
}

/** How to reach the operator: an email when configured, otherwise the instance's support page. */
function Contact({ operator }: { operator: InstanceOperator }) {
  if (operator.email) return <a href={`mailto:${operator.email}`} className={`${link} font-mono`}>{operator.email}</a>;
  return <a href="/support" className={link}>the support page</a>;
}

function Typed({ children }: { children: React.ReactNode }) {
  return <span className="font-mono">{children}</span>;
}

/* ---------- Documentation ---------- */

const toolGroups: ReadonlyArray<{ service: string; scope: string; tools: ReadonlyArray<readonly [string, string, "read" | "change" | "delete" | "send"]> }> = [
  {
    service: "Account",
    scope: "any",
    tools: [
      ["get_account", "Shows which account this connection uses and which services are on. Never returns passwords or server details.", "read"],
      ["delete_account", "Deletes this connection's saved account from mailboxer and disconnects every app using it. Needs the connected address as confirmation. Your mail stays at your provider.", "delete"],
    ],
  },
  {
    service: "Mail",
    scope: "mail.read, mail.write",
    tools: [
      ["list_mailboxes", "Lists your folders, such as Inbox, Sent, and Archive.", "read"],
      ["list_messages", "Lists recent messages in a folder, newest first.", "read"],
      ["search_messages", "Searches by sender, recipient, subject, text, date, or flags.", "read"],
      ["get_message", "Reads one message, with its text and a list of attachments.", "read"],
      ["get_attachment", "Downloads one attachment from a message.", "read"],
      ["set_message_flags", "Marks messages read or unread, flagged or unflagged.", "change"],
      ["move_messages", "Moves messages to another folder.", "change"],
      ["delete_messages", "Moves messages to Trash. Removing them for good needs your explicit confirmation.", "delete"],
      ["send_email", "Sends a new message, reply, or forward from your address, with attachments.", "send"],
    ],
  },
  {
    service: "Calendar",
    scope: "calendar.read, calendar.write",
    tools: [
      ["list_calendars", "Lists your calendars and reminder lists.", "read"],
      ["list_calendar_items", "Lists events or reminders in a date range.", "read"],
      ["get_calendar_item", "Reads one event or reminder.", "read"],
      ["create_calendar_item", "Creates an event or reminder.", "change"],
      ["update_calendar_item", "Changes an event or reminder.", "change"],
      ["delete_calendar_item", "Deletes an event or reminder.", "delete"],
    ],
  },
  {
    service: "Contacts",
    scope: "contacts.read, contacts.write",
    tools: [
      ["list_address_books", "Lists your address books.", "read"],
      ["list_contacts", "Lists or searches contacts.", "read"],
      ["get_contact", "Reads one contact card.", "read"],
      ["create_contact", "Creates a contact.", "change"],
      ["update_contact", "Changes a contact.", "change"],
      ["delete_contact", "Deletes a contact.", "delete"],
    ],
  },
];

const effectLabel = { read: "Reads only", change: "Changes data", delete: "Deletes data", send: "Sends mail" } as const;

const examplePrompts = [
  ["Catch up on mail", "What needs my reply today? Summarize each thread in one line."],
  ["Find a message", "Find the flight confirmation from last week and give me the booking reference."],
  ["Plan the week", "List my meetings for next week and tell me which ones overlap."],
  ["Update the calendar", "Move my Thursday dentist appointment to 5 pm."],
  ["Write back", "Draft a reply to Sam about Friday's meeting and show it to me before sending."],
  ["Look someone up", "What is Alex Martin's phone number?"],
] as const;

function DocsContent({ page, host }: { page: DocumentPageModel; host: string }) {
  return (
    <>
      <Row id="connect" title="Connect your agent">
        <div className={prose}>
          <p>mailboxer is a remote MCP server. Add this address to your agent as a custom connector or MCP server:</p>
          <p className="tape px-4 py-3 font-mono text-[16px] leading-6 break-words select-all">{page.mcpUrl}</p>
          <ul className={list}>
            <li><span className="font-semibold">ChatGPT:</span> Settings, then Apps. Create a custom app and paste the address.</li>
            <li><span className="font-semibold">Claude:</span> Settings, then Connectors. Add a custom connector and paste the address.</li>
            <li><span className="font-semibold">Codex, Claude Code and other clients:</span> add a remote MCP server with this address. The client opens the sign-in page for you.</li>
          </ul>
          <p>The first time your agent connects, it opens a sign-in page at <Typed>{host}</Typed>. Enter your email address and choose which services to connect: mail, calendar, contacts, or all three. iCloud works out of the box. For other providers, mailboxer looks up the server settings and asks you only for what it can't find.</p>
          <p>Each connection is for one account. To connect another one, add mailboxer again under a different name with a named address, such as <Typed>{`${page.mcpUrl}/work`}</Typed>, and sign in to that account. Some apps, including Claude, refuse the same address twice.</p>
        </div>
      </Row>

      <Row id="passwords" title="Which password to use">
        <div className={prose}>
          <p>Use an app password when your provider offers one, rather than your main password. It gives mailboxer access to mail, calendar, and contacts only, and you can revoke it at any time without changing anything else.</p>
          <p>You never need an old password. To reconnect, sign in with any password that works now, such as a new app password: mailboxer checks it with your provider and replaces the one it had saved.</p>
          <ul className={list}>
            <li><span className="font-semibold">iCloud:</span> create an <a href="https://support.apple.com/102654" target="_blank" rel="noreferrer" className={link}>app-specific password</a> in your Apple Account.</li>
            <li><span className="font-semibold">Other providers:</span> look for "app passwords" in your account's security settings. Make sure IMAP access is turned on.</li>
          </ul>
          <p>The <a href="/connect" className={link}>provider guides</a> give the exact steps for Fastmail, Yahoo, GMX, Zoho, Orange, Free, SFR, laposte.net and others.</p>
        </div>
      </Row>

      <Row id="examples" title="Things to ask">
        <ul className="space-y-5">
          {examplePrompts.map(([label, prompt]) => (
            <li key={label}>
              <p className="text-[15px] font-semibold">{label}</p>
              <p className="tape mt-2 inline-block px-4 py-2 font-mono text-[16px] leading-6">{prompt}</p>
            </li>
          ))}
        </ul>
      </Row>

      <Row id="tools" title="Tools">
        <div className="space-y-10">
          <p className="text-[17px] leading-7">Your agent sees only the tools for the services you connected. Tools that change, delete, or send are marked so that your agent asks you before using them.</p>
          {toolGroups.map((group) => (
            <section key={group.service} aria-labelledby={`tools-${group.service}`}>
              <h3 id={`tools-${group.service}`} className="text-[17px] font-semibold">{group.service}</h3>
              <dl className="mt-3 divide-y divide-dashed divide-ink/40 border-y border-dashed border-ink/40">
                {group.tools.map(([name, text, effect]) => (
                  <div key={name} className="grid gap-1 py-3 sm:grid-cols-[13rem_1fr] sm:gap-4">
                    <dt className="font-mono text-[15px] leading-7 [overflow-wrap:anywhere]">{name}</dt>
                    <dd className="text-[15px] leading-6">
                      {text} <span className="text-ink-soft">{effectLabel[effect]}.</span>
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
          <p className="text-[15px] leading-6 text-ink-soft">Agents that support live updates can also subscribe to a mailbox and are told when new mail arrives, while the connection stays open.</p>
        </div>
      </Row>

      <Row id="data" title="Your data">
        <div className={prose}>
          <p>Messages, events, and contacts are fetched from your provider when your agent asks for them and passed straight back. mailboxer does not keep a copy. Your sign-in details are encrypted before they are stored. The <a href="/privacy" className={link}>privacy policy</a> has the details.</p>
          <p>To disconnect, remove the connector from your agent and revoke the app password at your provider. To delete your saved account details, use the <a href="/delete-account" className={link}>delete page</a> or ask your agent to use <span className="font-mono">delete_account</span>. Accounts unused for {INACTIVE_ACCOUNT_MONTHS} months are deleted automatically.</p>
        </div>
      </Row>

      <Row id="troubleshooting" title="If something goes wrong">
        <ul className={list}>
          <li><span className="font-semibold">The password is refused.</span> Check that you used an app password and that IMAP is turned on at your provider.</li>
          <li><span className="font-semibold">Settings were not found.</span> Your provider's help pages list the IMAP, SMTP, CalDAV, and CardDAV server names. Enter them on the settings step.</li>
          <li><span className="font-semibold">Your agent says it needs to sign in again.</span> Sign-ins expire after 30 days without use. Reconnect from your agent's settings.</li>
        </ul>
      </Row>

      <Row id="self-host" title="Host it yourself">
        <p className="text-[17px] leading-7">The source code is open and deploys to your own Cloudflare account in a few clicks, so your password is stored only on infrastructure you control. <a href={SELF_HOST_URL} target="_blank" rel="noreferrer" className={link}>Read the self-hosting guide</a>.</p>
      </Row>
    </>
  );
}

/* ---------- Privacy policy ---------- */

function PrivacyContent({ page, host }: { page: DocumentPageModel; host: string }) {
  const who = operatorLabel(page.operator, host);
  return (
    <>
      <Row title="Summary">
        <ul className={list}>
          <li>mailboxer stores your email address, the server settings for your account, and the password you give it, encrypted.</li>
          <li>It does not keep copies of your messages, events, or contacts. It reads them from your provider when your agent asks and passes them back.</li>
          <li>It does not sell your data, show ads, build profiles, or use your data to train AI models.</li>
          <li>You can delete your saved details yourself at any time, on the <a href="/delete-account" className={link}>delete page</a> or by asking your agent, and they are gone at once. They are also deleted automatically after {INACTIVE_ACCOUNT_MONTHS} months without use.</li>
        </ul>
      </Row>

      <Row title="Who is responsible">
        <div className={prose}>
          <p>This policy covers the mailboxer service at <Typed>{host}</Typed>. It is run by {who}, the data controller, who decides how this data is handled. You can reach them at <Contact operator={page.operator} />.</p>
          {page.operator.registration || page.operator.address ? (
            <p>{[page.operator.name, page.operator.registration, page.operator.address].filter(Boolean).join(", ")}. See the <a href="/legal" className={link}>legal notice</a>.</p>
          ) : null}
          <p>mailboxer is open-source software. Someone else's copy at another address is run by them, under their own policy.</p>
        </div>
      </Row>

      <Row title="What is stored">
        <div className={prose}>
          <p><span className="font-semibold">Your account details.</span> Your email address, a label for the account, the services you turned on, your sign-in names, server names, ports and addresses, and your password or app password. They are encrypted with AES-256-GCM before they are saved, using a key only this server holds, and stored in Cloudflare Workers KV. A separate lookup entry uses a keyed hash of your email address, not the address itself.</p>
          <p><span className="font-semibold">How long.</span> Your account details are kept while you use the service. They are deleted when you ask, or automatically after {INACTIVE_ACCOUNT_MONTHS} months without use, meaning no sign-in and no request from a connected agent. Everything issued to your agent for that account is deleted with them. The date your account was last used is stored to apply this rule.</p>
          <p><span className="font-semibold">Sign-in in progress.</span> While you sign in, the details you have entered so far are kept, encrypted, for up to 10 minutes, together with a short-lived cookie that ties the steps together.</p>
          <p><span className="font-semibold">Connections to your agent.</span> When your agent connects, it registers with this server, which stores its name and return address. Your agent receives access tokens, which expire after an hour, and a refresh token, which expires after 30 days without use. Tokens are stored as hashes.</p>
          <p><span className="font-semibold">Protection against password guessing.</span> A counter of failed sign-in attempts, keyed by a hash of the email address, is kept for 15 minutes. Sign-in requests are also limited per IP address.</p>
        </div>
      </Row>

      <Row title="What is not stored">
        <div className={prose}>
          <p>Message content, attachments, events, reminders, and contacts are read from your provider or written to it when your agent asks. They pass through this server's memory while it handles the request and are not saved. The same applies to new-mail notifications and to files your agent asks mailboxer to attach from a web address.</p>
          <p>Nothing you or your agent write in the conversation is received by mailboxer, apart from the inputs of the tools your agent calls, such as a search term or the text of an email to send.</p>
        </div>
      </Row>

      <Row title="Logs and measurements">
        <div className={prose}>
          <p>To keep the service working, each request is recorded with the type of page or tool, the result, the error type if any, the status code, and how long it took. These records do not contain message content, email addresses, or passwords. Error records can include the error message returned by your mail server.</p>
          <p>Cloudflare, which hosts the service, also processes your IP address and request details to deliver and protect it. Request logs are kept for at most 30 days. The request measurements, which hold no personal data, are kept for up to 3 months.</p>
          <p>The website uses no analytics, advertising, or tracking cookies. The home page remembers which agent tab you last chose in your browser's local storage.</p>
        </div>
      </Row>

      <Row title="Who receives your data">
        <ul className={list}>
          <li><span className="font-semibold">Your email provider.</span> mailboxer signs in to the servers you chose, on your behalf, to read and change your mail, calendars, and contacts.</li>
          <li><span className="font-semibold">The AI agent you connected.</span> It receives the results of the tools it calls, such as messages or events. What it does with them is covered by that agent's own privacy policy, for example OpenAI's for ChatGPT or Anthropic's for Claude.</li>
          <li><span className="font-semibold">Cloudflare.</span> It hosts the service and its storage, as a processor acting on the operator's instructions.</li>
          <li><span className="font-semibold">Websites your agent asks mailboxer to fetch.</span> When your agent attaches a file from a web address, that site sees a request from this server.</li>
        </ul>
        <p className="mt-4 text-[17px] leading-7">Data is not sold or shared with anyone else, except where the law requires it.</p>
      </Row>

      <Row title="Transfers outside the European Union">
        <div className={prose}>
          <p>Cloudflare, Inc. is based in the United States and runs the service on its global network, so your data can be processed outside the European Union. These transfers rely on Cloudflare's certification under the EU-U.S. Data Privacy Framework and on the European Commission's standard contractual clauses in Cloudflare's <a href="https://www.cloudflare.com/cloudflare-customer-dpa/" target="_blank" rel="noreferrer" className={link}>data processing addendum</a>.</p>
          <p>Your email provider and the AI agent you connect may also be outside the European Union. You choose them, and their own terms apply.</p>
        </div>
      </Row>

      <Row title="Why it is used">
        <p className="text-[17px] leading-7">Your details are used only to give your agent the access you asked for and to keep the service secure and working. Under the GDPR, this is necessary to provide the service you requested (Article 6(1)(b)), and logs are kept for the legitimate interest of running a secure service (Article 6(1)(f)).</p>
      </Row>

      <Row title="Your choices and rights">
        <div className={prose}>
          <ul className={list}>
            <li>Stop access at any time by removing the connector from your agent, or by revoking the app password at your provider. Revoking the password stops mailboxer immediately.</li>
            <li>Change the services or settings for your account by connecting again from your agent.</li>
            <li>Delete your saved details yourself, at once, on the <a href="/delete-account" className={link}>delete page</a>: enter your address and the password that works for it today. Your agent can also do it with the <span className="font-mono">delete_account</span> tool. Every app connected to the account loses access at the same time.</li>
            <li>Ask for a copy of your saved details in a portable format, or for them to be corrected or deleted, by contacting <Contact operator={page.operator} />. Requests are answered within one month, and deletion is done within that time.</li>
          </ul>
          <p>If you are in the European Union or the United Kingdom, you also have the right to object, to restrict processing, and to complain to your data protection authority. In France, that is the CNIL.</p>
        </div>
      </Row>

      <Row title="Security">
        <p className="text-[17px] leading-7">Connections to this server and to your provider are encrypted. Saved sign-in details are encrypted at rest. Sign-in attempts are limited to slow down password guessing. No system is perfectly secure: if a breach put your data at risk, the CNIL would be notified within 72 hours and you would be told without undue delay.</p>
      </Row>

      <Row title="Children">
        <p className="text-[17px] leading-7">mailboxer is not meant for children under 16, and does not knowingly store their data.</p>
      </Row>

      <Row title="Changes">
        <p className="text-[17px] leading-7">If this policy changes, the new version is posted on this page with a new date. Significant changes are announced on the home page beforehand. This version takes effect on {LEGAL_EFFECTIVE_DATE}.</p>
      </Row>
    </>
  );
}

/* ---------- Terms ---------- */

function TermsContent({ page, host }: { page: DocumentPageModel; host: string }) {
  const who = operatorLabel(page.operator, host);
  return (
    <>
      <Row title="The service">
        <div className={prose}>
          <p>These terms cover your use of the mailboxer service at <Typed>{host}</Typed>, run by {who}. By connecting an account, you agree to them.</p>
          <p>mailboxer lets an AI agent you choose use your own email, calendar, and contacts accounts through the Model Context Protocol. It is free and provided as is. The software is open source; the license in its repository covers the code itself.</p>
        </div>
      </Row>

      <Row title="Your account">
        <ul className={list}>
          <li>Connect only accounts that you own or are allowed to use, and follow your email provider's own terms.</li>
          <li>Prefer an app password to your main password, and keep it to yourself.</li>
          <li>You are responsible for what your agent does with the access you give it, including the messages it sends and the data it deletes. Review its actions, especially sending and deleting.</li>
        </ul>
      </Row>

      <Row title="Acceptable use">
        <p className="text-[17px] leading-7">Do not use mailboxer to send spam or unsolicited bulk mail, to commit fraud or phishing, to break the law, to get into accounts that are not yours, or to overload or attack this service or anyone else's.</p>
      </Row>

      <Row title="Availability">
        <p className="text-[17px] leading-7">The service may change, be interrupted, or stop. Features can be added or removed. If the service is going to close, a notice will be posted on the home page in advance where possible.</p>
      </Row>

      <Row title="Ending access">
        <p className="text-[17px] leading-7">You can stop at any time by removing the connector and revoking your app password, and delete your details yourself on the <a href="/delete-account" className={link}>delete page</a>. An account unused for {INACTIVE_ACCOUNT_MONTHS} months is deleted automatically. Access may be suspended for an account that breaks these terms or puts the service at risk.</p>
      </Row>

      <Row title="Warranty and liability">
        <div className={prose}>
          <p>mailboxer is provided without any warranty. To the extent the law allows, the operator is not liable for indirect or consequential losses, or for lost or changed data caused by an agent's actions. Keep your own backups of anything important.</p>
          <p>Nothing in these terms limits rights you have under consumer protection laws that cannot be waived.</p>
        </div>
      </Row>

      <Row title="Privacy">
        <p className="text-[17px] leading-7">How your data is handled is described in the <a href="/privacy" className={link}>privacy policy</a>.</p>
      </Row>

      <Row title="Changes and law">
        <p className="text-[17px] leading-7">These terms may be updated; the new version is posted on this page with a new date, and continuing to use the service means you accept it. They are governed by French law. This version takes effect on {LEGAL_EFFECTIVE_DATE}.</p>
      </Row>
    </>
  );
}

/* ---------- Legal notice ---------- */

function LegalContent({ page, host }: { page: DocumentPageModel; host: string }) {
  const operator = page.operator;
  return (
    <>
      <Row title="Publisher">
        <div className={prose}>
          {operator.name ? (
            <p>The service at <Typed>{host}</Typed> is published by <span className="font-semibold">{operator.name}</span>{operator.registration ? <>, {operator.registration}</> : null}.</p>
          ) : (
            <p>The service at <Typed>{host}</Typed> is published by the person who runs it. mailboxer is open-source software that anyone can run.</p>
          )}
          {operator.address ? <p>Registered office: {operator.address}</p> : null}
          {operator.email ? <p>Contact: <Contact operator={operator} /></p> : null}
          {operator.publicationDirector ? <p>Publication director: {operator.publicationDirector}</p> : null}
        </div>
      </Row>

      <Row title="Host">
        <p className="text-[17px] leading-7">Cloudflare, Inc., 101 Townsend Street, San Francisco, CA 94107, United States. Telephone +1 650 319 8930. <a href="https://www.cloudflare.com" target="_blank" rel="noreferrer" className={link}>cloudflare.com</a></p>
      </Row>

      <Row title="Personal data">
        <p className="text-[17px] leading-7">How personal data is handled, and how to exercise your rights, is described in the <a href="/privacy" className={link}>privacy policy</a>.</p>
      </Row>

      <Row title="Source code">
        <p className="text-[17px] leading-7">The software behind this service is open source. Its code and license are on <a href={GITHUB_URL} target="_blank" rel="noreferrer" className={link}>GitHub</a>.</p>
      </Row>
    </>
  );
}

/* ---------- Support ---------- */

function SupportContent({ page, host }: { page: DocumentPageModel; host: string }) {
  return (
    <>
      <Row title="Start here">
        <p className="text-[17px] leading-7">Most problems come from the password or the server settings. The <a href="/docs#troubleshooting" className={link}>troubleshooting notes</a> cover the usual fixes.</p>
      </Row>

      <Row title="Contact">
        <div className={prose}>
          <p>To delete your saved account, use the <a href="/delete-account" className={link}>delete page</a>: it takes effect at once.</p>
          {page.operator.email ? (
            <p>For anything else about your account at <Typed>{host}</Typed>, write to <Contact operator={page.operator} />. Please send it from the address you connected, so the request can be verified.</p>
          ) : (
            <p>For anything else about your account at <Typed>{host}</Typed>, contact the person who runs it.</p>
          )}
          <p>To report a bug or suggest an improvement to the software, <a href={ISSUES_URL} target="_blank" rel="noreferrer" className={link}>open an issue on GitHub</a>. Issues are public, so never include passwords, message content, or other private details.</p>
        </div>
      </Row>

      <Row title="Security issues">
        <p className="text-[17px] leading-7">If you find a vulnerability, report it privately rather than in a public issue{page.operator.email ? <>, by writing to <Contact operator={page.operator} /></> : null}.</p>
      </Row>
    </>
  );
}

export function DocumentPage({ page }: { page: DocumentPageModel }) {
  const host = new URL(page.origin).host;
  const isLegal = page.slug === "privacy" || page.slug === "terms";
  return (
    <div className="min-h-screen overflow-x-clip">
      <div className="mx-auto w-full max-w-[66rem] px-4 sm:px-8">
        <SiteHeader />
        <main>
          <div className="pt-6 pb-12 sm:pt-10 sm:pb-16">
            <h1 className="text-[2rem] leading-[1.1] font-bold tracking-[-0.025em] text-balance sm:text-[2.375rem]">{page.title}</h1>
            <p className="mt-4 max-w-[34rem] text-[19px] leading-8 text-ink-soft">{page.description}</p>
            {isLegal ? <p className="mt-4 text-[14px] text-ink-soft">Effective {LEGAL_EFFECTIVE_DATE}</p> : null}
          </div>
          {page.slug === "docs" ? <DocsContent page={page} host={host} /> : null}
          {page.slug === "privacy" ? <PrivacyContent page={page} host={host} /> : null}
          {page.slug === "terms" ? <TermsContent page={page} host={host} /> : null}
          {page.slug === "support" ? <SupportContent page={page} host={host} /> : null}
          {page.slug === "legal" ? <LegalContent page={page} host={host} /> : null}
        </main>
        <SiteFooter host={host} />
      </div>
    </div>
  );
}
