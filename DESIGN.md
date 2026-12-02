---
name: mailboxer
description: A Paris pneumatic letter-card ("petit bleu") printed on blue stock, with navy form ink, typed text and one violet cancellation stamp per screen.
colors:
  card-stock: "#c9dcef"
  card-light: "#dde9f6"
  ink: "#0a2a5e"
  ink-soft: "#33507d"
  rule: "#7f9cc3"
  stamp: "#4f2fa0"
  stamp-ink: "#f4f0ff"
  strip: "#f6f3ea"
  correction: "#9c1c1c"
typography:
  display:
    fontFamily: "Schibsted Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(2.75rem, 7vw, 5.25rem)"
    fontWeight: 700
    lineHeight: 0.98
    letterSpacing: "-0.035em"
  headline:
    fontFamily: "Schibsted Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "2.375rem"
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: "-0.025em"
  title:
    fontFamily: "Schibsted Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.015em"
  lede:
    fontFamily: "Schibsted Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 400
    lineHeight: 1.6
  body:
    fontFamily: "Schibsted Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: "28px"
  label:
    fontFamily: "Schibsted Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: 1.4
  caption:
    fontFamily: "Schibsted Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.45
  stamp-label:
    fontFamily: "Schibsted Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "0.06em"
  typed:
    fontFamily: "Courier Prime, Courier New, ui-monospace, monospace"
    fontSize: "1.0625rem"
    fontWeight: 400
    lineHeight: 1.5
  typed-address:
    fontFamily: "Courier Prime, Courier New, ui-monospace, monospace"
    fontSize: "clamp(1.05rem, 2.4vw, 1.5rem)"
    fontWeight: 400
    lineHeight: 1.375
rounded:
  none: "0px"
  stamp: "3px"
spacing:
  gutter-mobile: "16px"
  gutter-desktop: "32px"
  stack-sm: "16px"
  stack-md: "24px"
  stack-lg: "48px"
  section: "56px"
  container: "66rem"
  form-card: "34rem"
  form-card-wide: "40rem"
components:
  stamp-primary:
    backgroundColor: "{colors.stamp}"
    textColor: "{colors.stamp-ink}"
    typography: "{typography.stamp-label}"
    rounded: "{rounded.stamp}"
    padding: "0 24px"
    height: "52px"
  stamp-outline:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.stamp-label}"
    rounded: "{rounded.stamp}"
    padding: "0 20px"
    height: "44px"
  typed-field:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.typed}"
    rounded: "{rounded.none}"
    padding: "0 2px"
    height: "44px"
  postal-card:
    backgroundColor: "{colors.card-light}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "40px 24px 24px"
  tape:
    backgroundColor: "{colors.strip}"
    textColor: "{colors.ink}"
    typography: "{typography.typed}"
    rounded: "{rounded.none}"
    padding: "8px 16px"
  number-box:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    size: "24px"
  number-box-done:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.card-light}"
    rounded: "{rounded.none}"
    size: "24px"
  printed-check:
    backgroundColor: "{colors.card-light}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    size: "20px"
  notice-error:
    backgroundColor: "transparent"
    textColor: "{colors.correction}"
    rounded: "{rounded.none}"
    padding: "12px 16px"
---

# Design System: mailboxer

## Overview

**Creative North Star: "The Petit Bleu"**

Every surface is a Paris pneumatic letter-card: blue card stock as the whole ground, a lighter printed face with a perforated top edge, a navy double frame, and form text printed in navy ink. What the person types or copies arrives as typewriter text, either on a ruled entry line or on a pasted cream telegram strip. The one action on each screen is a violet cancellation stamp. The system is a printed form, not a web app skin: flat paper, hairline rules, square corners, and a single coloured mark that says "do this".

Density is calm and form-like. Sections are separated by printed rules rather than boxes; content sits on a left-label, right-content grid like the fields of a postal form. The tube-network line diagram is the one illustration, drawn in the same navy ink as the rules, with a violet capsule that runs the route to each service in turn.

Motion is mechanical and brief: the stamp presses (rotates and shrinks a little) and its new label lands like a postmark; a small capsule runs the route to each service in turn. All of it collapses under reduced motion.

**Key Characteristics:**
- Blue stock is the full field, never an accent.
- Navy ink carries all text, rules, controls, numbered boxes and the tube diagram.
- Violet appears once per screen, on the primary stamp, plus transient focus, caret and selection.
- Two voices of type: printed form (Schibsted Grotesk) and typed text (Courier Prime).
- Square paper geometry; the only rounding is the stamp's 3px corner.

## Colors

A cool, low-chroma blue paper palette printed in one navy ink, with a single saturated violet held in reserve.

### Primary
- **Cancellation Violet** (stamp): fill of the one primary action per screen (Copy address, Connect account, Continue), the capsule in the tube diagram, the focus outline, the input caret, the focused field's underline and wash, and text selection.
- **Stamp Paper** (stamp-ink): label colour on violet, and the inner ring that makes the stamp read as a double-ruled impression.

### Neutral
- **Petit Bleu Stock** (card-stock): page background everywhere; also punches the perforation holes along a card's top edge.
- **Printed Face** (card-light): the lighter card face, checkbox ground, and the knock-out colour inside tube stations.
- **Navy Printing Ink** (ink): all primary text, headings, the card's double frame, field underlines, section rules (often at 40 to 50% opacity), secondary actions, numbered boxes, the tube diagram.
- **Faded Ink** (ink-soft): supporting copy, hints, placeholders, inactive tabs and inactive step labels.
- **Light Rule** (rule): card border and the border of pending number boxes.
- **Telegram Strip** (strip): the cream pasted strip that carries typed text.
- **Correction Red** (correction): error notice border and text, invalid field underline. Never decorative.

### Named Rules
**The One Stamp Rule.** Violet is reserved for the single primary action on a screen, plus transient focus, caret and selection. Secondary actions and controls (outline stamps, text actions, tabs, checkboxes, step boxes) are navy ink.

**The Full Field Rule.** The blue stock is the ground of every page. Do not introduce white or cream page backgrounds; cream exists only as a strip of tape.

## Typography

**Display Font:** Schibsted Grotesk (variable 400 to 900, self-hosted, with ui-sans-serif, system-ui fallback)
**Body Font:** Schibsted Grotesk
**Typed Font:** Courier Prime (400 and 700, self-hosted, with Courier New, ui-monospace fallback)

Both faces are bundled under the site's own origin because the CSP allows fonts from self only.

**Character:** a sturdy newspaper grotesk for everything printed on the form, against a typewriter face for everything the person writes or copies. The contrast tells you at a glance which text is the form and which text is yours.

### Hierarchy
- **Display** (700, fluid 2.75 to 5.25rem, line-height 0.98, tight tracking): the landing card's heading only, capped near 14ch.
- **Headline** (700, 2rem on mobile, 2.375rem from sm, line-height 1.1): wizard and notice page titles.
- **Title** (600, 1.375rem, slight negative tracking): left-column row headings on the landing page.
- **Lede** (400, 19 to 20px, 32px line): the paragraph under the display heading, in faded ink, about 34rem wide.
- **Body** (400, 17px, 28px line): running copy, step text, lists, kept to about 40rem.
- **Label** (600, 15px): field labels and small printed captions such as "Your mailboxer address".
- **Caption** (400, 14px, 1.45): hints, step trail, footer.
- **Stamp label** (800, 15 to 17px, uppercase, +0.06em): text on stamps.
- **Typed** (Courier Prime 400, 17px): field values, placeholders, prompts on tape, hosts and addresses inline. The landing address sets larger and fluid (1.05 to 1.5rem). Inline addresses in sentences take 700.

### Named Rules
**The Typed Text Rule.** Courier Prime is only for text the person types or copies: addresses, prompts, field values, hosts. Printed form text, including stamp labels, headings and labels, is Schibsted Grotesk.

**The Stamp Label Rule.** Stamp labels are Schibsted Grotesk, uppercase, tracked +0.06em, heavy (800). No other text in the system is uppercase.

## Layout

The landing page is a single column inside a 66rem container with 16px gutters on mobile and 32px from sm. Below the hero card, content runs as printed form rows: each row opens with a full-width ink rule (ink at 40%), puts its title in a 15rem left column and its content in a right column capped at 40rem, with 48px row padding (56px from md). Below md the row stacks title over content.

The sign-in wizard and notice page are a single centred card, 34rem wide (40rem for the settings step), with a logo and the instance host above it. Inside the card, the printed double frame holds the content with 20 to 32px padding.

Vertical rhythm steps in 16, 24, 48 and 56px; groups inside a card are separated by dashed ink rules. Field pairs (host and port) sit on a two-column grid with a 6.5rem port column from sm and stack on mobile. The tube diagram has a horizontal version from sm and a vertical version below it.

## Elevation & Depth

Paper on paper. Depth comes from one lifted card on the blue field and thin pasted strips; nothing floats.

### Shadow Vocabulary
- **Card lift** (`0 1px 0 rgba(10,42,94,0.08), 0 18px 40px -24px rgba(10,42,94,0.45)`): the postal card only, a soft navy-tinted fall under its lower edge.
- **Tape pasted** (`0 1px 1px rgba(10,42,94,0.18)`): the cream strip, just enough to read as glued on.

### Named Rules
**The One Sheet Rule.** A screen has at most one lifted card. Rows, notices and groups inside or below it are flat and divided by rules, not by more cards.

## Shapes

Square paper geometry. Cards, fields, tape, number boxes and checkboxes have no rounding; the stamp has a barely softened 3px corner, like a rubber stamp's edge. The card's top edge is perforated: a repeating row of half-circle punches (12px holes on an 18px pitch) cut in the stock colour. Inside the card, a double ink frame (1px border plus a 1px outline offset by 3px) echoes the printed border of the original letter-cards. Stamps repeat the double ring as inset strokes. Tape strips sit slightly rotated (within about 0.6deg) and staggered when they form a list.

## Components

### Buttons (Stamps)
- **Shape:** near-square (3px), minimum 44px tall (48 to 52px on the main action), 20 to 24px side padding, double inset ring.
- **Primary stamp:** violet fill, stamp-paper label and inner ring. One per screen. Full width in the wizard; at the end of the addressee line on the landing card.
- **Hover:** violet darkens about 12% toward black.
- **Press / pending:** rotates -2.5deg and scales to 0.97 (160ms, ease-out-expo); the new label ("Copied", "Checking") lands with the postmark animation (scale 1.6 to 1, settling at -4deg, 360ms).
- **Outline stamp:** transparent with a navy triple ring and navy label, for secondary copy actions (Copy prompt). Hover is a 7% ink wash.
- **Text actions:** navy, semibold, underlined; cancel actions in faded ink with underline on hover.

### Inputs / Fields
- **Style:** typed entry on a ruled line: no box, 1.5px navy underline, transparent ground, Courier Prime 17px, 44px tall, square.
- **Focus:** underline turns violet and thickens, with a faint 6% violet wash behind the field; caret is violet.
- **Error:** underline turns correction red; the message appears above the form in a 1.5px correction-red bordered notice.
- **Select:** same ruled line with a small drawn navy chevron.
- **Checkbox:** 20px square printed box, navy 1.5px border on the card face; checked shows a navy tick that scales in (140ms).

### Cards / Containers
- **Postal card:** lighter face on the stock, 1px light-rule border, perforated top edge, card-lift shadow, wrapping a printed double frame. One per screen.
- **Notice:** rule-bordered block (correction red for errors, ink at 50% for status), no fill.

### Tape (Telegram Strip)
Cream strip with typed Courier Prime text, a pasted shadow and slight rotation. Holds typed text only: example requests and the copyable setup prompt. The one exception is the client consent notice at the top of the wizard, which uses the strip in Schibsted Grotesk to mark it as a message attached to the card from outside.

### Number Boxes
24px square printed boxes with a bold typed numeral. Navy border when current or reachable, light-rule border with faded numeral when pending, solid navy with face-coloured numeral when done. Used for the setup steps and the sign-in step trail.

### Navigation
- **Header:** logo at left, two faded-ink text links at right that turn navy and underline on hover.
- **Agent tabs:** a row of printed square markers with labels; the selected one is a filled navy square with a face-coloured centre and navy label, others are empty with faded labels. Arrow, Home and End keys move between tabs.

### Tube Route (Signature)
A line diagram of the pneumatic route: a thick navy tube from "Your agent" to "mailboxer" (with a dotted bore in the face colour, captioned "MCP, one sign-in"), branching on curves to Mail, Calendar and Contacts stations, each with its protocol (IMAP + SMTP, CalDAV, CardDAV) printed under it in faded ink. Station names print in Schibsted 600; hosts and agent names under them are typed. A short violet capsule (a stroke dash, animated from the stylesheet because the CSP forbids inline styles) runs from the agent to each service in turn, 1.8s per run on a 9s loop, and is hidden under reduced motion. A faded-ink caption under the diagram names the supported providers. Horizontal from sm, vertical below.

### Named Rules
**The Real Sequence Rule.** Numbered boxes appear only where order is real (setup steps, sign-in steps). Never number unordered lists, features or sections.

**The Strip Holds Typing Rule.** The cream strip carries typed or copyable text only. The client consent notice is the single sanctioned exception.

## Do's and Don'ts

### Do:
- **Do** keep the blue stock as the full page ground on every screen.
- **Do** give each screen exactly one violet stamp for its primary action, and make every other control navy ink.
- **Do** set anything the person types or copies (addresses, prompts, field values, hosts) in Courier Prime, and everything printed in Schibsted Grotesk.
- **Do** use ruled-line fields with a navy underline that turns violet on focus.
- **Do** separate sections and groups with printed ink rules (solid between rows, dashed inside a card).
- **Do** self-host every font and asset; the CSP allows only the site's own origin.
- **Do** honour reduced motion: the stamp press, postmark landing and capsule run all collapse.

### Don't:
- **Don't** use violet for secondary actions, links, tabs, checkboxes, step boxes or decoration.
- **Don't** set stamp labels, headings or form labels in Courier Prime.
- **Don't** put printed form copy on the cream strip; it holds typed text (the client consent notice is the only exception).
- **Don't** number things that are not a real sequence.
- **Don't** stack cards or add a second lifted card to a screen.
- **Don't** round corners beyond the stamp's 3px.
- **Don't** introduce white or cream page backgrounds or a second accent colour.
