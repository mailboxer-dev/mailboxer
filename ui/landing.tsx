import { useEffect, useState } from "react";
import type { LandingPageModel } from "../src/auth-ui";
import { CopyStamp, NumberBox, TubeRoute, TubeRouteVertical } from "@/components/postal";
import { cn } from "@/lib/utils";
import { SELF_HOST_URL, SiteFooter, SiteHeader } from "@/site";

const AGENT_STORAGE_KEY = "mailboxer.agent";

const agents = [
  {
    id: "chatgpt",
    name: "ChatGPT",
    steps: ["Open Settings, then Apps.", "Create a custom app and paste your mailboxer address.", "Follow the sign-in prompt."],
  },
  {
    id: "claude",
    name: "Claude",
    steps: ["Open Settings, then Connectors.", "Add a custom connector and paste your mailboxer address.", "Choose Connect and sign in."],
  },
  {
    id: "codex",
    name: "Codex",
    steps: ["Open Settings, then MCP Servers.", "Add a server with your mailboxer address.", "Complete the sign-in."],
  },
] as const;

type AgentId = (typeof agents)[number]["id"];

const examples = [
  "What needs my reply today?",
  "Find the flight confirmation from last week.",
  "Move my Thursday dentist appointment to 5 pm.",
  "Draft a reply to Sam about Friday’s meeting.",
];

function readStoredAgent(): AgentId {
  try {
    const stored = window.localStorage.getItem(AGENT_STORAGE_KEY);
    if (agents.some((agent) => agent.id === stored)) return stored as AgentId;
  } catch {
    // Storage can be unavailable in private windows.
  }
  return "chatgpt";
}

function AgentRouting() {
  // Start from the default so the server-rendered markup matches, then restore the remembered tab.
  const [selected, setSelectedState] = useState<AgentId>("chatgpt");
  useEffect(() => setSelectedState(readStoredAgent()), []);
  const active = agents.find((agent) => agent.id === selected) ?? agents[0];

  function setSelected(id: AgentId) {
    setSelectedState(id);
    try {
      window.localStorage.setItem(AGENT_STORAGE_KEY, id);
    } catch {
      // Remembering the tab is a convenience only.
    }
  }

  function focusTab(index: number) {
    const next = agents[(index + agents.length) % agents.length];
    setSelected(next.id);
    window.requestAnimationFrame(() => document.getElementById(`agent-tab-${next.id}`)?.focus());
  }

  return (
    <div>
      <div role="tablist" aria-label="Your agent" className="flex flex-wrap gap-x-6 gap-y-2">
        {agents.map((agent, index) => {
          const isActive = agent.id === selected;
          return (
            <button
              key={agent.id}
              id={`agent-tab-${agent.id}`}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-controls="agent-steps"
              tabIndex={isActive ? 0 : -1}
              className="group flex items-center gap-2.5 py-1 text-[17px] font-semibold"
              onClick={() => setSelected(agent.id)}
              onKeyDown={(event) => {
                if (event.key === "ArrowRight") { focusTab(index + 1); event.preventDefault(); }
                if (event.key === "ArrowLeft") { focusTab(index - 1); event.preventDefault(); }
                if (event.key === "Home") { focusTab(0); event.preventDefault(); }
                if (event.key === "End") { focusTab(agents.length - 1); event.preventDefault(); }
              }}
            >
              <span aria-hidden="true" className={cn("grid size-5 place-content-center border-[1.5px] border-ink", isActive && "bg-ink")}>
                {isActive ? <span className="size-2 bg-card-light" /> : null}
              </span>
              <span className={cn(isActive ? "text-ink" : "text-ink-soft group-hover:text-ink")}>{agent.name}</span>
            </button>
          );
        })}
      </div>
      <ol id="agent-steps" role="tabpanel" aria-labelledby={`agent-tab-${active.id}`} className="mt-6 space-y-4">
        {active.steps.map((step, index) => (
          <li key={step} className="flex items-baseline gap-3.5 text-[17px] leading-7">
            <NumberBox n={index + 1} />
            <span>{step}</span>
          </li>
        ))}
      </ol>
      <p className="mt-5 text-[15px] text-ink-soft">Menu names can differ a little depending on your plan.</p>
    </div>
  );
}

/** Split an address so it only wraps after the scheme and before the path, never inside the host. */
function AddressParts({ url }: { url: string }) {
  const match = /^(https?:\/\/)([^/]+)(.*)$/.exec(url);
  if (!match) return <>{url}</>;
  const [, scheme, host, path] = match;
  return <>{scheme}<wbr />{host}<wbr />{path}</>;
}

/** Provider guides linked from the landing page; the full list is at /connect. */
const providerGuides = [
  ["icloud", "iCloud"],
  ["fastmail", "Fastmail"],
  ["purelymail", "Purelymail"],
  ["yahoo", "Yahoo"],
  ["gmx", "GMX"],
  ["zoho", "Zoho"],
  ["orange", "Orange"],
  ["free", "Free"],
  ["sfr", "SFR"],
  ["laposte", "laposte.net"],
] as const;

export function Row({ id, title, children }: { id?: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="grid scroll-mt-8 gap-5 border-t border-ink/40 py-12 md:grid-cols-[15rem_1fr] md:gap-12 md:py-14">
      <h2 className="text-[1.375rem] leading-tight font-semibold tracking-[-0.015em] text-balance">{title}</h2>
      <div className="max-w-[40rem]">{children}</div>
    </section>
  );
}

export function LandingPage({ page }: { page: LandingPageModel }) {
  const host = new URL(page.origin).host;
  const prompt = `Read ${page.agentSetupUrl} and follow its steps to add mailboxer to this agent as an MCP server.`;

  return (
    <div id="top" className="min-h-screen overflow-x-clip">
      <div className="mx-auto w-full max-w-[66rem] px-4 sm:px-8">
        <SiteHeader onLanding />

        <main>
          <section aria-labelledby="hero-title" className="postal-card mt-2 px-4 pt-8 pb-6 sm:px-6 sm:pt-10">
            <div className="print-frame px-5 pt-8 pb-6 sm:px-10 sm:pt-12 sm:pb-8">
              <h1 id="hero-title" className="max-w-[14ch] text-[clamp(2.75rem,7vw,5.25rem)] leading-[0.98] font-bold tracking-[-0.035em] text-balance">
                Give your agent a mailbox.
              </h1>
              <p className="mt-6 max-w-[34rem] text-[19px] leading-8 text-ink-soft sm:text-xl">
                mailboxer connects your own email, calendar, and contacts to ChatGPT, Claude, or Codex. One address, one sign-in, and your agent can work in your inbox.
              </p>

              <div className="mt-10 sm:mt-14">
                <p id="mcp-address-label" className="text-[15px] font-semibold">Your mailboxer address</p>
                <div className="mt-2 flex flex-col gap-4 sm:flex-row sm:items-end">
                  <p
                    aria-labelledby="mcp-address-label"
                    className="typed-field h-auto min-h-[3.25rem] flex-1 py-3 text-[clamp(1.05rem,2.4vw,1.5rem)] leading-snug select-all [overflow-wrap:anywhere]"
                  >
                    <AddressParts url={page.mcpUrl} />
                  </p>
                  <CopyStamp value={page.mcpUrl} label="Copy address" className="min-h-[3.25rem] px-6 text-[17px] sm:shrink-0" />
                </div>
                <p className="mt-3 text-[15px] leading-6 text-ink-soft">Paste it into your agent as a custom connector, then sign in to your email account once.</p>
              </div>

              <div className="mt-12 border-t border-dashed border-ink/50 pt-8">
                <TubeRoute host={host} className="hidden sm:block" />
                <TubeRouteVertical host={host} className="mx-auto max-w-[22rem] sm:hidden" />
                <p className="mt-6 max-w-[40rem] text-[15px] leading-6 text-ink-soft">
                  Your account stays with your provider: iCloud, Fastmail, Free, Orange, SFR, La Poste, GMX, or any server with IMAP. Calendar and contacts follow when the provider offers CalDAV and CardDAV.
                </p>
              </div>
            </div>
          </section>

          <div className="mt-8 sm:mt-12">
            <Row id="setup" title="Add it to your agent">
              <AgentRouting />
            </Row>

            <Row title="Then just ask">
              <ul className="flex flex-col items-start gap-3">
                {examples.map((example, index) => (
                  <li key={example} className={cn("tape px-4 py-2 font-mono text-[16px] leading-6", index % 2 ? "-rotate-[0.6deg] sm:ml-6" : "rotate-[0.4deg]")}>
                    {example}
                  </li>
                ))}
              </ul>
            </Row>

            <Row id="providers" title="Works with your provider">
              <p className="text-[17px] leading-7">
                iCloud works out of the box, and so does any provider that offers IMAP. There are step-by-step guides for{" "}
                {providerGuides.map(([slug, name], index) => (
                  <span key={slug}>
                    <a href={`/connect/${slug}`} className="font-semibold underline">{name}</a>
                    {index < providerGuides.length - 2 ? ", " : index === providerGuides.length - 2 ? " and " : ""}
                  </span>
                ))}
                , and <a href="/fr/connecter" lang="fr" className="font-semibold underline">en français</a>.
              </p>
            </Row>

            <Row title="Or let your agent set it up">
              <p className="text-[17px] leading-7">Paste this into Codex, Claude Code, or another agent that can change its own settings. You can <a href={page.agentSetupUrl} target="_blank" rel="noreferrer" className="font-semibold underline">read the steps it will follow</a> first.</p>
              <p className="tape mt-5 px-4 py-3 font-mono text-[15px] leading-6 break-words select-all">{prompt}</p>
              <CopyStamp value={prompt} label="Copy prompt" variant="outline" className="mt-4" />
            </Row>

            <Row id="privacy" title="What your agent can do">
              <ul className="space-y-4 text-[17px] leading-7">
                <li><span className="font-semibold">It acts as you.</span> For the services you turn on, your agent can read, search, send, move, and delete mail, and read and edit calendar events and contacts.</li>
                <li><span className="font-semibold">Your password stays on this server.</span> It is encrypted and stored by the mailboxer at <span className="font-mono">{host}</span>. For iCloud you use an app-specific password you can revoke at any time.</li>
                <li><span className="font-semibold">Nothing is copied.</span> Messages, events, and contacts come from your provider at the moment your agent asks. There is no second inbox.</li>
              </ul>
            </Row>

            <Row id="self-host" title="Host it yourself">
              <p className="text-[17px] leading-7">The source is on GitHub and deploys to your own Cloudflare account, so your password is stored only on infrastructure you control.</p>
              <a href={SELF_HOST_URL} target="_blank" rel="noreferrer" className="mt-4 inline-block text-[17px] font-semibold underline">Read the self-hosting guide</a>
            </Row>
          </div>
        </main>

        <SiteFooter host={host} />
      </div>
    </div>
  );
}
