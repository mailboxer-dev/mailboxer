import type { DocumentSlug } from "./auth-ui";

/** Public pages, in the order they appear in the sitemap. */
export const DOCUMENT_SLUGS: readonly DocumentSlug[] = ["docs", "privacy", "terms", "support"];

export function robotsText(origin: string): string {
  return [
    "User-agent: *",
    "Allow: /",
    "Disallow: /authorize",
    "Disallow: /oauth/",
    "Disallow: /mcp",
    "",
    `Sitemap: ${new URL("/sitemap.xml", origin).toString()}`,
    "",
  ].join("\n");
}

function escapeXml(value: string): string {
  return value.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;");
}

export function sitemapXml(origin: string, slugs: readonly DocumentSlug[]): string {
  const urls = ["/", ...slugs.map((slug) => `/${slug}`)]
    .map((path) => `  <url><loc>${escapeXml(new URL(path, origin).toString())}</loc></url>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

/** A short plain-text description for agents and AI search (https://llmstxt.org). */
export function llmsText(origin: string): string {
  const url = (path: string) => new URL(path, origin).toString();
  return `# mailboxer

> mailboxer is an open-source remote MCP server that connects an AI agent (ChatGPT, Claude, Codex, or any MCP client) to the user's own email, calendars, and contacts over IMAP, SMTP, CalDAV, and CardDAV. iCloud works out of the box; other providers are configured automatically when possible.

- MCP endpoint (Streamable HTTP, OAuth 2.1 with dynamic client registration): ${url("/mcp")}
- One email account per connection. Scopes: mail.read, mail.write, calendar.read, calendar.write, contacts.read, contacts.write.
- Messages, events, and contacts are read live from the provider and are not stored. Sign-in details are encrypted at rest.

## Docs

- [Documentation](${url("/docs")}): setup for each agent, the full tool list, and troubleshooting
- [Agent setup steps](${url("/agent-setup/prompt.md")}): instructions an agent can follow to add mailboxer to itself
- [Privacy policy](${url("/privacy")})
- [Terms of service](${url("/terms")})
- [Support](${url("/support")})

## Optional

- [Source code and self-hosting guide](https://github.com/mailboxer-dev/mailboxer)
`;
}
