import type { DiscoveredTlsMode } from "./types";

/**
 * Settings for the largest consumer mail providers, checked against each
 * provider's own setup documentation. Discovery uses these before Autoconfig,
 * DNS SRV and the Thunderbird ISPDB, because those sources lag behind the
 * providers (for example the ISPDB still lists Yahoo's export-only IMAP host
 * and the local part as the Free.fr sign-in name).
 */

export type PasswordKind = "app-password" | "account-password" | "unsupported";

export interface PasswordGuide {
  provider: string;
  kind: PasswordKind;
  /** Short field label, for example "Yahoo app password". */
  label: string;
  /** One or two plain sentences shown under the password field. */
  text: string;
  /** Official page that explains how to create the password or why it can't work. */
  helpUrl: string;
}

interface ServerPreset {
  host: string;
  port: number;
  tlsMode: DiscoveredTlsMode;
}

export interface KnownProvider {
  id: string;
  name: string;
  domains: readonly string[];
  imap?: ServerPreset;
  smtp?: ServerPreset;
  /** Which part of the address the provider expects as the sign-in name. */
  username?: "address" | "local-part";
  caldavUrl?: string;
  carddavUrl?: string;
  guide: PasswordGuide;
}

const ssl = (host: string, port: number): ServerPreset => ({ host, port, tlsMode: "implicit" });
const starttls = (host: string, port: number): ServerPreset => ({ host, port, tlsMode: "starttls" });

const MICROSOFT_DOMAINS = [
  "outlook.com", "outlook.fr", "outlook.de", "outlook.es", "outlook.it", "outlook.be", "outlook.co.uk",
  "hotmail.com", "hotmail.fr", "hotmail.de", "hotmail.es", "hotmail.it", "hotmail.be", "hotmail.co.uk",
  "live.com", "live.fr", "live.de", "live.it", "live.be", "live.co.uk", "msn.com", "passport.com",
];

export const KNOWN_PROVIDERS: readonly KnownProvider[] = [
  {
    id: "gmail",
    name: "Gmail",
    domains: ["gmail.com", "googlemail.com"],
    imap: ssl("imap.gmail.com", 993),
    smtp: ssl("smtp.gmail.com", 465),
    username: "address",
    guide: {
      provider: "Google",
      kind: "app-password",
      label: "Google app password",
      text: "Google no longer accepts your normal password in other mail apps. Turn on 2-Step Verification, then create an app password and paste its 16 characters here.",
      helpUrl: "https://myaccount.google.com/apppasswords",
    },
  },
  {
    id: "outlook",
    name: "Outlook.com",
    domains: MICROSOFT_DOMAINS,
    guide: {
      provider: "Microsoft",
      kind: "unsupported",
      label: "Password",
      text: "Since September 2024 Outlook.com, Hotmail and Live only accept Microsoft sign-in (OAuth) from other mail apps. Passwords and app passwords are refused, so Mailboxer can't connect this account yet.",
      helpUrl: "https://support.microsoft.com/en-us/office/pop-imap-and-smtp-settings-for-outlook-com-d088b986-291d-42b8-9564-9c414e2aa040",
    },
  },
  {
    id: "yahoo",
    name: "Yahoo Mail",
    domains: [
      "yahoo.com", "yahoo.fr", "yahoo.co.uk", "yahoo.de", "yahoo.it", "yahoo.es", "yahoo.ca", "yahoo.com.au",
      "yahoo.com.br", "yahoo.co.in", "ymail.com", "rocketmail.com", "myyahoo.com",
    ],
    imap: ssl("imap.mail.yahoo.com", 993),
    smtp: ssl("smtp.mail.yahoo.com", 465),
    username: "address",
    guide: {
      provider: "Yahoo",
      kind: "app-password",
      label: "Yahoo app password",
      text: "Yahoo requires an app password. In Account Security, under External connections, choose Create app password.",
      helpUrl: "https://help.yahoo.com/kb/SLN15241.html",
    },
  },
  {
    id: "aol",
    name: "AOL Mail",
    domains: ["aol.com", "aol.fr", "aol.de", "aol.co.uk", "aim.com"],
    imap: ssl("imap.aol.com", 993),
    smtp: ssl("smtp.aol.com", 465),
    username: "address",
    guide: {
      provider: "AOL",
      kind: "app-password",
      label: "AOL app password",
      text: "AOL requires an app password. In Account Security, choose Generate app password.",
      helpUrl: "https://help.aol.com/articles/Create-and-manage-app-password",
    },
  },
  {
    id: "proton",
    name: "Proton Mail",
    domains: ["proton.me", "protonmail.com", "protonmail.ch", "pm.me"],
    guide: {
      provider: "Proton",
      kind: "unsupported",
      label: "Password",
      text: "Proton Mail only offers IMAP through Proton Mail Bridge, which runs on your own computer. Mailboxer runs online and can't reach it.",
      helpUrl: "https://proton.me/support/protonmail-bridge-clients",
    },
  },
  {
    id: "gmx-com",
    name: "GMX",
    domains: ["gmx.com", "gmx.us", "gmx.co.uk", "gmx.fr", "gmx.es"],
    imap: ssl("imap.gmx.com", 993),
    smtp: starttls("mail.gmx.com", 587),
    username: "address",
    guide: {
      provider: "GMX",
      kind: "account-password",
      label: "GMX password",
      text: "First turn on POP3 & IMAP in your GMX email settings. Use your GMX password, or an app-specific password if two-factor authentication is on.",
      helpUrl: "https://support.gmx.com/pop-imap/toggle.html",
    },
  },
  {
    id: "gmx-net",
    name: "GMX",
    domains: ["gmx.net", "gmx.de", "gmx.at", "gmx.ch"],
    imap: ssl("imap.gmx.net", 993),
    smtp: starttls("mail.gmx.net", 587),
    username: "address",
    guide: {
      provider: "GMX",
      kind: "account-password",
      label: "GMX-Passwort",
      text: "Schalten Sie zuerst POP3/IMAP in den GMX E-Mail-Einstellungen ein. Nutzen Sie Ihr GMX-Passwort oder, mit Zwei-Faktor-Authentifizierung, ein App-Passwort.",
      helpUrl: "https://hilfe.gmx.net/pop-imap/einschalten.html",
    },
  },
  {
    id: "webde",
    name: "WEB.DE",
    domains: ["web.de"],
    imap: ssl("imap.web.de", 993),
    smtp: starttls("smtp.web.de", 587),
    username: "address",
    guide: {
      provider: "WEB.DE",
      kind: "account-password",
      label: "WEB.DE-Passwort",
      text: "Schalten Sie zuerst POP3/IMAP in den WEB.DE Einstellungen ein. Nutzen Sie Ihr WEB.DE-Passwort oder, mit Zwei-Faktor-Authentifizierung, ein App-Passwort.",
      helpUrl: "https://hilfe.web.de/sicherheit/2fa/anwendungsspezifisches-passwort.html",
    },
  },
  {
    id: "t-online",
    name: "Telekom Mail",
    domains: ["t-online.de", "magenta.de"],
    imap: ssl("secureimap.t-online.de", 993),
    smtp: ssl("securesmtp.t-online.de", 465),
    username: "address",
    guide: {
      provider: "Telekom",
      kind: "app-password",
      label: "Passwort für E-Mail-Programme",
      text: "Ihr Telekom-Login-Passwort funktioniert hier nicht. Legen Sie im E-Mail Center ein eigenes Passwort für E-Mail-Programme an.",
      helpUrl: "https://www.telekom.de/hilfe/festnetz-internet-tv/e-mail/e-mail-adresse-passwoerter-und-sicherheit/passwort-fuer-e-mail-programme-vergessen-neu-einrichten",
    },
  },
  {
    id: "orange",
    name: "Orange",
    domains: ["orange.fr", "wanadoo.fr"],
    imap: ssl("imap.orange.fr", 993),
    smtp: ssl("smtp.orange.fr", 465),
    username: "address",
    guide: {
      provider: "Orange",
      kind: "account-password",
      label: "Mot de passe Orange",
      text: "Utilisez le mot de passe de votre adresse Orange.",
      helpUrl: "https://communaute.orange.fr/t5/Webmail-Orange/param%C3%A8tres-imap-et-smtp/td-p/2002496",
    },
  },
  {
    id: "free",
    name: "Free",
    domains: ["free.fr"],
    imap: ssl("imap.free.fr", 993),
    smtp: ssl("smtp.free.fr", 465),
    username: "address",
    guide: {
      provider: "Free",
      kind: "account-password",
      label: "Mot de passe Free",
      text: "Utilisez le mot de passe de votre adresse email Free. Free demande l'adresse complète comme identifiant.",
      helpUrl: "https://assistance.free.fr/articles/609",
    },
  },
  {
    id: "sfr",
    name: "SFR",
    domains: ["sfr.fr", "neuf.fr", "club-internet.fr", "cegetel.net"],
    imap: ssl("imap.sfr.fr", 993),
    smtp: ssl("smtp.sfr.fr", 465),
    username: "address",
    guide: {
      provider: "SFR",
      kind: "account-password",
      label: "Mot de passe SFR Mail",
      text: "Utilisez le mot de passe de votre boîte SFR Mail.",
      helpUrl: "https://assistance.sfr.fr/internet-et-box/email/",
    },
  },
  {
    id: "laposte",
    name: "La Poste",
    domains: ["laposte.net"],
    imap: ssl("imap.laposte.net", 993),
    smtp: ssl("smtp.laposte.net", 465),
    username: "local-part",
    guide: {
      provider: "La Poste",
      kind: "account-password",
      label: "Mot de passe laposte.net",
      text: "Utilisez le mot de passe de votre adresse laposte.net.",
      helpUrl: "https://www.laposte.net/",
    },
  },
  {
    id: "zoho",
    name: "Zoho Mail",
    domains: ["zoho.com", "zohomail.com"],
    imap: ssl("imap.zoho.com", 993),
    smtp: ssl("smtp.zoho.com", 465),
    username: "address",
    guide: {
      provider: "Zoho",
      kind: "account-password",
      label: "Zoho password",
      text: "First turn on IMAP Access in Settings, Mail Accounts. If two-factor authentication is on, use an application-specific password.",
      helpUrl: "https://www.zoho.com/mail/help/imap-access.html",
    },
  },
  {
    id: "zoho-eu",
    name: "Zoho Mail",
    domains: ["zoho.eu", "zohomail.eu"],
    imap: ssl("imap.zoho.eu", 993),
    smtp: ssl("smtp.zoho.eu", 465),
    username: "address",
    guide: {
      provider: "Zoho",
      kind: "account-password",
      label: "Zoho password",
      text: "First turn on IMAP Access in Settings, Mail Accounts. If two-factor authentication is on, use an application-specific password.",
      helpUrl: "https://www.zoho.com/mail/help/imap-access.html",
    },
  },
  {
    id: "fastmail",
    name: "Fastmail",
    domains: ["fastmail.com", "fastmail.fm", "fastmail.net", "fastmail.org", "fastmail.to", "messagingengine.com"],
    imap: ssl("imap.fastmail.com", 993),
    smtp: ssl("smtp.fastmail.com", 465),
    username: "address",
    caldavUrl: "https://caldav.fastmail.com/",
    carddavUrl: "https://carddav.fastmail.com/",
    guide: {
      provider: "Fastmail",
      kind: "app-password",
      label: "Fastmail app password",
      text: "Fastmail requires an app password; your normal password won't work. Basic plans don't include IMAP, calendar or contacts access.",
      helpUrl: "https://www.fastmail.help/hc/en-us/articles/360058752854-App-passwords",
    },
  },
  {
    id: "yandex",
    name: "Yandex Mail",
    domains: ["yandex.com", "yandex.ru", "ya.ru", "yandex.by", "yandex.kz", "yandex.ua"],
    imap: ssl("imap.yandex.com", 993),
    smtp: ssl("smtp.yandex.com", 465),
    username: "address",
    guide: {
      provider: "Yandex",
      kind: "app-password",
      label: "Yandex app password",
      text: "In Mail settings, Email clients, turn on IMAP and \"App passwords and OAuth tokens\". Then create a Mail app password in Yandex ID.",
      helpUrl: "https://yandex.com/support/id/en/authorization/app-passwords",
    },
  },
  {
    id: "mailru",
    name: "Mail.ru",
    domains: ["mail.ru", "inbox.ru", "list.ru", "bk.ru", "internet.ru"],
    imap: ssl("imap.mail.ru", 993),
    smtp: ssl("smtp.mail.ru", 465),
    username: "address",
    guide: {
      provider: "Mail.ru",
      kind: "app-password",
      label: "Mail.ru app password",
      text: "Mail.ru requires a password for external apps: Settings, All settings, Security, Passwords for external applications.",
      helpUrl: "https://help.mail.ru/mail/security/protection/external",
    },
  },
  {
    id: "qq",
    name: "QQ Mail",
    domains: ["qq.com", "foxmail.com", "vip.qq.com"],
    imap: ssl("imap.qq.com", 993),
    smtp: ssl("smtp.qq.com", 465),
    username: "address",
    guide: {
      provider: "QQ",
      kind: "app-password",
      label: "QQ authorization code",
      text: "QQ Mail needs an authorization code (授权码), not your QQ password. Turn on the IMAP/SMTP service in Settings, Account, then generate the code.",
      helpUrl: "https://service.mail.qq.com/detail/0/75",
    },
  },
  {
    id: "netease-163",
    name: "NetEase 163",
    domains: ["163.com", "vip.163.com"],
    imap: ssl("imap.163.com", 993),
    smtp: ssl("smtp.163.com", 465),
    username: "address",
    guide: {
      provider: "NetEase",
      kind: "app-password",
      label: "163 authorization code",
      text: "163 Mail needs an authorization code (授权码), not your login password. Turn on the IMAP/SMTP service in Settings, POP3/SMTP/IMAP, then add an authorization code.",
      helpUrl: "https://help.mail.163.com/faqDetail.do?code=d7a5dc8471cd0c0e8b4b8f4f8e49998b374173cfe9171305fa1ce630d7f67ac2cda80145a1742516",
    },
  },
  {
    id: "netease-126",
    name: "NetEase 126",
    domains: ["126.com", "yeah.net"],
    imap: ssl("imap.126.com", 993),
    smtp: ssl("smtp.126.com", 465),
    username: "address",
    guide: {
      provider: "NetEase",
      kind: "app-password",
      label: "126 authorization code",
      text: "126 Mail needs an authorization code (授权码), not your login password. Turn on the IMAP/SMTP service in Settings, POP3/SMTP/IMAP, then add an authorization code.",
      helpUrl: "https://help.mail.163.com/faqDetail.do?code=d7a5dc8471cd0c0e8b4b8f4f8e49998b374173cfe9171305fa1ce630d7f67ac2cda80145a1742516",
    },
  },
  {
    // Server settings come from the exact preset in providers.ts (also used for
    // custom domains whose MX is mailserver.purelymail.com); this entry adds the
    // password guide.
    id: "purelymail",
    name: "Purelymail",
    domains: ["purelymail.com"],
    imap: ssl("imap.purelymail.com", 993),
    smtp: ssl("smtp.purelymail.com", 465),
    username: "address",
    guide: {
      provider: "Purelymail",
      kind: "account-password",
      label: "Purelymail password",
      text: "Use your Purelymail password. With two-factor authentication, create an app password instead, and give it both the mail (IMAP/SMTP) and DAV scopes so calendar and contacts work too.",
      helpUrl: "https://support.purelymail.com/support/solutions/articles/159000437383",
    },
  },
  {
    id: "libero",
    name: "Libero Mail",
    domains: ["libero.it", "iol.it", "inwind.it", "blu.it", "giallo.it"],
    imap: ssl("imapmail.libero.it", 993),
    smtp: ssl("smtp.libero.it", 465),
    username: "address",
    guide: {
      provider: "Libero",
      kind: "account-password",
      label: "Password Libero",
      text: "Usa la password della tua casella Libero Mail.",
      helpUrl: "https://aiuto.libero.it/",
    },
  },
];

const BY_DOMAIN = new Map(KNOWN_PROVIDERS.flatMap((provider) => provider.domains.map((domain) => [domain, provider] as const)));

export function knownProviderForAddress(address: string): KnownProvider | undefined {
  const domain = address.trim().toLowerCase().split("@").at(-1) ?? "";
  return BY_DOMAIN.get(domain);
}

export function passwordGuideForAddress(address: string): PasswordGuide | undefined {
  return knownProviderForAddress(address)?.guide;
}
