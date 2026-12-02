/**
 * Provider setup guides: one public page per mail provider that mailboxer
 * targets, such as "Connect iCloud Mail to Claude and ChatGPT". English pages
 * live under /connect/<provider>; providers with a French audience also get a
 * French page under /fr/connecter/<provider>.
 *
 * Server names, ports, sign-in names and official help links are not repeated
 * here: they come from the discovery presets (src/discovery), so the guides
 * always say what the sign-in page actually does.
 */
import { knownProviderForAddress, type PasswordKind } from "./discovery/known-providers";
import { exactProviderSettings } from "./discovery/providers";
import type { DiscoveredTlsMode } from "./discovery/types";

export type GuideLang = "en" | "fr";

export const GUIDE_INDEX_PATHS: Readonly<Record<GuideLang, string>> = { en: "/connect", fr: "/fr/connecter" };

const ICLOUD_PASSWORD_HELP_URL = "https://support.apple.com/102654";

interface GuideCopy {
  /** Provider name as people search for it, for example "iCloud Mail". */
  name: string;
  title: string;
  description: string;
  intro: string;
  passwordSteps: readonly string[];
  notes: readonly string[];
}

interface GuideSource {
  slug: string;
  /** Any domain the provider serves; its preset supplies the server settings. */
  domain: string;
  en: GuideCopy;
  fr?: GuideCopy;
}

const GUIDES: readonly GuideSource[] = [
  {
    slug: "icloud",
    domain: "icloud.com",
    en: {
      name: "iCloud Mail",
      title: "Connect iCloud Mail to Claude and ChatGPT",
      description: "Give Claude, ChatGPT or Codex access to your iCloud Mail, Calendar and Contacts with an app-specific password, through the mailboxer MCP server.",
      intro: "Apple has no sign-in that lets other apps reach iCloud on your behalf, so assistants can't connect to it the way they connect to Gmail. mailboxer bridges the gap: it is a remote MCP server that signs in to iCloud with an app-specific password, so your agent can read, search and send mail, and manage your events, reminders and contacts.",
      passwordSteps: [
        "Sign in to account.apple.com.",
        "In Sign-In and Security, choose App-Specific Passwords.",
        "Create a new password, name it mailboxer, and copy it.",
      ],
      notes: [
        "Works with @icloud.com, @me.com and @mac.com addresses.",
        "The same app-specific password covers Mail, Calendar and Contacts.",
        "Changing your Apple Account password revokes every app-specific password. Create a new one and reconnect.",
        "If you use a custom domain with iCloud+, mailboxer may not recognize it. Enter the server settings above on the settings step.",
      ],
    },
    fr: {
      name: "iCloud Mail",
      title: "Connecter iCloud Mail à Claude et ChatGPT",
      description: "Donnez à Claude, ChatGPT ou Codex l'accès à iCloud Mail, Calendrier et Contacts avec un mot de passe pour app, grâce au serveur MCP mailboxer.",
      intro: "Apple ne propose aucune connexion qui permette à une autre app d'accéder à iCloud à votre place : les assistants ne peuvent donc pas s'y brancher comme ils le font avec Gmail. mailboxer comble ce manque. C'est un serveur MCP distant qui se connecte à iCloud avec un mot de passe pour app, pour que votre agent lise, cherche et envoie vos mails, et gère vos événements, rappels et contacts.",
      passwordSteps: [
        "Connectez-vous à account.apple.com.",
        "Dans Connexion et sécurité, choisissez Mots de passe pour app.",
        "Créez un mot de passe, nommez-le mailboxer, puis copiez-le.",
      ],
      notes: [
        "Fonctionne avec les adresses @icloud.com, @me.com et @mac.com.",
        "Le même mot de passe pour app donne accès à Mail, Calendrier et Contacts.",
        "Changer le mot de passe de votre compte Apple révoque tous les mots de passe pour app. Créez-en un nouveau et reconnectez-vous.",
        "Avec un domaine personnalisé iCloud+, mailboxer peut ne pas le reconnaître. Saisissez alors les réglages ci-dessus à l'étape des réglages.",
      ],
    },
  },
  {
    slug: "fastmail",
    domain: "fastmail.com",
    en: {
      name: "Fastmail",
      title: "Connect Fastmail to Claude and ChatGPT",
      description: "Connect your Fastmail mail, calendars and contacts to Claude, ChatGPT or Codex with a Fastmail app password, through the mailboxer MCP server.",
      intro: "Fastmail supports IMAP, CalDAV and CardDAV, so it is one of the best fits for mailboxer: with one app password your agent gets your mail, your calendars and your contacts.",
      passwordSteps: [
        "In Fastmail, open Settings, then Privacy & Security.",
        "Under App passwords, create a new app password.",
        "Give it access to mail, contacts and calendars, then copy it.",
      ],
      notes: [
        "Your normal Fastmail password won't work: Fastmail requires an app password for other apps.",
        "Basic plans don't include IMAP, calendar or contacts access.",
        "If you use your own domain at Fastmail and its settings aren't found, enter the server settings above.",
      ],
    },
  },
  {
    slug: "purelymail",
    domain: "purelymail.com",
    en: {
      name: "Purelymail",
      title: "Connect Purelymail to Claude and ChatGPT",
      description: "Connect Purelymail, including custom domains, to Claude, ChatGPT or Codex. Mail, calendars and contacts through the mailboxer MCP server.",
      intro: "Purelymail is a simple mail host that many people use for their own domain. mailboxer recognizes Purelymail addresses, and custom domains whose mail goes to Purelymail, and connects mail, calendars and contacts.",
      passwordSteps: [
        "Use your Purelymail password.",
        "If two-factor authentication is on, create an app password in your Purelymail account instead.",
        "Give the app password both the mail (IMAP/SMTP) and DAV scopes, so calendars and contacts work too.",
      ],
      notes: [
        "Custom domains are recognized from their MX record, mailserver.purelymail.com.",
        "An app password with only the mail scope connects mail, but calendars and contacts will be refused.",
      ],
    },
  },
  {
    slug: "yahoo",
    domain: "yahoo.com",
    en: {
      name: "Yahoo Mail",
      title: "Connect Yahoo Mail to Claude and ChatGPT",
      description: "Give Claude, ChatGPT or Codex access to your Yahoo Mail inbox with a Yahoo app password, through the mailboxer MCP server.",
      intro: "Yahoo Mail works with any app that speaks IMAP, as long as you use an app password. mailboxer uses it to give your agent your Yahoo inbox: reading, searching, sorting and sending.",
      passwordSteps: [
        "Open Account Security in your Yahoo account.",
        "Under External connections, choose Create app password.",
        "Name it mailboxer and copy the password.",
      ],
      notes: [
        "Your normal Yahoo password is refused by other apps. Only an app password works.",
        "Works with yahoo.com and Yahoo's country domains, such as yahoo.fr or yahoo.co.uk, and with ymail.com and rocketmail.com.",
        "mailboxer sets up Yahoo mail. Calendar and contacts aren't set up automatically for Yahoo.",
      ],
    },
  },
  {
    slug: "gmx",
    domain: "gmx.com",
    en: {
      name: "GMX",
      title: "Connect GMX Mail to Claude and ChatGPT",
      description: "Turn on IMAP in GMX and connect your GMX mailbox to Claude, ChatGPT or Codex through the mailboxer MCP server.",
      intro: "GMX includes IMAP access, but it is off until you turn it on. Do that once, and mailboxer can give your agent your GMX inbox.",
      passwordSteps: [
        "In GMX, open your email settings, then POP3 & IMAP.",
        "Turn on access via POP3 and IMAP, and save.",
        "Use your GMX password, or an app-specific password if two-factor authentication is on.",
      ],
      notes: [
        "gmx.com, gmx.us, gmx.co.uk, gmx.fr and gmx.es use imap.gmx.com. German-language addresses (gmx.net, gmx.de, gmx.at, gmx.ch) use imap.gmx.net. mailboxer picks the right one from your address.",
        "mailboxer sets up GMX mail. Calendar and contacts aren't set up automatically for GMX.",
      ],
    },
  },
  {
    slug: "zoho",
    domain: "zoho.com",
    en: {
      name: "Zoho Mail",
      title: "Connect Zoho Mail to Claude and ChatGPT",
      description: "Turn on IMAP access in Zoho Mail and connect it to Claude, ChatGPT or Codex through the mailboxer MCP server.",
      intro: "Zoho Mail offers IMAP once you turn it on in your settings. mailboxer then gives your agent your Zoho inbox, in Zoho's US or EU data center.",
      passwordSteps: [
        "In Zoho Mail, open Settings, then Mail Accounts.",
        "Under IMAP, turn on IMAP Access.",
        "Use your Zoho password, or an application-specific password if two-factor authentication is on.",
      ],
      notes: [
        "Accounts in Zoho's EU data center (zoho.eu, zohomail.eu) use imap.zoho.eu. mailboxer picks it from your address.",
        "IMAP is not included in every Zoho plan. If the password is refused, check that your plan has it.",
        "For your own domain on Zoho, enter the server settings from Zoho's IMAP help page on the settings step.",
      ],
    },
  },
  {
    slug: "orange",
    domain: "orange.fr",
    en: {
      name: "Orange Mail",
      title: "Connect Orange Mail to Claude and ChatGPT",
      description: "Connect your orange.fr or wanadoo.fr mailbox to Claude, ChatGPT or Codex through the mailboxer MCP server.",
      intro: "Orange mailboxes, including old wanadoo.fr addresses, are reachable over IMAP with your usual mailbox password. mailboxer connects yours to your agent so it can read, sort and send your Orange mail.",
      passwordSteps: [
        "Use the password of your Orange email address.",
        "No app password is needed.",
      ],
      notes: [
        "Works with orange.fr and wanadoo.fr addresses.",
        "mailboxer sets up Orange mail. Calendar and contacts aren't set up automatically for Orange.",
      ],
    },
    fr: {
      name: "Mail Orange",
      title: "Connecter sa messagerie Orange à Claude et ChatGPT",
      description: "Branchez votre boîte orange.fr ou wanadoo.fr sur Claude, ChatGPT ou Codex grâce au serveur MCP mailboxer.",
      intro: "Les boîtes Orange, y compris les anciennes adresses wanadoo.fr, sont accessibles en IMAP avec le mot de passe habituel de la messagerie. mailboxer relie la vôtre à votre agent, qui peut alors lire, trier et envoyer vos mails Orange.",
      passwordSteps: [
        "Utilisez le mot de passe de votre adresse Orange.",
        "Aucun mot de passe d'application n'est nécessaire.",
      ],
      notes: [
        "Fonctionne avec les adresses orange.fr et wanadoo.fr.",
        "mailboxer configure le mail Orange. L'agenda et les contacts Orange ne sont pas configurés automatiquement.",
      ],
    },
  },
  {
    slug: "free",
    domain: "free.fr",
    en: {
      name: "Free Mail (free.fr)",
      title: "Connect Free Mail (free.fr) to Claude and ChatGPT",
      description: "Connect your free.fr mailbox to Claude, ChatGPT or Codex through the mailboxer MCP server, with your Free mail password.",
      intro: "Mailboxes from the French ISP Free (free.fr) are reachable over IMAP. mailboxer connects yours to your agent so it can read, search and send your free.fr mail.",
      passwordSteps: [
        "Use the password of your Free email address.",
        "Sign in with your full address, including @free.fr. mailboxer does this for you.",
      ],
      notes: [
        "Some older guides use only the part before the @ as the sign-in name. Free now expects the full address.",
        "mailboxer sets up Free mail. Calendar and contacts aren't set up automatically for Free.",
      ],
    },
    fr: {
      name: "Free Mail",
      title: "Connecter sa messagerie Free à Claude et ChatGPT",
      description: "Branchez votre boîte free.fr sur Claude, ChatGPT ou Codex grâce au serveur MCP mailboxer, avec le mot de passe de votre messagerie Free.",
      intro: "Les boîtes de Free (free.fr) sont accessibles en IMAP. mailboxer relie la vôtre à votre agent, qui peut alors lire, chercher et envoyer vos mails free.fr.",
      passwordSteps: [
        "Utilisez le mot de passe de votre adresse email Free.",
        "L'identifiant est l'adresse complète, avec @free.fr. mailboxer s'en charge pour vous.",
      ],
      notes: [
        "Certains anciens tutoriels n'utilisent que la partie avant le @ comme identifiant. Free demande désormais l'adresse complète.",
        "mailboxer configure le mail Free. L'agenda et les contacts ne sont pas configurés automatiquement.",
      ],
    },
  },
  {
    slug: "sfr",
    domain: "sfr.fr",
    en: {
      name: "SFR Mail",
      title: "Connect SFR Mail to Claude and ChatGPT",
      description: "Connect your sfr.fr, neuf.fr or club-internet.fr mailbox to Claude, ChatGPT or Codex through the mailboxer MCP server.",
      intro: "SFR Mail, including neuf.fr, club-internet.fr and cegetel.net addresses, is reachable over IMAP with your mailbox password. mailboxer connects it to your agent.",
      passwordSteps: [
        "Use the password of your SFR Mail mailbox.",
        "No app password is needed.",
      ],
      notes: [
        "Works with sfr.fr, neuf.fr, club-internet.fr and cegetel.net addresses.",
        "mailboxer sets up SFR mail. Calendar and contacts aren't set up automatically for SFR.",
      ],
    },
    fr: {
      name: "SFR Mail",
      title: "Connecter sa messagerie SFR à Claude et ChatGPT",
      description: "Branchez votre boîte sfr.fr, neuf.fr ou club-internet.fr sur Claude, ChatGPT ou Codex grâce au serveur MCP mailboxer.",
      intro: "SFR Mail, y compris les adresses neuf.fr, club-internet.fr et cegetel.net, est accessible en IMAP avec le mot de passe de la boîte. mailboxer la relie à votre agent.",
      passwordSteps: [
        "Utilisez le mot de passe de votre boîte SFR Mail.",
        "Aucun mot de passe d'application n'est nécessaire.",
      ],
      notes: [
        "Fonctionne avec les adresses sfr.fr, neuf.fr, club-internet.fr et cegetel.net.",
        "mailboxer configure le mail SFR. L'agenda et les contacts ne sont pas configurés automatiquement.",
      ],
    },
  },
  {
    slug: "laposte",
    domain: "laposte.net",
    en: {
      name: "La Poste Mail (laposte.net)",
      title: "Connect La Poste Mail (laposte.net) to Claude and ChatGPT",
      description: "Connect your laposte.net mailbox to Claude, ChatGPT or Codex through the mailboxer MCP server.",
      intro: "laposte.net mailboxes are reachable over IMAP with your mailbox password. mailboxer connects yours to your agent so it can read, search and send your laposte.net mail.",
      passwordSteps: [
        "Use the password of your laposte.net address.",
        "The sign-in name is the part before @laposte.net. mailboxer does this for you.",
      ],
      notes: [
        "mailboxer sets up laposte.net mail. Calendar and contacts aren't set up automatically for La Poste.",
      ],
    },
    fr: {
      name: "La Poste Mail",
      title: "Connecter sa messagerie laposte.net à Claude et ChatGPT",
      description: "Branchez votre boîte laposte.net sur Claude, ChatGPT ou Codex grâce au serveur MCP mailboxer.",
      intro: "Les boîtes laposte.net sont accessibles en IMAP avec le mot de passe de la messagerie. mailboxer relie la vôtre à votre agent, qui peut alors lire, chercher et envoyer vos mails laposte.net.",
      passwordSteps: [
        "Utilisez le mot de passe de votre adresse laposte.net.",
        "L'identifiant est la partie avant @laposte.net. mailboxer s'en charge pour vous.",
      ],
      notes: [
        "mailboxer configure le mail laposte.net. L'agenda et les contacts ne sont pas configurés automatiquement.",
      ],
    },
  },
];

export type GuideSecurity = "ssl" | "starttls";
export type GuideSignIn = "address" | "local-part";

export interface GuideServer {
  service: "IMAP" | "SMTP" | "CalDAV" | "CardDAV";
  host: string;
  port?: number;
  security?: GuideSecurity;
  signIn?: GuideSignIn;
}

export interface GuideProvider {
  slug: string;
  name: string;
  intro: string;
  passwordKind: PasswordKind;
  passwordSteps: readonly string[];
  helpUrl: string;
  notes: readonly string[];
  /** Whether calendar and contacts are set up automatically too. */
  davPreset: boolean;
  servers: readonly GuideServer[];
}

export interface GuideLink {
  path: string;
  name: string;
}

/**
 * A provider guide (with `provider`) or the list of guides for a language
 * (without). Static HTML, like the documentation pages.
 */
export interface GuidePageModel {
  version: 1;
  kind: "guide";
  lang: GuideLang;
  path: string;
  title: string;
  description: string;
  origin: string;
  mcpUrl: string;
  provider?: GuideProvider;
  /** Same page in the other language, when there is one. */
  alternate?: { lang: GuideLang; path: string };
  /** Every provider guide in this page's language. */
  guides: readonly GuideLink[];
}

export function guidePath(slug: string, lang: GuideLang): string {
  return `${GUIDE_INDEX_PATHS[lang]}/${slug}`;
}

const security = (mode: DiscoveredTlsMode): GuideSecurity => (mode === "implicit" ? "ssl" : "starttls");

/** Server settings and password help from the same presets the sign-in page uses. */
function providerFacts(domain: string): Pick<GuideProvider, "servers" | "helpUrl" | "passwordKind" | "davPreset"> {
  const sample = `name@${domain}`;
  const known = knownProviderForAddress(sample);
  const exact = exactProviderSettings(sample);
  const servers: GuideServer[] = [];
  if (exact?.mail) {
    const { mail } = exact;
    const signIn = (user: string): GuideSignIn => (user === sample ? "address" : "local-part");
    servers.push(
      { service: "IMAP", host: mail.imapHost, port: mail.imapPort, security: security(mail.imapTlsMode), signIn: signIn(mail.imapUser) },
      { service: "SMTP", host: mail.smtpHost, port: mail.smtpPort, security: security(mail.smtpTlsMode), signIn: signIn(mail.smtpUser) },
    );
  } else if (known?.imap && known.smtp) {
    const signIn = known.username ?? "address";
    servers.push(
      { service: "IMAP", host: known.imap.host, port: known.imap.port, security: security(known.imap.tlsMode), signIn },
      { service: "SMTP", host: known.smtp.host, port: known.smtp.port, security: security(known.smtp.tlsMode), signIn },
    );
  }
  const caldavUrl = exact?.caldavUrl ?? known?.caldavUrl;
  const carddavUrl = exact?.carddavUrl ?? known?.carddavUrl;
  if (caldavUrl) servers.push({ service: "CalDAV", host: caldavUrl });
  if (carddavUrl) servers.push({ service: "CardDAV", host: carddavUrl });
  if (servers.length === 0) throw new Error(`No preset for guide domain ${domain}`);
  return {
    servers,
    helpUrl: known?.guide.helpUrl ?? ICLOUD_PASSWORD_HELP_URL,
    passwordKind: known?.guide.kind ?? "app-password",
    davPreset: Boolean(caldavUrl || carddavUrl),
  };
}

function guidesIn(lang: GuideLang): GuideLink[] {
  return GUIDES.flatMap((guide) => {
    const copy = guide[lang];
    return copy ? [{ path: guidePath(guide.slug, lang), name: copy.name }] : [];
  });
}

const INDEX_COPY: Record<GuideLang, { title: string; description: string }> = {
  en: {
    title: "Connect your mail provider to Claude and ChatGPT",
    description: "Step-by-step guides to connect iCloud, Fastmail, Yahoo, GMX, Zoho and other mail providers to Claude, ChatGPT or Codex through the mailboxer MCP server.",
  },
  fr: {
    title: "Connecter sa messagerie à Claude et ChatGPT",
    description: "Guides pas à pas pour brancher iCloud, Orange, Free, SFR ou laposte.net sur Claude, ChatGPT ou Codex grâce au serveur MCP mailboxer.",
  },
};

/** Every guide page path, English first, for the sitemap. */
export const GUIDE_PATHS: readonly string[] = (["en", "fr"] as const).flatMap((lang) => [
  GUIDE_INDEX_PATHS[lang],
  ...guidesIn(lang).map((guide) => guide.path),
]);

/** The page in the other language, when it exists. */
export function guideAlternate(path: string): { lang: GuideLang; path: string } | undefined {
  for (const lang of ["en", "fr"] as const) {
    const other: GuideLang = lang === "en" ? "fr" : "en";
    if (path === GUIDE_INDEX_PATHS[lang]) return { lang: other, path: GUIDE_INDEX_PATHS[other] };
    const guide = GUIDES.find((candidate) => guidePath(candidate.slug, lang) === path && candidate[lang]);
    if (guide) return guide[other] ? { lang: other, path: guidePath(guide.slug, other) } : undefined;
  }
  return undefined;
}

/** The guide page for a request path, or undefined when there is none. */
export function guidePageModel(pathname: string, origin: string): GuidePageModel | undefined {
  const path = pathname.length > 1 ? pathname.replace(/\/$/u, "") : pathname;
  const base = { version: 1 as const, kind: "guide" as const, path, origin, mcpUrl: new URL("/mcp", origin).toString(), alternate: guideAlternate(path) };
  for (const lang of ["en", "fr"] as const) {
    if (path === GUIDE_INDEX_PATHS[lang]) {
      return { ...base, lang, ...INDEX_COPY[lang], guides: guidesIn(lang) };
    }
    const guide = GUIDES.find((candidate) => guidePath(candidate.slug, lang) === path);
    const copy = guide?.[lang];
    if (guide && copy) {
      return {
        ...base,
        lang,
        title: copy.title,
        description: copy.description,
        provider: {
          slug: guide.slug,
          name: copy.name,
          intro: copy.intro,
          passwordSteps: copy.passwordSteps,
          notes: copy.notes,
          ...providerFacts(guide.domain),
        },
        guides: guidesIn(lang),
      };
    }
  }
  return undefined;
}
