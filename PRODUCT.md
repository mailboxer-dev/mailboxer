# Product

<!-- impeccable:product-schema 1 -->

_Written from repository evidence and the owner's requests in the project thread (2026-12-02). Facts marked (inferred) were not confirmed by the owner yet._

## Platform

web

## Users

- **Account owner connecting their mailbox.** Someone who uses ChatGPT, Claude, Codex or another MCP client and wants it to read and act on their own email, calendars and contacts. They arrive on the landing page from a link or from their agent, then pass through the sign-in wizard while their agent waits. The most anxious moment is typing an email password (an Apple app-specific password for iCloud) into a page served by a third-party server.
- **Self-hoster** (inferred secondary audience): a developer deciding whether to deploy their own instance on Cloudflare.

## Product Purpose

mailboxer is an always-on MCP server that connects one email account per connection (mail, calendars, contacts) to any agent. Success: the person copies the instance address into their agent, signs in once, and can then ask their agent things like "what needs my reply today?".

## Positioning

- Uses the person's own existing accounts directly (IMAP, SMTP, CalDAV, CardDAV). It is not a second inbox and keeps no copy of messages.
- iCloud works out of the box. Other providers' settings are discovered automatically when possible.
- Open source and self-hostable on the person's own Cloudflare account. Each running instance serves its own landing and sign-in pages.
- Competitor named by the owner: CloudPost.

## Operating Context

- The landing page is served by each instance at its own origin. It shows that instance's `/mcp` address and a setup prompt pointing to its `setup.md`.
- The sign-in wizard runs inside an OAuth authorization flow started by the agent: email, then password (or new password), then a settings form when discovery is incomplete.
- Page CSP: `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'`. No external fonts, scripts or images. Assets must be bundled.

## Capabilities and Constraints

- OAuth scopes: `mail.read`, `mail.write`, `calendar.read`, `calendar.write`, `contacts.read`, `contacts.write`. The agent can send, move and delete mail and edit calendar items and contacts. Copy must never imply read-only access.
- Credentials are encrypted with the instance's key before being stored in Cloudflare KV.
- Sign-in attempts are limited; authorization state expires.
- One account per MCP connection. Extra accounts use named addresses such as `/mcp/work`.

## Brand Commitments

- Name: **mailboxer**, written lowercase (README, logo).
- Logo: `ui/public/mailboxer-logo.png`, a navy (#062b66) mailbox mark with the lowercase wordmark.
- Owner feedback: the previous illustrated, card-based version read as "vibe-coded"; the owner wants something simpler, less generic, and genuinely beautiful.

## Evidence on Hand

- No testimonials, user counts, benchmarks or pricing. Do not invent any.
- Real content: supported agents (ChatGPT, Claude, Codex, Pi), the menu paths to add a custom connector, the iCloud app-specific password flow.

## Product Principles

1. Honest about access: say exactly what the agent will be able to do and where the password is stored.
2. One account, one connection, one clear action per screen.
3. The instance's own address is the product's handle; make it easy to read, verify and copy.
4. Self-hosting is a first-class path, not an afterthought.

## Accessibility & Inclusion

WCAG 2.1 AA for both surfaces (inferred). Keyboard and screen-reader support for the whole sign-in flow.
