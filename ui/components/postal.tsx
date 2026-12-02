import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

type CopyState = "idle" | "copied" | "error";

async function copyText(value: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch {
      // Some self-hosted HTTP origins do not expose the Clipboard API.
    }
  }

  const textarea = document.createElement("textarea");
  textarea.value = value;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  if (!copied) throw new Error("Copy failed");
}

/** A stamp-shaped copy button; the label lands as a postmark once copied. */
export function CopyStamp({
  value,
  label,
  copiedLabel = "Copied",
  variant = "solid",
  className,
}: {
  value: string;
  label: string;
  copiedLabel?: string;
  variant?: "solid" | "outline";
  className?: string;
}) {
  const [state, setState] = useState<CopyState>("idle");

  useEffect(() => {
    if (state === "idle") return;
    const timer = window.setTimeout(() => setState("idle"), 3_000);
    return () => window.clearTimeout(timer);
  }, [state]);

  return (
    <>
      <button
        type="button"
        className={cn("stamp", variant === "outline" && "stamp-outline", className)}
        data-pressed={state === "copied"}
        onClick={() => {
          void copyText(value).then(() => setState("copied"), () => setState("error"));
        }}
      >
        <span key={state} className={state === "copied" ? "stamp-land inline-block" : undefined}>
          {state === "copied" ? copiedLabel : state === "error" ? "Select and copy" : label}
        </span>
      </button>
      <span className="sr-only" aria-live="polite">
        {state === "copied" ? `${label}: copied to clipboard.` : state === "error" ? "Automatic copy failed. Select the text and copy it manually." : ""}
      </span>
    </>
  );
}

/** A small printed box holding a number, as on postal forms. Only for real sequences. */
export function NumberBox({ n, active = true, done = false }: { n: number; active?: boolean; done?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-grid size-6 shrink-0 place-content-center border font-mono text-[13px] leading-none font-bold",
        done || active ? "border-ink text-ink" : "border-rule text-ink-soft",
        done && "bg-ink text-card-light",
      )}
    >
      {n}
    </span>
  );
}

const ROUTE_TITLE = (host: string) =>
  `Your agent talks MCP to ${host}, which signs in to your own provider with your password and reaches your mail over IMAP and SMTP, your calendar over CalDAV, and your contacts over CardDAV.`;

const SERVICES = [
  { label: "Mail", protocol: "IMAP + SMTP" },
  { label: "Calendar", protocol: "CalDAV" },
  { label: "Contacts", protocol: "CardDAV" },
];

/**
 * The pneumatic route: the agent's request runs down one tube to this
 * mailboxer, which branches to the person's own services. A capsule runs the
 * route to each service in turn (skipped under reduced motion). The capsules
 * animate a stroke dash from a stylesheet class, because the CSP forbids
 * inline style attributes.
 */
export function TubeRoute({ host, className }: { host: string; className?: string }) {
  const branches = SERVICES.map((service, index) => ({ ...service, y: 36 + index * 64 }));
  const branchPath = (y: number) => `C420 100 440 ${y} 520 ${y} H600`;
  return (
    <svg viewBox="0 0 760 196" role="img" aria-labelledby="tube-route-title" className={cn("h-auto w-full text-ink", className)}>
      <title id="tube-route-title">{ROUTE_TITLE(host)}</title>
      <g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        <path d="M40 100H340" strokeWidth="6" />
        <path d="M40 100H340" strokeWidth="2" stroke="var(--card-light)" strokeDasharray="1 11" />
        {branches.map((branch) => (
          <path key={branch.label} d={`M340 100 ${branchPath(branch.y)}`} strokeWidth="3" />
        ))}
      </g>
      <g fill="none" stroke="var(--stamp)" strokeWidth="6" strokeLinecap="round" className="motion-reduce:hidden" aria-hidden="true">
        {branches.map((branch, index) => (
          <path key={branch.label} d={`M40 100H340 ${branchPath(branch.y)}`} pathLength={100} className={`tube-capsule tube-capsule-${index + 1}`} />
        ))}
      </g>
      <text x={190} y={86} textAnchor="middle" className="fill-[var(--ink-soft)] font-sans text-[13px]">MCP, one sign-in</text>
      {[{ x: 40, label: "Your agent", sub: "ChatGPT, Claude, Codex" }, { x: 340, label: "mailboxer", sub: host }].map((station) => (
        <g key={station.label}>
          <circle cx={station.x} cy={100} r={13} fill="var(--card-light)" stroke="currentColor" strokeWidth="3" />
          <circle cx={station.x} cy={100} r={5} fill="currentColor" />
          <text x={station.x} y={136} textAnchor={station.x < 100 ? "start" : "middle"} dx={station.x < 100 ? -12 : 0} className="fill-current font-sans text-[15px] font-semibold">{station.label}</text>
          <text x={station.x} y={155} textAnchor={station.x < 100 ? "start" : "middle"} dx={station.x < 100 ? -12 : 0} className="fill-[var(--ink-soft)] font-mono text-[12.5px]">{station.sub}</text>
        </g>
      ))}
      {branches.map((branch) => (
        <g key={branch.label}>
          <circle cx={600} cy={branch.y} r={8} fill="var(--card-light)" stroke="currentColor" strokeWidth="2.5" />
          <text x={618} y={branch.y} className="fill-current font-sans text-[15px] font-semibold">{branch.label}</text>
          <text x={618} y={branch.y + 17} className="fill-[var(--ink-soft)] font-sans text-[13px]">{branch.protocol}</text>
        </g>
      ))}
    </svg>
  );
}

/** The same route, run down the card for narrow screens. */
export function TubeRouteVertical({ host, className }: { host: string; className?: string }) {
  const branches = SERVICES.map((service, index) => ({ ...service, x: 40 + index * 120 }));
  const branchPath = (x: number) => `V176 C40 214 ${x} 212 ${x} 250 V262`;
  const anchor = (x: number) => (x === 40 ? "start" : x === 280 ? "end" : "middle");
  const shift = (x: number) => (x === 40 ? -10 : x === 280 ? 10 : 0);
  return (
    <svg viewBox="0 0 320 312" role="img" aria-labelledby="tube-route-vertical-title" className={cn("h-auto w-full text-ink", className)}>
      <title id="tube-route-vertical-title">{ROUTE_TITLE(host)}</title>
      <g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        <path d="M40 24V136" strokeWidth="6" />
        <path d="M40 24V136" strokeWidth="2" stroke="var(--card-light)" strokeDasharray="1 11" />
        {branches.map((branch) => (
          <path key={branch.label} d={`M40 136 ${branchPath(branch.x)}`} strokeWidth="3" />
        ))}
      </g>
      <g fill="none" stroke="var(--stamp)" strokeWidth="6" strokeLinecap="round" className="motion-reduce:hidden" aria-hidden="true">
        {branches.map((branch, index) => (
          <path key={branch.label} d={`M40 24V136 ${branchPath(branch.x)}`} pathLength={100} className={`tube-capsule tube-capsule-${index + 1}`} />
        ))}
      </g>
      <text x={66} y={86} className="fill-[var(--ink-soft)] font-sans text-[13px]">MCP, one sign-in</text>
      {[{ y: 24, label: "Your agent", sub: "ChatGPT, Claude, Codex" }, { y: 136, label: "mailboxer", sub: host }].map((station) => (
        <g key={station.label}>
          <circle cx={40} cy={station.y} r={13} fill="var(--card-light)" stroke="currentColor" strokeWidth="3" />
          <circle cx={40} cy={station.y} r={5} fill="currentColor" />
          <text x={66} y={station.y - 2} className="fill-current font-sans text-[15px] font-semibold">{station.label}</text>
          <text x={66} y={station.y + 16} className="fill-[var(--ink-soft)] font-mono text-[12.5px]">{station.sub}</text>
        </g>
      ))}
      {branches.map((branch) => (
        <g key={branch.label}>
          <circle cx={branch.x} cy={262} r={8} fill="var(--card-light)" stroke="currentColor" strokeWidth="2.5" />
          <text x={branch.x} y={292} textAnchor={anchor(branch.x)} dx={shift(branch.x)} className="fill-current font-sans text-[15px] font-semibold">{branch.label}</text>
          <text x={branch.x} y={309} textAnchor={anchor(branch.x)} dx={shift(branch.x)} className="fill-[var(--ink-soft)] font-sans text-[13px]">{branch.protocol}</text>
        </g>
      ))}
    </svg>
  );
}

export function currentHost(): string {
  return typeof window === "undefined" ? "this server" : window.location.host;
}
