export const GITHUB_URL = "https://github.com/mailboxer-dev/mailboxer";
export const ISSUES_URL = `${GITHUB_URL}/issues`;
export const SELF_HOST_URL = `${GITHUB_URL}#deploy-it-yourself`;

const linkClass = "text-ink-soft underline-offset-4 hover:text-ink hover:underline";

type SiteLang = "en" | "fr";

const SITE_TEXT = {
  en: { home: "mailboxer home", docs: "Docs", selfHost: "Host it yourself", runsAt: "This mailboxer runs at", providers: "Providers", providersPath: "/connect", support: "Support", privacy: "Privacy", terms: "Terms", legal: "Legal notice" },
  fr: { home: "Accueil mailboxer", docs: "Docs", selfHost: "L'héberger soi-même", runsAt: "Ce mailboxer tourne sur", providers: "Fournisseurs", providersPath: "/fr/connecter", support: "Support", privacy: "Confidentialité", terms: "Conditions", legal: "Mentions légales" },
} as const;

/** Logo and primary links. `onLanding` keeps in-page anchors on the landing page. */
export function SiteHeader({ onLanding = false, lang = "en" }: { onLanding?: boolean; lang?: SiteLang }) {
  const text = SITE_TEXT[lang];
  return (
    <header className="flex items-center justify-between py-6 sm:py-8">
      <a href={onLanding ? "#top" : "/"} aria-label={text.home} className="rounded-[2px]">
        <img src="/mailboxer-logo.png" alt="mailboxer" className="h-9 w-auto" />
      </a>
      <nav aria-label="Primary" className="flex items-center gap-6 text-[15px] font-medium">
        <a href="/docs" className={linkClass}>{text.docs}</a>
        <a href={onLanding ? "#self-host" : "/#self-host"} className={`hidden sm:inline ${linkClass}`}>{text.selfHost}</a>
        <a href={GITHUB_URL} target="_blank" rel="noreferrer" className={linkClass}>GitHub</a>
      </nav>
    </header>
  );
}

export function SiteFooter({ host, lang = "en" }: { host: string; lang?: SiteLang }) {
  const text = SITE_TEXT[lang];
  return (
    <footer className="flex flex-col gap-4 border-t border-ink/40 py-8 text-[14px] text-ink-soft sm:flex-row sm:items-baseline sm:justify-between">
      <p>{text.runsAt} <span className="font-mono text-ink">{host}</span>.</p>
      <nav aria-label="Legal and help" className="flex flex-wrap gap-x-5 gap-y-2">
        <a href="/docs" className={linkClass}>{text.docs}</a>
        <a href={text.providersPath} className={linkClass}>{text.providers}</a>
        <a href="/support" className={linkClass}>{text.support}</a>
        <a href="/privacy" className={linkClass}>{text.privacy}</a>
        <a href="/terms" className={linkClass}>{text.terms}</a>
        <a href="/legal" className={linkClass}>{text.legal}</a>
      </nav>
    </footer>
  );
}
