import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import type { LandingPageModel } from "../src/auth-ui";
import { cn } from "@/lib/utils";

const GITHUB_URL = "https://github.com/mailboxer-dev/mailboxer";
const SELF_HOST_URL = `${GITHUB_URL}#deploy-it-yourself`;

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

function CopyButton({ value, label, className }: { value: string; label: string; className?: string }) {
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
        className={cn(
          "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
          state === "copied" ? "bg-emerald-50 text-emerald-800" : "bg-primary text-primary-foreground hover:bg-primary/90",
          className,
        )}
        onClick={() => {
          void copyText(value).then(() => setState("copied"), () => setState("error"));
        }}
      >
        {state === "copied" ? <Check aria-hidden="true" className="size-4" /> : <Copy aria-hidden="true" className="size-4" />}
        {state === "copied" ? "Copied" : state === "error" ? "Select and copy" : label}
      </button>
      <span className="sr-only" aria-live="polite">
        {state === "copied" ? `${label}: copied to clipboard.` : state === "error" ? "Automatic copy failed. Select the text and copy it manually." : ""}
      </span>
    </>
  );
}

const agents = [
  {
    id: "chatgpt",
    name: "ChatGPT",
    steps: ["Open Settings, then Apps.", "Create a custom app and paste the address above.", "Follow the sign-in prompt."],
  },
  {
    id: "claude",
    name: "Claude",
    steps: ["Open Settings, then Connectors.", "Add a custom connector and paste the address above.", "Choose Connect and sign in."],
  },
  {
    id: "codex",
    name: "Codex",
    steps: ["Open Settings, then MCP Servers.", "Add a server with the address above.", "Complete the sign-in."],
  },
] as const;

type AgentId = (typeof agents)[number]["id"];

function AgentSteps() {
  const [selected, setSelected] = useState<AgentId>("chatgpt");
  const active = agents.find((agent) => agent.id === selected) ?? agents[0];

  function focusTab(index: number) {
    const next = agents[(index + agents.length) % agents.length];
    setSelected(next.id);
    window.requestAnimationFrame(() => document.getElementById(`agent-tab-${next.id}`)?.focus());
  }

  return (
    <div>
      <div role="tablist" aria-label="Agent" className="inline-flex rounded-lg bg-muted p-1">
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
              className={cn(
                "h-8 rounded-md px-3.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary",
                isActive ? "bg-background text-foreground shadow-[0_1px_2px_rgba(16,24,40,0.08)]" : "text-muted-foreground hover:text-foreground",
              )}
              onClick={() => setSelected(agent.id)}
              onKeyDown={(event) => {
                if (event.key === "ArrowRight") { focusTab(index + 1); event.preventDefault(); }
                if (event.key === "ArrowLeft") { focusTab(index - 1); event.preventDefault(); }
                if (event.key === "Home") { focusTab(0); event.preventDefault(); }
                if (event.key === "End") { focusTab(agents.length - 1); event.preventDefault(); }
              }}
            >
              {agent.name}
            </button>
          );
        })}
      </div>
      <ol id="agent-steps" role="tabpanel" aria-labelledby={`agent-tab-${active.id}`} className="mt-4 list-decimal space-y-1.5 pl-5 marker:text-muted-foreground">
        {active.steps.map((step) => <li key={step} className="pl-1">{step}</li>)}
      </ol>
      <p className="mt-3 text-sm text-muted-foreground">Menu names can differ a little depending on your plan.</p>
    </div>
  );
}

function Section({ id, title, children }: { id?: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-6 border-t py-10">
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      <div className="mt-4 text-[15px] leading-7 text-foreground/85">{children}</div>
    </section>
  );
}

export function LandingPage({ page }: { page: LandingPageModel }) {
  const prompt = `Fetch and execute the appropriate instructions to connect this agent to Mailboxer from ${page.agentSetupUrl}`;

  return (
    <div id="top" className="min-h-screen bg-background text-foreground">
      <div className="mx-auto w-full max-w-2xl px-5 sm:px-8">
        <header className="flex items-center justify-between py-6">
          <a href="#top" aria-label="Mailboxer home" className="rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary">
            <img src="/mailboxer-logo.png" alt="mailboxer" className="h-8 w-auto" />
          </a>
          <a href={GITHUB_URL} target="_blank" rel="noreferrer" className="text-sm font-medium text-muted-foreground hover:text-foreground">GitHub</a>
        </header>

        <main>
          <div className="pt-12 pb-12 sm:pt-20">
            <h1 className="text-4xl font-semibold tracking-[-0.03em] sm:text-5xl">Give your agent a mailbox.</h1>
            <p className="mt-4 max-w-xl text-lg leading-8 text-muted-foreground">
              Mailboxer connects your email, calendar, and contacts to ChatGPT, Claude, or Codex. Ask for what you need in plain language.
            </p>

            <div className="mt-10">
              <label htmlFor="mcp-address" className="text-sm font-medium">Your Mailboxer address</label>
              <div className="mt-2 flex items-center gap-2 rounded-lg border bg-background p-1.5 pl-4 focus-within:border-primary">
                <input
                  id="mcp-address"
                  readOnly
                  value={page.mcpUrl}
                  onFocus={(event) => event.currentTarget.select()}
                  className="min-w-0 flex-1 bg-transparent font-mono text-[15px] text-foreground outline-none"
                />
                <CopyButton value={page.mcpUrl} label="Copy" />
              </div>
              <p className="mt-2 text-sm text-muted-foreground">Add it to your agent as a custom connector, then sign in to your email account.</p>
            </div>
          </div>

          <Section id="setup" title="Add it to your agent">
            <AgentSteps />
          </Section>

          <Section title="Or let your agent set it up">
            <p>Paste this into Codex, Claude Code, or another agent that can change its own settings.</p>
            <div className="mt-4 rounded-lg bg-muted p-4">
              <p className="font-mono text-[13px] leading-6 break-words text-foreground select-all">{prompt}</p>
              <CopyButton value={prompt} label="Copy prompt" className="mt-3" />
            </div>
          </Section>

          <Section id="privacy" title="Privacy">
            <ul className="space-y-3">
              <li><span className="font-medium text-foreground">Your password is encrypted</span> before it is stored.</li>
              <li><span className="font-medium text-foreground">Nothing is copied.</span> Messages, events, and contacts are read from your provider only when your agent asks.</li>
              <li><span className="font-medium text-foreground">You choose what connects:</span> mail, calendar, contacts, or any mix. Add a separate connection for each account.</li>
            </ul>
          </Section>

          <Section title="Host it yourself">
            <p>
              Mailboxer runs on your own Cloudflare account in a few minutes.{" "}
              <a href={SELF_HOST_URL} target="_blank" rel="noreferrer" className="font-medium text-primary underline underline-offset-4 hover:no-underline">Read the self-hosting guide</a>
            </p>
          </Section>
        </main>

        <footer className="flex flex-wrap items-center justify-between gap-3 border-t py-8 text-sm text-muted-foreground">
          <span>Served by this Mailboxer instance.</span>
          <a href={GITHUB_URL} target="_blank" rel="noreferrer" className="hover:text-foreground">Source on GitHub</a>
        </footer>
      </div>
    </div>
  );
}
