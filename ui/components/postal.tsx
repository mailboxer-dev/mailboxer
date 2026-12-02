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

/**
 * The pneumatic route: the agent's request runs down one tube to this
 * mailboxer, which branches to the person's own services. A capsule runs the
 * line once on load (skipped under reduced motion).
 */
export function TubeRoute({ host, className }: { host: string; className?: string }) {
  const stations = [
    { x: 40, label: "Your agent", sub: "ChatGPT, Claude, Codex" },
    { x: 340, label: "mailboxer", sub: host },
  ];
  const branches = [
    { y: 26, label: "Mail" },
    { y: 70, label: "Calendar" },
    { y: 114, label: "Contacts" },
  ];
  return (
    <svg viewBox="0 0 760 140" role="img" aria-labelledby="tube-route-title" className={cn("h-auto w-full text-ink", className)}>
      <title id="tube-route-title">{`Your agent sends each request through ${host} to your mail, calendar, and contacts, and the answer comes straight back.`}</title>
      <g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        <path d="M40 70H340" strokeWidth="6" />
        <path d="M40 70H340" strokeWidth="2" stroke="var(--card-light)" strokeDasharray="1 11" />
        {branches.map((branch) => (
          <path key={branch.label} d={`M340 70 C420 70 440 ${branch.y} 520 ${branch.y} H600`} strokeWidth="3" />
        ))}
      </g>
      <circle r="6" fill="var(--stamp)" className="tube-capsule motion-reduce:hidden" style={{ offsetPath: "path('M40 70H340')" }} />
      {stations.map((station) => (
        <g key={station.label}>
          <circle cx={station.x} cy={70} r={13} fill="var(--card-light)" stroke="currentColor" strokeWidth="3" />
          <circle cx={station.x} cy={70} r={5} fill="currentColor" />
          <text x={station.x} y={106} textAnchor={station.x < 100 ? "start" : "middle"} dx={station.x < 100 ? -12 : 0} className="fill-current font-sans text-[15px] font-semibold">{station.label}</text>
          <text x={station.x} y={124} textAnchor={station.x < 100 ? "start" : "middle"} dx={station.x < 100 ? -12 : 0} className="fill-[var(--ink-soft)] font-mono text-[12.5px]">{station.sub}</text>
        </g>
      ))}
      {branches.map((branch) => (
        <g key={branch.label}>
          <circle cx={600} cy={branch.y} r={8} fill="var(--card-light)" stroke="currentColor" strokeWidth="2.5" />
          <text x={618} y={branch.y + 5} className="fill-current font-sans text-[15px] font-semibold">{branch.label}</text>
        </g>
      ))}
    </svg>
  );
}

/** The same route, run down the card for narrow screens. */
export function TubeRouteVertical({ host, className }: { host: string; className?: string }) {
  const branches = [
    { x: 40, label: "Mail" },
    { x: 160, label: "Calendar" },
    { x: 280, label: "Contacts" },
  ];
  return (
    <svg viewBox="0 0 320 260" role="img" aria-labelledby="tube-route-vertical-title" className={cn("h-auto w-full text-ink", className)}>
      <title id="tube-route-vertical-title">{`Your agent sends each request through ${host} to your mail, calendar, and contacts, and the answer comes straight back.`}</title>
      <g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        <path d="M40 24V128" strokeWidth="6" />
        <path d="M40 24V128" strokeWidth="2" stroke="var(--card-light)" strokeDasharray="1 11" />
        {branches.map((branch) => (
          <path key={branch.label} d={`M40 128 C40 168 ${branch.x} 164 ${branch.x} 204`} strokeWidth="3" />
        ))}
      </g>
      <circle r="6" fill="var(--stamp)" className="tube-capsule motion-reduce:hidden" style={{ offsetPath: "path('M40 24V128')" }} />
      {[{ y: 24, label: "Your agent", sub: "ChatGPT, Claude, Codex" }, { y: 128, label: "mailboxer", sub: host }].map((station) => (
        <g key={station.label}>
          <circle cx={40} cy={station.y} r={13} fill="var(--card-light)" stroke="currentColor" strokeWidth="3" />
          <circle cx={40} cy={station.y} r={5} fill="currentColor" />
          <text x={66} y={station.y - 2} className="fill-current font-sans text-[15px] font-semibold">{station.label}</text>
          <text x={66} y={station.y + 16} className="fill-[var(--ink-soft)] font-mono text-[12.5px]">{station.sub}</text>
        </g>
      ))}
      {branches.map((branch) => (
        <g key={branch.label}>
          <circle cx={branch.x} cy={212} r={8} fill="var(--card-light)" stroke="currentColor" strokeWidth="2.5" />
          <text x={branch.x} y={244} textAnchor={branch.x === 40 ? "start" : branch.x === 280 ? "end" : "middle"} dx={branch.x === 40 ? -10 : branch.x === 280 ? 10 : 0} className="fill-current font-sans text-[15px] font-semibold">{branch.label}</text>
        </g>
      ))}
    </svg>
  );
}

export function currentHost(): string {
  return typeof window === "undefined" ? "this server" : window.location.host;
}
