export const GITHUB_URL = "https://github.com/mailboxer-dev/mailboxer";
export const ISSUES_URL = `${GITHUB_URL}/issues`;
export const SELF_HOST_URL = `${GITHUB_URL}#deploy-it-yourself`;

const linkClass = "text-ink-soft underline-offset-4 hover:text-ink hover:underline";

/** Logo and primary links. `onLanding` keeps in-page anchors on the landing page. */
export function SiteHeader({ onLanding = false }: { onLanding?: boolean }) {
  return (
    <header className="flex items-center justify-between py-6 sm:py-8">
      <a href={onLanding ? "#top" : "/"} aria-label="mailboxer home" className="rounded-[2px]">
        <img src="/mailboxer-logo.png" alt="mailboxer" className="h-9 w-auto" />
      </a>
      <nav aria-label="Primary" className="flex items-center gap-6 text-[15px] font-medium">
        <a href="/docs" className={linkClass}>Docs</a>
        <a href={onLanding ? "#self-host" : "/#self-host"} className={`hidden sm:inline ${linkClass}`}>Host it yourself</a>
        <a href={GITHUB_URL} target="_blank" rel="noreferrer" className={linkClass}>GitHub</a>
      </nav>
    </header>
  );
}

export function SiteFooter({ host }: { host: string }) {
  return (
    <footer className="flex flex-col gap-4 border-t border-ink/40 py-8 text-[14px] text-ink-soft sm:flex-row sm:items-baseline sm:justify-between">
      <p>This mailboxer runs at <span className="font-mono text-ink">{host}</span>.</p>
      <nav aria-label="Legal and help" className="flex flex-wrap gap-x-5 gap-y-2">
        <a href="/docs" className={linkClass}>Docs</a>
        <a href="/support" className={linkClass}>Support</a>
        <a href="/privacy" className={linkClass}>Privacy</a>
        <a href="/terms" className={linkClass}>Terms</a>
        <a href="/legal" className={linkClass}>Legal notice</a>
      </nav>
    </footer>
  );
}
