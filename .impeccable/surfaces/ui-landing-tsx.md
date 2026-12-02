---
version: 1
slug: "ui-landing-tsx"
primary_target: "ui/landing.tsx"
related_targets: ["ui/main.tsx"]
---

# Surface: landing page and sign-in wizard

Scope: `ui/landing.tsx` (Persuade) and `ui/main.tsx` sign-in wizard (Operate), one shared world.
Audience: account owner connecting their mailbox to an agent. Landing action: copy this instance's /mcp address. Wizard task: sign in to one email account and grant the agent access.
Constraints: CSP self-only (fonts must be bundled, font-src 'self'), lowercase "mailboxer", navy logo, no invented claims.
Build path: code-led (no image generation available).

## Direction contract

THESIS: mailboxer is a Paris pneumatic post for agents: the agent's request travels a tube to your own mailbox and the answer comes straight back. The page refuses the dev-tool hero (headline, subcopy, button, card row) and the cream editorial page.
OWN-WORLD: "petit bleu" carte-lettre blue card stock as the full ground, navy printing ink for rules, labels and numbered boxes, typewriter text for anything the person types or copies, violet cancellation-stamp ink reserved for the one action per screen. Perforated tear edges, ruled entry lines, a tube-network line diagram. Schibsted Grotesk for printed form text, Courier Prime for typed text.
STORY: the visitor sees a card already addressed to their mailbox, understands that their agent sends requests through this one address, copies it, follows the routing steps for their agent, and reads the fine print about what travels and what is kept.
FIRST VIEWPORT: a large card on the blue field; printed heading "Give your agent a mailbox." top left of the card; the addressee line holds the /mcp address in typewriter at reading size with the violet "Copy" stamp at its right end; a tube line runs from "your agent" through "mailboxer" to Mail, Calendar, Contacts stations along the card's lower band.
FORM: grounded candidate 7 of 7 (Paris pneumatic post, carte-lettre pneumatique). seed:0d7f2095abdf3986
RAISES: from the glazier partition, colour is reserved: violet appears only on the screen's single action. From Du Bois, the blue is committed as the full field, never an accent. From the oscilloscope bench, every element sits on one ruled baseline grid, like a printed form.
SIGNATURE INTERACTION: submitting a wizard step stamps the card ("Checking" in violet, slight rotation) while the server verifies; copying stamps "Copied".
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
