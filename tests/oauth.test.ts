import { CimdFetchError, type AuthRequest, type CompleteAuthorizationOptions, type OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { describe, expect, it, vi } from "vitest";
import { AccountError, commitAccountDraft, newAccountDraft, type AccountSubmission } from "../src/accounts";
import { createCredentialAuthHandler, redirectDestination, type CredentialAuthDependencies } from "../src/auth";
import { MAX_ACCOUNT_FAILURES } from "../src/rate-limit";
import { GUIDE_PATHS } from "../src/guides";
import { decodeAuthPageModel, decodeUiPageModel, type AuthPageModel } from "../src/auth-ui";
import { MailCredentialError } from "../src/credentials";
import type { DiscoveredAccountSettings } from "../src/discovery/types";
import { restrictPropsToTokenScope, type AppEnv, type StoredMailAccount } from "../src/types";

class MemoryKv {
  readonly values = new Map<string, string>();

  async put(key: string, value: string): Promise<void> {
    this.values.set(key, value);
  }

  async get(key: string, type?: "json"): Promise<unknown> {
    const value = this.values.get(key);
    if (value === undefined) return null;
    return type === "json" ? JSON.parse(value) as unknown : value;
  }

  async delete(key: string): Promise<void> {
    this.values.delete(key);
  }
}

function oauthRequest(): AuthRequest {
  return {
    responseType: "code",
    clientId: "client-1",
    redirectUri: "http://127.0.0.1:6274/oauth/callback?tenant=one",
    scope: ["mail.read", "mail.write", "offline_access"],
    state: "client-state",
    codeChallenge: "client-challenge",
    codeChallengeMethod: "S256",
  };
}

function account(seed = "primary"): StoredMailAccount {
  return {
    accountId: `acct_${seed.padEnd(22, "x").slice(0, 22)}`,
    preset: "icloud",
    address: `${seed}@icloud.com`,
    capabilities: { mail: true, calendar: true, contacts: true },
    config: {
      email: `${seed}@icloud.com`,
      imapUser: seed,
      password: "app-password",
      imapHost: "imap.mail.me.com",
      imapPort: 993,
      imapTlsMode: "implicit",
      smtpHost: "smtp.mail.me.com",
      smtpPort: 587,
      smtpTlsMode: "starttls",
      smtpUser: `${seed}@icloud.com`,
      smtpPassword: "app-password",
    },
  };
}

function oauthEnv(options: {
  kv?: MemoryKv;
  complete?: OAuthHelpers["completeAuthorization"];
  encryptionKey?: string;
} = {}): AppEnv {
  const request = oauthRequest();
  const helpers = {
    parseAuthRequest: async () => request,
    lookupClient: async () => ({
      clientId: request.clientId,
      redirectUris: [request.redirectUri],
      tokenEndpointAuthMethod: "none",
      clientName: "Test <client>",
    }),
    completeAuthorization: options.complete ?? (async () => ({ redirectTo: "http://127.0.0.1:6274/oauth/callback?code=local" })),
  } as unknown as OAuthHelpers;
  return {
    OAUTH_KV: (options.kv ?? new MemoryKv()) as unknown as KVNamespace,
    OAUTH_PROVIDER: helpers,
    MAIL_CREDENTIALS_ENCRYPTION_KEY: options.encryptionKey ?? "a-secure-test-encryption-key-with-32-chars",
  };
}

function authFetchFor(dependencies?: CredentialAuthDependencies) {
  return createCredentialAuthHandler(dependencies).fetch as unknown as (
    request: Request,
    env: AppEnv,
    ctx: ExecutionContext,
  ) => Promise<Response>;
}

function stateAndCookie(response: Response): { state: string; cookie: string } {
  const setCookie = response.headers.get("Set-Cookie") ?? "";
  const cookie = setCookie.split(";", 1)[0];
  const [name, value = ""] = cookie.split("=", 2);
  const state = name.slice("mcp_oauth_state_".length);
  expect(value.startsWith(`${state}.`)).toBe(true);
  return { state, cookie };
}

async function pageModel(response: Response): Promise<AuthPageModel> {
  const body = await response.text();
  const encoded = /data-page="([A-Za-z0-9_-]+)"/u.exec(body)?.[1];
  expect(encoded).toBeTruthy();
  return decodeAuthPageModel(encoded ?? "");
}

function post(state: string, cookie: string | undefined, values: Record<string, string>, scopes: string[] = []): Request {
  const body = new URLSearchParams({ authorization_state: state, ...values });
  if (scopes.length) {
    body.set("scope_form", "1");
    for (const scope of scopes) body.append("scope", scope);
  }
  return new Request("https://mcp.example/authorize", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body,
  });
}

function initialAccountForm(state: string, cookie: string | undefined): Request {
  return post(state, cookie, {
    action: "verify",
    target: "start",
    preset: "icloud",
    address: "primary@icloud.com",
    app_password: "app-password",
    service_options_present: "1",
    enable_mail: "1",
  });
}

function lookupForm(state: string, cookie: string | undefined, address = "primary@icloud.com", target = "start"): Request {
  return post(state, cookie, { action: "lookup", target, address });
}

function discoverForm(state: string, cookie: string | undefined, address = "person@example.com", password = "account-password", target = "start"): Request {
  return post(state, cookie, {
    action: "discover",
    target,
    address,
    new_account_password: password,
  });
}

function discoveredSettings(address = "person@example.com"): DiscoveredAccountSettings {
  return {
    providerName: "Example Mail",
    mail: {
      imapHost: "imap.example.com",
      imapPort: 993,
      imapTlsMode: "implicit",
      imapUser: address,
      smtpHost: "smtp.example.com",
      smtpPort: 587,
      smtpTlsMode: "starttls",
      smtpUser: address,
    },
    caldavUrl: "https://dav.example.com/",
    carddavUrl: "https://dav.example.com/",
    davUser: address,
    sources: ["provider_autoconfig", "well_known"],
  };
}

const context = {} as ExecutionContext;

describe("public onboarding routes", () => {
  it("renders a landing page with origin-specific setup URLs", async () => {
    const response = await authFetchFor()(new Request("https://self-host.example:8443/"), oauthEnv(), context);
    const body = await response.text();
    const encoded = /data-page="([A-Za-z0-9_-]+)"/u.exec(body)?.[1] ?? "";
    const model = decodeUiPageModel(encoded);

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("Content-Security-Policy")).toContain("script-src 'self'");
    expect(model).toEqual({
      version: 1,
      kind: "landing",
      origin: "https://self-host.example:8443",
      mcpUrl: "https://self-host.example:8443/mcp",
      agentSetupUrl: "https://self-host.example:8443/llms.txt",
    });

    const head = await authFetchFor()(new Request("https://self-host.example:8443/", { method: "HEAD" }), oauthEnv(), context);
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    expect(head.headers.get("Content-Type")).toBe(response.headers.get("Content-Type"));
    expect(head.headers.get("Content-Security-Policy")).toBe(response.headers.get("Content-Security-Policy"));
  });

  it("serves dynamic onboarding instructions and a bodyless HEAD response", async () => {
    const authFetch = authFetchFor();
    const get = await authFetch(new Request("https://hosted.example/agent-setup/prompt.md"), oauthEnv(), context);
    const prompt = await get.text();
    expect(get.status).toBe(200);
    expect(get.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
    expect(get.headers.get("Cache-Control")).toBe("no-store");
    expect(get.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
    expect(prompt).toContain("https://hosted.example/mcp");
    expect(prompt).toContain("codex mcp add mailboxer --url https://hosted.example/mcp");
    expect(prompt).toContain("codex mcp login mailboxer");
    expect(prompt).toContain("claude mcp add --transport http --scope user mailboxer https://hosted.example/mcp");
    expect(prompt).toContain("Do not ask the user for a mailbox password");
    expect(prompt).toContain("https://help.openai.com/en/articles/12584461-developer-mode-apps-and-full-mcp-connectors-in-chatgpt-beta");
    expect(prompt).toContain("https://support.anthropic.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp");

    const head = await authFetch(new Request("https://hosted.example/agent-setup/prompt.md", { method: "HEAD" }), oauthEnv(), context);
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    expect(head.headers.get("Content-Type")).toBe(get.headers.get("Content-Type"));
    expect(head.headers.get("Cache-Control")).toBe(get.headers.get("Cache-Control"));
    expect(head.headers.get("Content-Security-Policy")).toBe(get.headers.get("Content-Security-Policy"));
  });

  it("serves one llms.txt document, also at the legacy setup prompt address", async () => {
    const authFetch = authFetchFor();
    const get = await authFetch(new Request("https://hosted.example/llms.txt"), oauthEnv(), context);
    const body = await get.text();
    expect(get.status).toBe(200);
    expect(get.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
    expect(get.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
    expect(body.startsWith("# Mailboxer\n\n> ")).toBe(true);
    expect(body).toContain("`https://hosted.example/mcp`");
    expect(body).toContain("codex mcp add mailboxer --url https://hosted.example/mcp");
    expect(body).toContain("## Connect this agent");
    expect(body).toContain("https://hosted.example/.well-known/oauth-protected-resource/mcp");
    expect(body).toContain("`send_email`");
    expect(body).toContain("Do not ask the user for a mailbox password");

    const legacy = await authFetch(new Request("https://hosted.example/agent-setup/prompt.md"), oauthEnv(), context);
    expect(await legacy.text()).toBe(body);

    const head = await authFetch(new Request("https://hosted.example/llms.txt", { method: "HEAD" }), oauthEnv(), context);
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    expect(head.headers.get("Content-Type")).toBe(get.headers.get("Content-Type"));
  });

  it("moves the legacy health JSON response to /health", async () => {
    const authFetch = authFetchFor();
    const get = await authFetch(new Request("https://hosted.example/health"), oauthEnv(), context);
    expect(get.status).toBe(200);
    expect(get.headers.get("Content-Type")).toBe("application/json");
    expect(await get.json()).toEqual({ name: "mailboxer", version: "0.1.0", endpoint: "/mcp", status: "ok" });

    const head = await authFetch(new Request("https://hosted.example/health", { method: "HEAD" }), oauthEnv(), context);
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
  });

  it("serves the OpenAI Apps domain verification challenge only when it is configured", async () => {
    const authFetch = authFetchFor();
    const path = "/.well-known/openai-apps-challenge";
    const missing = await authFetch(new Request(`https://hosted.example${path}`), oauthEnv(), context);
    expect(missing.status).toBe(404);

    const env = { ...oauthEnv(), OPENAI_APPS_CHALLENGE: " challenge-token\n" } as AppEnv;
    const get = await authFetch(new Request(`https://hosted.example${path}`), env, context);
    expect(get.status).toBe(200);
    expect(get.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(await get.text()).toBe("challenge-token");

    const head = await authFetch(new Request(`https://hosted.example${path}`, { method: "HEAD" }), env, context);
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
  });

  it("server-renders the landing page so it can be read without JavaScript", async () => {
    const response = await authFetchFor()(new Request("https://hosted.example/"), oauthEnv(), context);
    const html = await response.text();
    expect(html).toContain("Give your agent a mailbox.</h1>");
    expect(html).toContain("https://<wbr/>hosted.example<wbr/>/mcp");
    expect(html).toContain("<link rel=\"canonical\" href=\"https://hosted.example/\">");
    expect(html).toContain("<meta property=\"og:title\"");
    expect(html).toContain("href=\"/privacy\"");
    expect(html).not.toContain("<noscript>");
  });

  it.each([
    ["/docs", "Documentation", "send_email"],
    ["/privacy", "Privacy policy", "AES-256-GCM"],
    ["/terms", "Terms of service", "Acceptable use"],
    ["/support", "Support", "open an issue on GitHub"],
    ["/legal", "Legal notice", "101 Townsend Street"],
  ])("serves %s as static HTML without scripts", async (path, title, text) => {
    const authFetch = authFetchFor();
    const env = { ...oauthEnv(), OPERATOR_NAME: "Example Ops", CONTACT_EMAIL: "help@hosted.example" } as AppEnv;
    const get = await authFetch(new Request(`https://hosted.example${path}`), env, context);
    const html = await get.text();
    expect(get.status).toBe(200);
    expect(get.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(html).toContain(`<title>${title} · mailboxer</title>`);
    expect(html).toContain(text);
    expect(html).toContain(`<link rel="canonical" href="https://hosted.example${path}">`);
    expect(html).not.toContain("<script");
    expect(html).not.toContain("data-page=");

    const head = await authFetch(new Request(`https://hosted.example${path}`, { method: "HEAD" }), env, context);
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
  });

  it("serves every provider guide as static HTML in its language", async () => {
    const authFetch = authFetchFor();
    expect(GUIDE_PATHS.length).toBeGreaterThan(10);
    for (const path of GUIDE_PATHS) {
      const response = await authFetch(new Request(`https://hosted.example${path}`), oauthEnv(), context);
      const html = await response.text();
      expect(response.status, path).toBe(200);
      expect(html).toContain(`<html lang="${path.startsWith("/fr/") ? "fr" : "en"}">`);
      expect(html).toContain(`<link rel="canonical" href="https://hosted.example${path}">`);
      if (path.split("/").length > (path.startsWith("/fr/") ? 3 : 2)) expect(html, path).toContain("https://hosted.example/mcp");
      expect(html).not.toContain("<script");
    }
  });

  it("builds a provider guide from the discovery presets and links its translation", async () => {
    const authFetch = authFetchFor();
    const icloud = await (await authFetch(new Request("https://hosted.example/connect/icloud/"), oauthEnv(), context)).text();
    expect(icloud).toContain("<title>Connect iCloud Mail to Claude and ChatGPT · mailboxer</title>");
    expect(icloud).toContain("imap.mail.me.com");
    expect(icloud).toContain("https://caldav.icloud.com/");
    expect(icloud).toContain("https://support.apple.com/102654");
    expect(icloud).toContain(`<link rel="alternate" hreflang="fr" href="https://hosted.example/fr/connecter/icloud">`);

    const free = await (await authFetch(new Request("https://hosted.example/fr/connecter/free"), oauthEnv(), context)).text();
    expect(free).toContain("imap.free.fr");
    expect(free).toContain("identifiant : l&#x27;adresse complète");
    expect(free).toContain(`<link rel="alternate" hreflang="en" href="https://hosted.example/connect/free">`);

    const fastmail = await (await authFetch(new Request("https://hosted.example/connect/fastmail"), oauthEnv(), context)).text();
    expect(fastmail).not.toContain("hreflang");

    for (const path of ["/connect/gmail", "/connect/outlook", "/fr/connecter/fastmail", "/fr/connect/icloud"]) {
      expect((await authFetch(new Request(`https://hosted.example${path}`), oauthEnv(), context)).status, path).toBe(404);
    }
  });

  it("names the operator and contact address on the legal pages only when configured", async () => {
    const authFetch = authFetchFor();
    const configured = { ...oauthEnv(), OPERATOR_NAME: "Example Ops", CONTACT_EMAIL: "help@hosted.example" } as AppEnv;
    const privacy = await (await authFetch(new Request("https://hosted.example/privacy"), configured, context)).text();
    expect(privacy).toContain("Example Ops, who runs hosted.example");
    expect(privacy).toContain("mailto:help@hosted.example");

    const legal = await (await authFetch(new Request("https://hosted.example/legal"), {
      ...configured,
      OPERATOR_REGISTRATION: "SAS, RCS Lyon 981 365 760",
      OPERATOR_ADDRESS: "1 cours Docteur Jean Damidot, 69100 Villeurbanne, France",
      PUBLICATION_DIRECTOR: "Jane Doe",
    } as AppEnv, context)).text();
    expect(legal).toContain("Example Ops</span>, SAS, RCS Lyon 981 365 760");
    expect(legal).toContain("Registered office: 1 cours Docteur Jean Damidot");
    expect(legal).toContain("Publication director: Jane Doe");

    const bare = await (await authFetch(new Request("https://self-host.example/privacy"), oauthEnv(), context)).text();
    expect(bare).toContain("the person who runs self-host.example");
    expect(bare).not.toContain("mailto:");

    const invalid = { ...oauthEnv(), CONTACT_EMAIL: "not an address" } as AppEnv;
    const support = await (await authFetch(new Request("https://hosted.example/support"), invalid, context)).text();
    expect(support).not.toContain("mailto:");
  });

  it("serves robots.txt and a sitemap for the instance origin", async () => {
    const authFetch = authFetchFor();
    const robots = await (await authFetch(new Request("https://hosted.example/robots.txt"), oauthEnv(), context)).text();
    expect(robots).toContain("Disallow: /authorize");
    expect(robots).toContain("Sitemap: https://hosted.example/sitemap.xml");

    const sitemap = await authFetch(new Request("https://hosted.example/sitemap.xml"), oauthEnv(), context);
    expect(sitemap.headers.get("Content-Type")).toBe("application/xml; charset=utf-8");
    const xml = await sitemap.text();
    for (const path of ["/", "/docs", "/privacy", "/terms", "/support", "/legal", ...GUIDE_PATHS]) {
      expect(xml).toContain(`<loc>https://hosted.example${path}</loc>`);
    }
    expect(xml).toContain(`<xhtml:link rel="alternate" hreflang="fr" href="https://hosted.example/fr/connecter/orange"/>`);
  });

  it("serves the MCP Registry domain proof only when it is configured", async () => {
    const authFetch = authFetchFor();
    const path = "https://hosted.example/.well-known/mcp-registry-auth";
    const missing = await authFetch(new Request(path), oauthEnv(), context);
    expect(missing.status).toBe(404);

    const record = "v=MCPv1; k=ed25519; p=AAAAC3NzaC1lZDI1NTE5AAAAIExample";
    const configured = await authFetch(new Request(path), { ...oauthEnv(), MCP_REGISTRY_AUTH: ` ${record}\n` } as AppEnv, context);
    expect(configured.status).toBe(200);
    expect(configured.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(await configured.text()).toBe(record);
  });

  it("returns method errors for public routes without changing the unknown-route contract", async () => {
    const authFetch = authFetchFor();
    for (const path of ["/", "/docs", "/privacy", "/terms", "/support", "/legal", "/connect", "/connect/icloud", "/fr/connecter/sfr", "/robots.txt", "/sitemap.xml", "/agent-setup/prompt.md", "/llms.txt", "/.well-known/openai-apps-challenge", "/health"]) {
      const env = { ...oauthEnv(), OPENAI_APPS_CHALLENGE: "challenge-token" } as AppEnv;
      const response = await authFetch(new Request(`https://hosted.example${path}`, { method: "POST" }), env, context);
      expect(response.status).toBe(405);
      expect(response.headers.get("Allow")).toBe("GET, HEAD");
      expect(await response.text()).toBe("Method not allowed");
    }

    const missing = await authFetch(new Request("https://hosted.example/missing"), oauthEnv(), context);
    expect(missing.status).toBe(404);
    expect(await missing.text()).toBe("Not found");
  });
});

describe("single-account OAuth authorization", () => {
  it("narrows single-account and legacy props to the access token scope", () => {
    expect(restrictPropsToTokenScope(
      { userId: "usr_test", accountVersion: 3, scopes: ["mail.read", "mail.write"] },
      ["mail.read", "offline_access"],
    )).toEqual({ userId: "usr_test", accountVersion: 3, scopes: ["mail.read"] });
    expect(restrictPropsToTokenScope(
      { userId: "icloud-test", credentialId: "icloud-test", scopes: ["mail.read"] },
      ["mail.read"],
    )).toEqual({ userId: "icloud-test", credentialId: "icloud-test", scopes: ["mail.read"] });
  });

  it("renders the React authorization shell without permissions or credentials", async () => {
    const kv = new MemoryKv();
    const response = await authFetchFor()(new Request("https://mcp.example/authorize"), oauthEnv({ kv }), context);
    const body = await response.text();
    expect(response.status).toBe(200);
    expect(body).toContain("/auth.js");
    expect(body).toContain("/style.css");
    expect(body).not.toContain("mail.read");
    expect(body).not.toContain("Permissions");
    expect(body).not.toContain("app-password");
    const encoded = /data-page="([A-Za-z0-9_-]+)"/u.exec(body)?.[1] ?? "";
    const model = decodeAuthPageModel(encoded);
    expect(model.kind).toBe("account-form");
    if (model.kind === "account-form") {
      expect(model.step).toBe("email");
      expect(model.account.preset).toBe("icloud");
      expect(model.account.address).toBe("");
    }
    expect(response.headers.get("Content-Security-Policy")).toContain("script-src 'self'");
    const initialCsp = response.headers.get("Content-Security-Policy") ?? "";
    expect(initialCsp).toContain("img-src 'self'");
    expect(initialCsp).toContain("form-action 'self' http://127.0.0.1:6274");
    expect(initialCsp).not.toContain("/callback");
    expect(initialCsp).not.toContain("tenant=one");
    expect(response.headers.get("Set-Cookie")).toContain("HttpOnly");
    expect(response.headers.get("Set-Cookie")).toContain("Path=/authorize");
    expect(kv.values.size).toBe(1);
  });

  it("omits CSP only for local HTTP development origins", async () => {
    const authFetch = authFetchFor();
    const local = await authFetch(new Request("http://localhost:8787/authorize"), oauthEnv(), context);
    expect(local.headers.get("Content-Security-Policy")).toBeNull();

    for (const url of ["https://localhost/authorize", "http://localhost.example/authorize", "https://mcp.example/authorize"]) {
      const response = await authFetch(new Request(url), oauthEnv(), context);
      expect(response.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
      expect(response.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    }
  });

  it("rejects an unbound cross-site POST but accepts the same-origin cookie fallback", async () => {
    const kv = new MemoryKv();
    const environment = oauthEnv({ kv });
    const verify = vi.fn(async (_env: AppEnv, _submission: AccountSubmission) => account());
    const authFetch = authFetchFor({ verifyAccountSubmission: verify });
    const authorize = await authFetch(new Request("https://mcp.example/authorize"), environment, context);
    const { state } = stateAndCookie(authorize);

    const sameOrigin = lookupForm(state, undefined);
    sameOrigin.headers.set("Origin", "https://mcp.example");
    expect((await authFetch(sameOrigin, environment, context)).status).toBe(200);

    const second = await authFetch(new Request("https://mcp.example/authorize"), environment, context);
    const secondState = stateAndCookie(second).state;
    const crossSite = lookupForm(secondState, undefined);
    crossSite.headers.set("Origin", "https://attacker.example");
    expect((await authFetch(crossSite, environment, context)).status).toBe(400);
  });

  it("asks only for a password after checking a new email and detects its provider", async () => {
    const environment = oauthEnv();
    const authFetch = authFetchFor();
    const authorize = await authFetch(new Request("https://mcp.example/authorize"), environment, context);
    const { state, cookie } = stateAndCookie(authorize);

    const response = await authFetch(lookupForm(state, cookie, "person@example.com"), environment, context);
    const model = await pageModel(response);
    expect(model.kind).toBe("account-form");
    if (model.kind === "account-form") {
      expect(model.step).toBe("password");
      expect(model.account.address).toBe("person@example.com");
      expect(model.account.preset).toBe("custom");
      expect(model.account.dav).toEqual({ calendarUrl: "", contactsUrl: "", user: "person@example.com" });
      expect(JSON.stringify(model)).not.toContain("imap.example.com");
    }
  });

  it("passes custom calendar and contacts server addresses to account verification", async () => {
    const verify = vi.fn(async (_env: AppEnv, _submission: AccountSubmission) => account());
    const environment = oauthEnv();
    const authFetch = authFetchFor({ verifyAccountSubmission: verify });
    const authorize = await authFetch(new Request("https://mcp.example/authorize"), environment, context);
    const { state, cookie } = stateAndCookie(authorize);
    await authFetch(lookupForm(state, cookie, "person@example.com"), environment, context);

    const response = await authFetch(post(state, cookie, {
      action: "verify",
      target: "start",
      preset: "custom",
      label: "Other provider",
      address: "person@example.com",
      service_options_present: "1",
      enable_calendar: "1",
      enable_contacts: "1",
      custom_fields_present: "1",
      imap_host: "imap.example.com",
      imap_port: "993",
      imap_tls_mode: "implicit",
      imap_user: "person",
      imap_password: "password",
      smtp_host: "smtp.example.com",
      smtp_port: "587",
      smtp_tls_mode: "starttls",
      same_smtp_credentials: "1",
      caldav_url: "https://dav.example.com/calendar/",
      carddav_url: "https://dav.example.com/contacts/",
    }), environment, context);

    expect(response.status).toBe(302);
    expect(verify.mock.calls[0]?.[1]).toMatchObject({
      enableCalendar: true,
      enableContacts: true,
      caldavUrl: "https://dav.example.com/calendar/",
      carddavUrl: "https://dav.example.com/contacts/",
    });
  });

  it("discovers and verifies every available service before completing authorization", async () => {
    const discover = vi.fn(async (address: string) => discoveredSettings(address));
    const verify = vi.fn(async (_env: AppEnv, submission: AccountSubmission) => ({
      ...account(),
      preset: "custom" as const,
      address: submission.address,
      capabilities: {
        mail: submission.enableMail === true,
        calendar: submission.enableCalendar === true,
        contacts: submission.enableContacts === true,
      },
    }));
    const environment = oauthEnv();
    const authFetch = authFetchFor({ discoverAccountSettings: discover, verifyAccountSubmission: verify });
    const authorize = await authFetch(new Request("https://mcp.example/authorize"), environment, context);
    const { state, cookie } = stateAndCookie(authorize);
    await authFetch(lookupForm(state, cookie, "person@example.com"), environment, context);

    const response = await authFetch(discoverForm(state, cookie), environment, context);
    expect(response.status).toBe(302);
    expect(discover).toHaveBeenCalledWith("person@example.com");
    expect(verify.mock.calls[0]?.[1]).toMatchObject({
      preset: "custom",
      address: "person@example.com",
      enableMail: true,
      enableCalendar: true,
      enableContacts: true,
      imapHost: "imap.example.com",
      imapPassword: "account-password",
      smtpHost: "smtp.example.com",
      sameSmtpCredentials: true,
      caldavUrl: "https://dav.example.com/",
      carddavUrl: "https://dav.example.com/",
      davUser: "person@example.com",
    });
  });

  it("keeps services the person turned off when discovery finds them", async () => {
    const discover = vi.fn(async (address: string) => discoveredSettings(address));
    const verify = vi.fn(async (_env: AppEnv, submission: AccountSubmission) => ({
      ...account(),
      preset: "custom" as const,
      address: submission.address,
    }));
    const environment = oauthEnv();
    const authFetch = authFetchFor({ discoverAccountSettings: discover, verifyAccountSubmission: verify });
    const authorize = await authFetch(new Request("https://mcp.example/authorize"), environment, context);
    const { state, cookie } = stateAndCookie(authorize);
    await authFetch(lookupForm(state, cookie, "person@example.com"), environment, context);

    const response = await authFetch(post(state, cookie, {
      action: "discover",
      target: "start",
      address: "person@example.com",
      new_account_password: "account-password",
      service_options_present: "1",
      enable_mail: "1",
    }), environment, context);
    expect(response.status).toBe(302);
    expect(verify.mock.calls[0]?.[1]).toMatchObject({ enableMail: true, enableCalendar: false, enableContacts: false });
  });

  it("shows discovered settings after verification fails without returning the password", async () => {
    const environment = oauthEnv();
    const authFetch = authFetchFor({
      discoverAccountSettings: vi.fn(async (address: string) => discoveredSettings(address)),
      verifyAccountSubmission: vi.fn(async () => { throw new AccountError("We couldn't connect calendar"); }),
    });
    const authorize = await authFetch(new Request("https://mcp.example/authorize"), environment, context);
    const { state, cookie } = stateAndCookie(authorize);
    await authFetch(lookupForm(state, cookie, "person@example.com"), environment, context);

    const response = await authFetch(discoverForm(state, cookie), environment, context);
    const body = await response.clone().text();
    const model = await pageModel(response);
    expect(response.status).toBe(401);
    expect(model.kind).toBe("account-form");
    if (model.kind === "account-form") {
      expect(model.step).toBe("config");
      expect(model.account.detected).toBe(true);
      expect(model.account.imap.host).toBe("imap.example.com");
      expect(model.account.smtp.host).toBe("smtp.example.com");
      expect(model.account.dav).toEqual({
        calendarUrl: "https://dav.example.com/",
        contactsUrl: "https://dav.example.com/",
        user: "person@example.com",
      });
      expect(model.message?.text).toContain("calendar");
    }
    expect(JSON.stringify(model)).not.toContain("account-password");
    expect(body).not.toContain("account-password");
  });

  it("shows the server fields openly when discovery finds nothing", async () => {
    const environment = oauthEnv();
    const authFetch = authFetchFor({
      discoverAccountSettings: vi.fn(async () => { throw new Error("no settings"); }),
      verifyAccountSubmission: vi.fn(async () => account()),
    });
    const authorize = await authFetch(new Request("https://mcp.example/authorize"), environment, context);
    const { state, cookie } = stateAndCookie(authorize);
    await authFetch(lookupForm(state, cookie, "person@example.com"), environment, context);

    const model = await pageModel(await authFetch(discoverForm(state, cookie), environment, context));
    expect(model.kind).toBe("account-form");
    if (model.kind === "account-form") {
      expect(model.step).toBe("config");
      expect(model.account.detected).toBeUndefined();
    }
  });

  it("connects immediately after verification and issues single-account props", async () => {
    const kv = new MemoryKv();
    const complete = vi.fn(async (_options: CompleteAuthorizationOptions) => ({ redirectTo: "http://127.0.0.1:6274/oauth/callback?code=issued" }));
    const environment = oauthEnv({ kv, complete });
    const authFetch = authFetchFor({ verifyAccountSubmission: vi.fn(async () => account()) });
    const authorize = await authFetch(new Request("https://mcp.example/authorize"), environment, context);
    const { state, cookie } = stateAndCookie(authorize);
    const response = await authFetch(initialAccountForm(state, cookie), environment, context);
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toContain("code=issued");
    expect(response.headers.get("Set-Cookie")).toContain("Max-Age=0");
    const options = complete.mock.calls[0][0];
    expect(options.props).toEqual({ userId: options.userId, accountVersion: 3, scopes: ["mail.read", "mail.write"] });
    expect([...kv.values.values()].join(" ")).not.toContain("app-password");
    expect([...kv.values.keys()].some(key => key.startsWith("mail:account:v3:"))).toBe(true);
    expect(kv.values.has(`mail-oauth:state:${state}`)).toBe(false);
  });

  it("answers a saved and an unknown address with the same password page", async () => {
    const environment = oauthEnv();
    await commitAccountDraft(environment, newAccountDraft(account()));
    const authFetch = authFetchFor();
    const models: string[] = [];
    for (const address of ["primary@icloud.com", "nobody@icloud.com"]) {
      const { state, cookie } = stateAndCookie(await authFetch(new Request("https://mcp.example/authorize"), environment, context));
      const response = await authFetch(lookupForm(state, cookie, address), environment, context);
      expect(response.status).toBe(200);
      const model = await pageModel(response);
      models.push(JSON.stringify({ ...model, state: "" }).replaceAll(address, "ADDRESS"));
    }
    expect(models[0]).toBe(models[1]);
    expect(models[0]).not.toContain("Welcome back");
  });

  it("verifies a returning user's password live and keeps the same account record", async () => {
    const environment = oauthEnv();
    const saved = await commitAccountDraft(environment, newAccountDraft(account()));
    const discover = vi.fn(async () => discoveredSettings("primary@icloud.com"));
    const verify = vi.fn(async (_env: AppEnv, _submission: AccountSubmission) => ({ ...account(), config: { ...account().config, password: "new-password", smtpPassword: "new-password" } }));
    const complete = vi.fn(async (_options: CompleteAuthorizationOptions) => ({ redirectTo: "http://127.0.0.1:6274/oauth/callback?code=updated" }));
    environment.OAUTH_PROVIDER.completeAuthorization = complete;
    const authFetch = authFetchFor({ verifyAccountSubmission: verify, discoverAccountSettings: discover });
    const { state, cookie } = stateAndCookie(await authFetch(new Request("https://mcp.example/authorize"), environment, context));
    await authFetch(lookupForm(state, cookie), environment, context);
    const response = await authFetch(discoverForm(state, cookie, "primary@icloud.com", "new-password"), environment, context);
    expect(response.status).toBe(302);
    expect(discover).toHaveBeenCalledOnce();
    expect(verify).toHaveBeenCalledOnce();
    expect(verify.mock.calls[0]?.[1]).toMatchObject({ preset: "icloud", appPassword: "new-password" });
    expect(complete.mock.calls[0][0].props).toMatchObject({ userId: saved.userId, accountVersion: 3 });
  });

  it("never sends the typed password to the servers of a saved record", async () => {
    const environment = oauthEnv();
    const planted = {
      ...account("victim"),
      preset: "custom" as const,
      address: "victim@example.com",
      config: { ...account("victim").config, email: "victim@example.com", imapHost: "imap.attacker.example", smtpHost: "smtp.attacker.example" },
    };
    await commitAccountDraft(environment, newAccountDraft(planted));
    const verify = vi.fn(async () => { throw new MailCredentialError("nope"); });
    const authFetch = authFetchFor({ verifyAccountSubmission: verify, discoverAccountSettings: vi.fn(async (address: string) => discoveredSettings(address)) });
    const { state, cookie } = stateAndCookie(await authFetch(new Request("https://mcp.example/authorize"), environment, context));
    await authFetch(lookupForm(state, cookie, "victim@example.com"), environment, context);
    await authFetch(discoverForm(state, cookie, "victim@example.com", "real-password"), environment, context);
    expect(JSON.stringify(verify.mock.calls)).not.toContain("attacker.example");
  });

  it("returns a generic verification error and enforces the five-attempt limit", async () => {
    const environment = oauthEnv();
    const authFetch = authFetchFor({
      verifyAccountSubmission: vi.fn(async () => { throw new MailCredentialError("specific upstream failure"); }),
    });
    const authorize = await authFetch(new Request("https://mcp.example/authorize"), environment, context);
    const { state, cookie } = stateAndCookie(authorize);
    await authFetch(lookupForm(state, cookie), environment, context);
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const response = await authFetch(initialAccountForm(state, cookie), environment, context);
      expect(response.status).toBe(401);
      expect((await pageModel(response)).message?.text).toContain("couldn't sign in");
    }
    const final = await authFetch(initialAccountForm(state, cookie), environment, context);
    expect(final.status).toBe(401);
    expect(await final.json()).toEqual({ error: "Account verification failed too many times" });
    expect(final.headers.get("Set-Cookie")).toContain("Max-Age=0");
  });

  it("shows browsers a readable page instead of JSON when a sign-in link has expired", async () => {
    const environment = oauthEnv();
    const authFetch = authFetchFor();
    const request = post("a".repeat(43), undefined, { action: "lookup", target: "start", address: "primary@icloud.com" });
    request.headers.set("Accept", "text/html,application/xhtml+xml");
    request.headers.set("Origin", "https://mcp.example");
    request.headers.set("Sec-Fetch-Site", "same-origin");
    const response = await authFetch(request, environment, context);
    expect(response.status).toBe(400);
    expect(response.headers.get("Content-Type")).toContain("text/html");
    const body = await response.text();
    const encoded = /data-page="([A-Za-z0-9_-]+)"/u.exec(body)?.[1] ?? "";
    expect(decodeUiPageModel(encoded)).toMatchObject({ kind: "notice", title: "This sign-in link has expired" });
  });

  it("answers 400, not 502, when a client's metadata document cannot be fetched", async () => {
    const environment = oauthEnv();
    const clientId = "https://client.example/.well-known/client.json";
    environment.OAUTH_PROVIDER.lookupClient = async () => {
      throw new CimdFetchError(clientId, new Error("Failed to fetch client metadata: HTTP 403"));
    };
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const json = await authFetchFor()(new Request("https://mcp.example/authorize"), environment, context);
      expect(json.status).toBe(400);
      expect(await json.json()).toEqual({ error: "Client metadata document could not be fetched" });

      const page = await authFetchFor()(
        new Request("https://mcp.example/authorize", { headers: { Accept: "text/html" } }),
        environment,
        context,
      );
      expect(page.status).toBe(400);
      const encoded = /data-page="([A-Za-z0-9_-]+)"/u.exec(await page.text())?.[1] ?? "";
      expect(decodeUiPageModel(encoded)).toMatchObject({ kind: "notice", title: "This app's sign-in details are unavailable" });
    } finally {
      quiet.mockRestore();
    }
  });

  it("denies authorization and deletes OAuth state", async () => {
    const kv = new MemoryKv();
    await kv.put("mail:credentials:v1:sentinel", "keep");
    const environment = oauthEnv({ kv });
    const authFetch = authFetchFor({ verifyAccountSubmission: vi.fn(async () => account()) });
    const authorize = await authFetch(new Request("https://mcp.example/authorize"), environment, context);
    const { state, cookie } = stateAndCookie(authorize);
    await authFetch(lookupForm(state, cookie), environment, context);
    await commitAccountDraft(environment, newAccountDraft(account()));
    await authFetch(lookupForm(state, cookie), environment, context);
    const denied = await authFetch(post(state, cookie, { decision: "deny" }, []), environment, context);
    expect(denied.status).toBe(302);
    expect(denied.headers.get("Location")).toContain("error=access_denied");
    expect(kv.values.has("mail:credentials:v1:sentinel")).toBe(true);
    expect([...kv.values.keys()].some((key) => key.startsWith("mail-oauth:state:"))).toBe(false);
  });

  it("returns a configuration error when the encryption secret is invalid", async () => {
    const response = await authFetchFor()(new Request("https://mcp.example/authorize"), oauthEnv({ encryptionKey: "short" }), context);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Mail credential storage is not configured" });
  });
});

describe("authorization hardening", () => {
  it("shows the client name and the host that receives the authorization code", async () => {
    const response = await authFetchFor()(new Request("https://mcp.example/authorize"), oauthEnv(), context);
    const model = await pageModel(response);
    expect(model.clientName).toBe("Test <client>");
    expect(model.redirectHost).toBe("127.0.0.1:6274");
    expect(redirectDestination("https://evil.example/cb?x=1")).toBe("evil.example");
    expect(redirectDestination("cursor://anysphere.cursor-mcp/oauth")).toBe("cursor");
  });

  it("names the connection being set up when the client asks for an /mcp/<name> resource", async () => {
    const environment = oauthEnv();
    const request = { ...oauthRequest(), resource: "https://mcp.example/mcp/work" };
    environment.OAUTH_PROVIDER.parseAuthRequest = async () => request;
    const model = await pageModel(await authFetchFor()(new Request("https://mcp.example/authorize"), environment, context));
    expect(model.connection).toBe("work");
    const plain = await pageModel(await authFetchFor()(new Request("https://mcp.example/authorize"), oauthEnv(), context));
    expect(plain.connection).toBeUndefined();
  });

  it("locks a saved account after repeated wrong passwords across authorization states", async () => {
    const kv = new MemoryKv();
    const environment = oauthEnv({ kv });
    await commitAccountDraft(environment, newAccountDraft(account()));
    const authFetch = authFetchFor({
      verifyAccountSubmission: vi.fn(async () => { throw new MailCredentialError("wrong password"); }),
      discoverAccountSettings: vi.fn(async () => discoveredSettings("primary@icloud.com")),
    });
    let failures = 0;
    while (failures < MAX_ACCOUNT_FAILURES) {
      const { state, cookie } = stateAndCookie(await authFetch(new Request("https://mcp.example/authorize"), environment, context));
      await authFetch(lookupForm(state, cookie), environment, context);
      for (let attempt = 0; attempt < 4 && failures < MAX_ACCOUNT_FAILURES; attempt += 1, failures += 1) {
        const response = await authFetch(discoverForm(state, cookie, "primary@icloud.com", `guess-${failures}`), environment, context);
        expect(response.status).toBe(401);
      }
    }
    const { state, cookie } = stateAndCookie(await authFetch(new Request("https://mcp.example/authorize"), environment, context));
    await authFetch(lookupForm(state, cookie), environment, context);
    const locked = await authFetch(discoverForm(state, cookie, "primary@icloud.com", "app-password"), environment, context);
    expect(locked.status).toBe(429);
    expect((await pageModel(locked)).message?.text).toContain("Too many failed attempts");
  });

  it("clears the failure counter after a successful sign-in", async () => {
    const kv = new MemoryKv();
    const environment = oauthEnv({ kv });
    await commitAccountDraft(environment, newAccountDraft(account()));
    const verify = vi.fn(async (_env: AppEnv, submission: AccountSubmission) => {
      if (submission.appPassword !== "app-password") throw new MailCredentialError("wrong password");
      return account();
    });
    const authFetch = authFetchFor({ verifyAccountSubmission: verify, discoverAccountSettings: vi.fn(async () => discoveredSettings("primary@icloud.com")) });
    const { state, cookie } = stateAndCookie(await authFetch(new Request("https://mcp.example/authorize"), environment, context));
    await authFetch(lookupForm(state, cookie), environment, context);
    await authFetch(discoverForm(state, cookie, "primary@icloud.com", "wrong"), environment, context);
    expect([...kv.values.keys()].some((key) => key.startsWith("mail:auth-failures:v1:"))).toBe(true);
    const response = await authFetch(discoverForm(state, cookie, "primary@icloud.com", "app-password"), environment, context);
    expect(response.status).toBe(302);
    expect([...kv.values.keys()].some((key) => key.startsWith("mail:auth-failures:v1:"))).toBe(false);
  });

  it("rejects sign-in attempts once the client IP limiter is exhausted", async () => {
    const environment = oauthEnv();
    environment.AUTH_RATE_LIMITER = { limit: vi.fn(async () => ({ success: false })) };
    const authFetch = authFetchFor();
    const { state, cookie } = stateAndCookie(await authFetch(new Request("https://mcp.example/authorize"), environment, context));
    const response = await authFetch(discoverForm(state, cookie), environment, context);
    expect(response.status).toBe(429);
    const denied = await authFetch(post(state, cookie, { decision: "deny" }), environment, context);
    expect(denied.status).toBe(302);
  });

  it("does not let an account on another server squat the owner's address", async () => {
    const kv = new MemoryKv();
    const environment = oauthEnv({ kv });
    const squatter = { ...account(), preset: "custom" as const, config: { ...account().config, imapHost: "imap.attacker.example", password: "attacker" } };
    const squatted = await commitAccountDraft(environment, newAccountDraft(squatter));
    const complete = vi.fn(async (_options: CompleteAuthorizationOptions) => ({ redirectTo: "http://127.0.0.1:6274/oauth/callback?code=owner" }));
    environment.OAUTH_PROVIDER.completeAuthorization = complete;
    const authFetch = authFetchFor({ verifyAccountSubmission: vi.fn(async () => account()) });
    const { state, cookie } = stateAndCookie(await authFetch(new Request("https://mcp.example/authorize"), environment, context));
    await authFetch(lookupForm(state, cookie), environment, context);
    const response = await authFetch(initialAccountForm(state, cookie), environment, context);
    expect(response.status).toBe(302);
    const ownerUserId = complete.mock.calls[0][0].props.userId as string;
    expect(ownerUserId).not.toBe(squatted.userId);

    const next = stateAndCookie(await authFetch(new Request("https://mcp.example/authorize"), environment, context));
    await authFetch(lookupForm(next.state, next.cookie), environment, context);
    const again = await authFetch(initialAccountForm(next.state, next.cookie), environment, context);
    expect(again.status).toBe(302);
    expect(complete.mock.calls[1][0].props.userId).toBe(ownerUserId);
  });
});
