---
version: alpha
name: Siaga
description: "An operations desk for disaster-message triage, by night or by daylight: calm, precise and checkable. In the dark theme a near-black canvas (#0B0D10) carries two charcoal surfaces (#12151A, #191D24) edged in hairlines, light text (#ECEEF1) and a dim tier (#9AA3AF); in the light theme a cool gray canvas (#F4F6F8) carries white cards with near-black text (#11151B). One motif runs through both screens, the threshold line τ, drawn in signal yellow (#FFD23F, on light a darker #B27600), which otherwise marks only the primary action and the focus ring. Emergency red (#FF5B3A) is spent on P0 messages and the guarantee alarm, verify cyan (#5CC8E0) on audit samples, guarantee status, data-origin labels and the check of a draft, and every color comes with text or an icon. Headings are Barlow Condensed 600 in sentence case, text and UI Public Sans, numbers JetBrains Mono with tabular figures. The landing page proves the guarantee in one animated scroll; the console stays dense and quiet and moves only when a state changes."

colors:
  canvas: "#0B0D10"
  surface-1: "#12151A"
  surface-2: "#191D24"
  ink: "#ECEEF1"
  ink-dim: "#9AA3AF"
  signal: "#FFD23F"
  signal-fill: "#FFD23F"
  on-signal: "#0B0D10"
  emergency: "#FF5B3A"
  on-emergency: "#0B0D10"
  verify: "#5CC8E0"
  hairline: "#2A3039"
  control-border: "#686F77"

colors-light:
  canvas: "#F4F6F8"
  surface-1: "#FFFFFF"
  surface-2: "#E9EDF2"
  ink: "#11151B"
  ink-dim: "#495360"
  signal: "#B27600"
  signal-fill: "#FFD23F"
  on-signal: "#0B0D10"
  emergency: "#C43012"
  on-emergency: "#FFFFFF"
  verify: "#0A697E"
  hairline: "#D0D7E0"
  control-border: "#707A86"

typography:
  display-xl:
    fontFamily: Barlow Condensed
    fontSize: 80px
    fontWeight: 600
    lineHeight: 1.0
    letterSpacing: -0.5px
  display-lg:
    fontFamily: Barlow Condensed
    fontSize: 56px
    fontWeight: 600
    lineHeight: 1.05
    letterSpacing: -0.25px
  display-md:
    fontFamily: Barlow Condensed
    fontSize: 36px
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: 0
  title:
    fontFamily: Barlow Condensed
    fontSize: 20px
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: 0
  body-lg:
    fontFamily: Public Sans Variable
    fontSize: 18px
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: 0
  body:
    fontFamily: Public Sans Variable
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: 0
  body-sm:
    fontFamily: Public Sans Variable
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.45
    letterSpacing: 0
  label:
    fontFamily: Public Sans Variable
    fontSize: 12px
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: 0
  caption:
    fontFamily: Public Sans Variable
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.4
    letterSpacing: 0
  button:
    fontFamily: Public Sans Variable
    fontSize: 14px
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: 0
  numeral-lg:
    fontFamily: JetBrains Mono Variable
    fontSize: 40px
    fontWeight: 500
    lineHeight: 1.0
    letterSpacing: 0
    fontFeature: '"tnum"'
  numeral:
    fontFamily: JetBrains Mono Variable
    fontSize: 14px
    fontWeight: 500
    lineHeight: 1.3
    letterSpacing: 0
    fontFeature: '"tnum"'
  numeral-sm:
    fontFamily: JetBrains Mono Variable
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.3
    letterSpacing: 0
    fontFeature: '"tnum"'

rounded:
  xs: 2px
  sm: 4px
  md: 6px
  lg: 8px
  xl: 12px
  pill: 9999px
  full: 9999px

spacing:
  xxs: 4px
  xs: 8px
  sm: 12px
  md: 16px
  lg: 24px
  xl: 32px
  xxl: 48px
  section: 96px

components:
  brand-mark:
    backgroundColor: "{colors.surface-1}"
    borderColor: "{colors.hairline}"
    textColor: "{colors.ink}"
    lineColor: "{colors.signal}"
    edgeColor: "{colors.emergency}"
    rounded: "{rounded.md}"
    size: 26px
  button-primary:
    backgroundColor: "{colors.signal-fill}"
    textColor: "{colors.on-signal}"
    borderColor: "{colors.signal}"
    typography: "{typography.button}"
    rounded: "{rounded.md}"
    padding: 8px 16px
    height: 36px
  button-secondary:
    backgroundColor: "{colors.surface-1}"
    textColor: "{colors.ink}"
    borderColor: "{colors.control-border}"
    typography: "{typography.button}"
    rounded: "{rounded.md}"
    padding: 8px 14px
    height: 36px
  button-secondary-disabled:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink-dim}"
    borderColor: "{colors.hairline}"
  queue-card:
    backgroundColor: "{colors.surface-1}"
    textColor: "{colors.ink}"
    borderColor: "{colors.hairline}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.lg}"
    padding: 12px 16px
  queue-card-urgent:
    backgroundColor: "{colors.surface-1}"
    edgeColor: "{colors.emergency}"
  queue-card-actioned:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink-dim}"
    edgeColor: "{colors.control-border}"
  queue-card-check:
    backgroundColor: "{colors.surface-1}"
    edgeColor: "{colors.ink-dim}"
  queue-card-audit:
    backgroundColor: "{colors.surface-1}"
    borderColor: "{colors.verify}"
    edgeColor: "{colors.verify}"
  draft-card:
    backgroundColor: "{colors.surface-1}"
    textColor: "{colors.ink}"
    borderColor: "{colors.hairline}"
    edgeColor: "{colors.ink}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.lg}"
    padding: 8px 16px 12px 20px
  draft-card-ended:
    backgroundColor: "{colors.surface-1}"
    edgeColor: "{colors.control-border}"
  class-chip:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: 2px 8px
  llm-urgency-chip:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    borderColor: "{colors.control-border}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: 2px 8px
  llm-badge:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.canvas}"
    typography: "{typography.label}"
    rounded: "{rounded.xs}"
    padding: 0 6px
  threshold-line:
    backgroundColor: "{colors.signal}"
    textColor: "{colors.ink}"
    typography: "{typography.numeral-sm}"
    height: 2px
  alpha-option:
    backgroundColor: "{colors.surface-1}"
    textColor: "{colors.ink-dim}"
    borderColor: "{colors.control-border}"
    typography: "{typography.numeral}"
    rounded: "{rounded.md}"
    height: 36px
  alpha-option-selected:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.ink}"
    edgeColor: "{colors.signal}"
  alpha-option-unavailable:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink-dim}"
    borderColor: "{colors.hairline}"
  guarantee-panel:
    backgroundColor: "{colors.surface-1}"
    textColor: "{colors.ink}"
    borderColor: "{colors.hairline}"
    statusColor: "{colors.verify}"
    rounded: "{rounded.lg}"
    padding: 16px
  guarantee-panel-alarm:
    backgroundColor: "{colors.surface-1}"
    borderColor: "{colors.emergency}"
    edgeColor: "{colors.emergency}"
    statusColor: "{colors.emergency}"
  reconnect-banner:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.ink}"
    borderColor: "{colors.hairline}"
    typography: "{typography.body-sm}"
    height: 40px
  map-marker-urgent:
    backgroundColor: "{colors.emergency}"
    textColor: "{colors.on-emergency}"
    borderColor: "{colors.canvas}"
    typography: "{typography.numeral-sm}"
    rounded: "{rounded.full}"
    size: 24px
  map-marker-idle:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink-dim}"
    borderColor: "{colors.ink-dim}"
    typography: "{typography.numeral-sm}"
    rounded: "{rounded.full}"
    size: 24px
  origin-label:
    textColor: "{colors.verify}"
    borderColor: "{colors.verify}"
    typography: "{typography.label}"
    rounded: "{rounded.xs}"
    padding: 0 6px
  status-pill:
    backgroundColor: "{colors.surface-1}"
    textColor: "{colors.verify}"
    borderColor: "{colors.hairline}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.pill}"
    padding: 4px 12px
  timeline-dot:
    backgroundColor: "{colors.ink}"
    borderColor: "{colors.control-border}"
    rounded: "{rounded.full}"
    size: 10px
  text-input:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    borderColor: "{colors.control-border}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.md}"
    padding: 8px 12px
  footer-wordmark:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink-dim}"
    padding: 64px 32px
---

## Overview

Siaga is a disaster-message triage demo with two screens: an animated landing page that proves the guarantee in one scroll, and a calm operations console for real work. The direction is an operations desk, by night in the dark theme and by daylight in the light one: calm, precise and checkable. Every number on screen is imported from a result file committed to the repo, and every animation shows a mechanism or real data, never decoration.

The canvas `{colors.canvas}` is the desk. Cards and panels sit one or two steps up the surface ladder (`{colors.surface-1}`, `{colors.surface-2}`) with `{colors.hairline}` edges, and nothing casts a shadow. Three signal colors each have one job, and color always comes with text or an icon.

### The Threshold Line τ

Siaga has one motif: the threshold line τ, a horizontal line that separates the messages people read from the summary. It appears in the hero, the α dial, the result charts and the console queue.

In every visual that plots messages, the vertical axis is the gate score g = max(s₀/τ₀, s₁/τ₁) for the selected α; a guarantee that is inactive at that α is left out. The line sits at g = 1, so "above the line" is exactly the gate rule (s₀ ≥ τ₀ or s₁ ≥ τ₁). LLM promotion does not change g: a promoted card is shown above the line with an "LLM" badge. On the landing page a dot's color is its dataset label (red = P0) and its position is the gate decision, so a red dot below the line is a missed P0. In the console, red means the message is likely urgent.

**Key Characteristics:**
- A near-black or cool gray canvas, a two-step surface ladder and hairline edges; no shadows, no glow.
- One motif, the yellow τ line; yellow otherwise marks only the primary action and the focus ring.
- Red only for emergencies, cyan only for evidence; every color paired with text or an icon.
- Barlow Condensed headings in sentence case, Public Sans for text and UI, JetBrains Mono for every number.
- The landing page may be dramatic; the dense three-column console moves only to mark a change of state.
- Every number traces to a committed file, and data-origin labels say where each card came from.

## Colors

> Source: the Siaga UI specification for the dark palette; `hairline`, `control-border` and the light palette are set here. `src/shared/styles/tokens.css` holds the same values, with `--border` and `--input` for the two edges. A test compares the two files and checks the contrast of both palettes.

### Themes
The page follows the system's color scheme until the visitor picks a theme with the sun or moon button in the header; the choice is kept in the browser. `colors` is the dark palette (`html.dark`), `colors-light` the light one (`:root`). Every role below keeps its job in both, and each entry gives the dark value first.

### Signal Colors
- **Signal yellow** (`{colors.signal}` #FFD23F, light #B27600): the τ line, the edge of the primary action and the focus ring. Nothing else. On light surfaces the bright yellow measures 1.44:1 at most, so lines take the darker value there.
- **Signal fill** (`{colors.signal-fill}` #FFD23F in both): the fill of the primary action, always inside a 1px `{colors.signal}` edge. Text on it is `{colors.on-signal}`.
- **Emergency red** (`{colors.emergency}` #FF5B3A, light #C43012): P0 messages and the guarantee alarm. Nothing else. Text on a red fill is `{colors.on-emergency}`: near-black on the dark theme's red, white on the light theme's.
- **Verify cyan** (`{colors.verify}` #5CC8E0, light #0A697E): audit samples, guarantee status, data-origin labels, and the check of a draft with the words it relies on. Nothing else. Used as text, edges and small dots, never as a large fill.

### Surface
- **Canvas** (`{colors.canvas}` #0B0D10, light #F4F6F8): page background on both screens.
- **Surface 1** (`{colors.surface-1}` #12151A, light #FFFFFF): cards, panels, chart frames.
- **Surface 2** (`{colors.surface-2}` #191D24, light #E9EDF2): chips, selected and hovered items, the banner, map popups.
- **Hairline** (`{colors.hairline}` #2A3039, light #D0D7E0): 1px card edges, dividers, chart grid lines and the frame of the brand mark; decorative, never the only boundary of a control.
- **Control border** (`{colors.control-border}` #686F77, light #707A86): the 1px boundary of buttons, inputs and α options, at least 3:1 against every surface.

### Text
- **Ink** (`{colors.ink}` #ECEEF1, light #11151B): headings, body, numbers.
- **Ink dim** (`{colors.ink-dim}` #9AA3AF, light #495360): labels, captions, metadata, actioned cards, the gray map marker.

## Typography

### Font Family
All three are OFL-licensed and self-hosted through Fontsource; no request goes to Google Fonts.
- **Barlow Condensed** 600 (`@fontsource/barlow-condensed`): every heading, in sentence case. Barlow draws on California's public road signs and license plates.
- **Public Sans Variable**, 400 to 600 (`@fontsource-variable/public-sans`): text and UI. It comes from the US government's design team; with Barlow it gives a public-service tone, not a startup one.
- **JetBrains Mono Variable** (`@fontsource-variable/jetbrains-mono`): numbers, scores and times, always with tabular figures (`font-variant-numeric: tabular-nums`).

### Hierarchy

| Token | Family | Size | Weight | Line height | Tracking | Use |
|---|---|---|---|---|---|---|
| `{typography.display-xl}` | Barlow Condensed | 80px | 600 | 1.0 | -0.5px | Hero headline |
| `{typography.display-lg}` | Barlow Condensed | 56px | 600 | 1.05 | -0.25px | Landing section openers |
| `{typography.display-md}` | Barlow Condensed | 36px | 600 | 1.1 | 0 | Step and figure titles |
| `{typography.title}` | Barlow Condensed | 20px | 600 | 1.2 | 0 | Console panel titles |
| `{typography.body-lg}` | Public Sans | 18px | 400 | 1.55 | 0 | Hero subhead, landing lead |
| `{typography.body}` | Public Sans | 16px | 400 | 1.5 | 0 | Landing body |
| `{typography.body-sm}` | Public Sans | 14px | 400 | 1.45 | 0 | Message text, console body |
| `{typography.label}` | Public Sans | 12px | 600 | 1.3 | 0 | Chips, badges, origin labels, card status |
| `{typography.caption}` | Public Sans | 12px | 400 | 1.4 | 0 | Notes, attribution, help text |
| `{typography.button}` | Public Sans | 14px | 600 | 1.2 | 0 | Button labels |
| `{typography.numeral-lg}` | JetBrains Mono | 40px | 500 | 1.0 | 0 | Landing counters, result figures |
| `{typography.numeral}` | JetBrains Mono | 14px | 500 | 1.3 | 0 | g, scores, counts, α values |
| `{typography.numeral-sm}` | JetBrains Mono | 12px | 400 | 1.3 | 0 | Times, the τ label |

### Principles
- Sentence case everywhere, headings included. No all-caps labels and no positive letter-spacing.
- Weight carries hierarchy: 600 for headings, buttons and labels, 400 for reading text.
- A number is always mono, even inside a Public Sans sentence, so scores, counts and times line up.

## Layout

### Spacing System
- **Base unit**: 4px. Tokens: `{spacing.xxs}` 4px · `{spacing.xs}` 8px · `{spacing.sm}` 12px · `{spacing.md}` 16px · `{spacing.lg}` 24px · `{spacing.xl}` 32px · `{spacing.xxl}` 48px · `{spacing.section}` 96px.
- Console: cards pad 12px 16px with 8px between them; panels pad 16px.
- Landing: figure frames pad 24px; sections sit 96px apart.

### Grid & Container
- **Landing** (`/`): content up to 1152px on a 12-column grid with 24px gutters; prose stays under about 68 characters a line. The first screen holds the headline, "Open live console", "Take the tour", the status pill and the hero data canvas with its τ line, "Read by people" column, and three counters (scanned, read by people, urgent missed). The hero opens 14 s into its replay, so the first frame already shows posts and counts. The landing page never stands between a visitor and the console.
- **Report page** (`/report/<key>`): one column up to 448px, for a phone. The notice that nobody is sent, or on a desk's own server that nobody answers there, comes before the form, in ink on `{colors.surface-1}` and not in red, which stays with urgent posts; one primary button. When the map finds no town in a report, the question for it takes the form's place and gets the focus; skipping it is a ghost button.
- **Team page** (`/team/<key>`): the same column. An assignment is a card with its place as the heading, then what to do, then the reports. Its button is 48px high and as wide as the card, for a thumb in a glove. Only the first assignment nobody has answered has the primary one, and it stands first. Times are those of the phone, with their zone; the console keeps UTC.
- **Console** (`/console`): three columns on desktop. Queue left (starting width 400px), map center (fills), controls right (starting width 340px) with the two guarantees, the α dial, replay controls (event, speed, play, pause, stop), the LLM state badge and the "Simulate LLM down" button. Phones get tabs.

### Whitespace Philosophy
The canvas is the whitespace. The console stays dense and separates with hairlines and the surface ladder, not air; the landing page breathes, with one data visual holding each screen.

## Elevation & Depth

| Level | Treatment | Use |
|---|---|---|
| 0 Flat | `{colors.canvas}`, no border | Page, hero canvas, footer; actioned cards drop here but keep their hairline |
| 1 Panel | `{colors.surface-1}` + 1px `{colors.hairline}` | Queue cards, guarantee panel, chart frames |
| 2 Lift | `{colors.surface-2}` + 1px `{colors.hairline}` | Chips, selected α, hovered card, banner, map popup |
| Focus | 2px `{colors.signal}` outline, 2px offset | Every focusable element |
| Alarm | 1px `{colors.emergency}` border, 3px top edge | The guarantee panel in alarm, nothing else |

No shadows anywhere, map popups included: they separate from the basemap with `{colors.control-border}`. A hover or selection lift is a cross-fade of an overlay layer, because only opacity and transform animate. The hero data canvas and a real console screenshot are the only imagery.

## Shapes

### Border Radius Scale

| Token | Value | Use |
|---|---|---|
| `{rounded.xs}` | 2px | Origin labels, the LLM badge |
| `{rounded.sm}` | 4px | Class and urgency chips |
| `{rounded.md}` | 6px | Buttons, inputs, α options |
| `{rounded.lg}` | 8px | Cards, panels, the banner |
| `{rounded.xl}` | 12px | Landing figure frames, the console screenshot |
| `{rounded.pill}` | 9999px | The status pill only |
| `{rounded.full}` | 9999px | Dots, timeline dots, map markers |

The τ line is a solid 2px rule with square ends, always horizontal. Buttons are never pills.

## Components

### Brand Mark
**`brand-mark`**: an S cut in two by the τ line: the upper arm in ink with a red end for the urgent posts above the line, the lower arm in ink-dim for the summary below it, on a `{colors.surface-1}` tile with a `{colors.hairline}` frame. It stands left of the lowercase wordmark "siaga" in Barlow Condensed 600, and the two look the same in the landing header, the console header, the footer and the social image. The favicon is the mark alone. Where only one color is available, the bare mark is drawn in `currentColor`.

### Buttons
- **`button-primary`**: `{colors.signal-fill}` fill in a 1px `{colors.signal}` edge, `{colors.on-signal}` text, 36px tall, `{rounded.md}`. One per view: "Open live console" on the landing page, the button that starts the replay in the console, "Next" while the guided tour shows. Hover fades in a 12% ink overlay over `--dur-micro`; press scales to 0.98.
- **`button-secondary`**: `{colors.surface-1}`, `{colors.ink}` text, 1px `{colors.control-border}`. Every other action: "Take the tour", "Acknowledge", "Assign", "Wrong class", "View as table", "Watch a recorded run".
- **`button-secondary-disabled`**: `{colors.canvas}`, `{colors.ink-dim}` text, `{colors.hairline}` edge, `aria-disabled` and linked by `aria-describedby` to the reason in text nearby. Used where the button explains itself, such as "Try again" during a countdown or "Stop" after the end.

### Queue Card
**`queue-card`**: `{colors.surface-1}`, 1px `{colors.hairline}`, `{rounded.lg}`, message text in `{typography.body-sm}`. The first row holds the status, with the `llm-badge`, the score and the time at the right in mono; the second a `class-chip`, an `llm-urgency-chip` when there is one, the word of distress when it alone keeps a card in the queue or makes it urgent, and an `origin-label`. Opening a card shows its decision receipt, numbers in mono. The score is s₀, how likely the message is urgent. Likely requests for help (s₁ of 0.5 or more) lead the queue; within both parts the cards are ordered by the score from high to low, then oldest first. The LLM can only raise a card, to 0.5; so can a word of distress, in what a person sent but not in a replayed post. `edgeColor` is a 3px left edge.
- **Urgent** (`queue-card-urgent`): likely urgent, from a score of 0.5, and not yet actioned. A `{colors.emergency}` edge and "Urgent" in red with an alert icon.
- **To check** (`queue-card-check`): in the queue because the guarantee asks for it, but below 0.5. An `{colors.ink-dim}` edge and "To check" in ink, without an icon.
- **Actioned** (`queue-card-actioned`): after Acknowledge or Assign the card drops to `{colors.canvas}`, its edge turns `{colors.control-border}`, its text `{colors.ink-dim}`, and the status reads "Acknowledged" or "Assigned: SAR" with a check icon and the time. It keeps its place in the queue.
- **LLM-promoted**: urgent like any other, with the `llm-badge` beside its score. The badge and the urgency chip say why it is there; its score and its g stay as they were.
- **Audit sample** (`queue-card-audit`): below the line, part of the 3% audit sample: 1px `{colors.verify}` border and edge, "Audit sample" in cyan with an icon.

Actions: "Acknowledge"; "Assign" to one of three demo roles from config (SAR, Medical, Logistics), labelled "demo roles"; "Wrong class" opens the 10 HumAID classes and saves the choice as an audit label. "Undo" stands at the end of the row for 5 seconds after an action, and only then does the action go to the server. Leaving the page, switching to another tab or changing α sends it at once. An action that could not be saved leaves the card, which says why. In a recorded run the actions work the same but stay in the browser, and the queue header says so once.

The queue header counts the cards to act on and the cards above the line, and says that requests for help come first; on a phone the Queue tab repeats the first number. "Unactioned only" hides the actioned cards, except one that can still be undone and the one that has the focus.

### Draft
**`draft-card`**: one assignment the incident agent drafted, for a person to approve or dismiss. The drafts stand above the queue under the heading "Drafts to decide (2)", oldest first, so a new one moves none of those above it. Under the heading one line names who has a say in a draft, in order: "Writer agent", "Code check", "Reviewer agent", "A person decides"; the next line is the agents' record. The next one to decide is open; the others are one line with their title, "SAR team to Pine Rd, Beaumont". At most three undecided ones show, then "Show 2 more drafts". An ink edge marks a draft that waits for a decision; every other one takes `draft-card-ended`.
- **Open**: the `llm-badge` or "Written by rules", the `origin-label`, one or two sentences, needs and people as on a queue card, and the words it cites from each report. A cited report leads to its card and shows what somebody has done with it.
- **Steps**: folded behind one line, "Checked in code" in `{colors.verify}` with a shield icon beside "6 steps, sent back once". Each step names who took it: Writer, Check, Reviewer, Rules, Person or Team. While the agent works its steps are open and the status reads "Drafting"; nothing moves in between.
- **Actions**: "Approve", "Another team" with the other two demo roles, and "Dismiss", all `button-secondary`. An approval shows at once on the cards it assigns. The draft folds to a line with "Approved", the time, the number of reports it assigned and "Undo" for the same 5 seconds as a card, and the next draft opens. The cards may stand far down the queue, so the line itself has to say what the approval did.
- **Ended**: the last one to end keeps its place; the earlier ones fold into "3 decided, 1 with nothing to assign".

Queue cards on their way to a new place pass under the drafts, never over their buttons. The second click of a double click does nothing in the queue panel, because the first one may have moved another button under the pointer.

### Guided Tour
**`tour-strip`**: a `{colors.surface-2}` strip under the console header that leads through a recorded run in five steps: posts arrive, the limit, the agent writes, the check, a person decides. It holds "3 of 5" in mono, a title, two or three sentences, "End tour" as a ghost button, "Back" and the one primary button. It pushes the columns down and covers nothing. A 2px ink outline marks what the step is about; yellow stays with the focus ring. A step about a draft skips the recording ahead to it, opens it and scrolls to the end that matters, the cited reports or the steps and the buttons. On a phone each step opens its tab, and "Back" is an arrow alone. The texts take the event, the limit and the reason for a draft that was sent back from the recording. The last step leads to the live server. The tour begins with every recorded run and ends with "End tour" or "Stop".

### Chips and Badges
- **`class-chip`**: `{colors.surface-2}`, ink `{typography.label}`, `{rounded.sm}`. One of the three urgent classes: request for help, casualties, missing people. Other classes appear only in the summary.
- **`llm-urgency-chip`**: canvas fill, `{colors.control-border}` edge, ink text, e.g. "LLM urgency: high". Never red: extraction can only raise a card, it changes neither its score nor its g.
- **`llm-badge`**: "LLM" in `{typography.label}`, canvas text on an `{colors.ink}` fill. The only inverted label in the system, so a promoted card and a draft the LLM wrote read at a glance.

### Threshold Line
**`threshold-line`**: a 2px `{colors.signal}` rule across the queue with a mono label at its left end: the selected limit, e.g. "limit 5%". Above it, the messages people read: passed by the gate, promoted, holding a word of distress, or already acted on. The label is ink, never yellow: only the rule itself carries the signal color. While its place in the list is further down, the line stays at the bottom edge of the queue on `{colors.canvas}`, and a button at its right end, e.g. "Summary (309) · Audit (52) ↓", goes to what is below it. The bar keeps 12px above and below the button, so it never crowds a card's buttons that scroll under it. Below the line, the folded summary (counts per class in mono and a "Search the summary" `text-input`), then the cyan audit cards. When α changes the server recomputes g for unactioned messages and sends `queue.snapshot`; the client never computes the gate, it only animates the cards that cross the line. With View Transitions the hero's τ line becomes this separator (`view-transition-name: threshold`); without support the page simply switches.

### α Dial
**`alpha-option`**, **`alpha-option-selected`**, **`alpha-option-unavailable`**: one component for the landing page and the console. A `role="radiogroup"` with one radio per α in the calibration file, values in `{typography.numeral}`. Tab enters at the selected option; arrow keys move and select. Selected: `{colors.surface-2}`, ink text and a 2px signal edge along the bottom, the τ line in miniature. Unselected: `{colors.surface-1}`, ink-dim text, control border. Unavailable (not certifiable): `aria-disabled="true"`, not `disabled`, so it stays focusable in the arrow-key order. It shows a lock icon, focusing it leaves the selection unchanged, and the calibration file's `reason` appears under the dial, linked with `aria-describedby`. A recorded run shows every α of the dial, locked at the one it was recorded with.

Under the console's dial stands the share of messages above the line now. Two bars follow where the event was measured: how much of it has to be read to meet 90% of its urgent messages, in queue order in ink and as they came in ink-dim.

### Charts
Charts draw on the surface they sit on, with labels at 12px or more at every width. Ink marks the series the chart is about, ink-dim the ones it is compared with, `{colors.emergency}` only P0 posts, `{colors.verify}` only audit samples, and `{colors.hairline}` the grid. A rate is printed beside its mark, and an outline in the surface color keeps the lines behind it out of the digits. τ is the one yellow line; α, the limit on missed posts, is a dashed ink line. The agents' limit is drawn the same way: "one in four" dashed, the counts that take them off duty on `{colors.surface-2}` behind a stepped edge, and the answers of the reader as an ink line that ends in a dot.

### Guarantee Panel
- **`guarantee-panel`**: the combined guarantee (s₀) and the request-for-help guarantee (s₁), each with its status, the running miss rate against α and its confidence interval in mono, updated at most 4 times a second. δ, n, k, τ and the upper bound of the calibration are folded under "Calibration details". Status in cyan with an icon, e.g. "Guarantee holds"; a guarantee inactive at the selected α says so in ink-dim with its reason. The LLM state badge below it swaps text and icon when the breaker opens; an open breaker leaves the guarantee status untouched.
- **`guarantee-panel-alarm`**: when the FNR lower bound exceeds α the panel flashes once (2 × 300 ms) and stays red: 1px emergency border, 3px emergency top edge, an alarm icon, "Alarm" in red and one sentence in ink saying what crossed. It never pulses.

### Origin Label and Status Pill
Both come from the aljazeera entry's LIVE badge, recut in cyan as evidence: never red, never pulsing.
- **`origin-label`**: lowercase "live", "replay", "cache" or "fallback" (the cards of a recorded run read "recorded run"), cyan text and a 1px cyan edge at `{rounded.xs}`, no dot. Every queue card carries one.
- **`status-pill`**: on the landing hero, fed by `/healthz`: a filled cyan dot and "Live demo: online", or a hollow cyan ring and "Waking the demo server (about 1 min)". The text changes; the dot never animates.

### Banner, Markers and Timeline
- **`reconnect-banner`**: when SSE drops, a `{colors.surface-2}` bar with a static icon and "Reconnecting" slides down from the top of the console and leaves once the stream resumes with `Last-Event-ID`. Neutral, never red.
- **`map-marker-urgent`** and **`map-marker-idle`**: a red disc with a `{colors.on-emergency}` report count and a 2px canvas ring while the incident still has unactioned urgent cards; a hollow ink-dim ring with an ink-dim count once all are actioned. The incident list under the map says the same in words. MapLibre with OpenFreeMap's dark basemap, or its light one (positron) in the light theme; no API key, OpenStreetMap attribution. A theme switch loads the other basemap and keeps the view and the markers.
- **`timeline-dot`**: the eval-protocol timeline (pre-registration, lockbox, leave-one-event-out, results) borrows the aljazeera dot-on-rail pattern in neutral: 10px ink dots (hollow `{colors.control-border}` rings until reached) on a 2px hairline rail, each beside what was fixed at that step, with its real date where the results record one. The commit behind a step shows in its hover text. The rail fills in ink-dim as you scroll (scaleY); a reached dot swaps from hollow to filled by opacity.

### Terms and Sources
- **`term-hint`**: "urgent", τ and α carry a dotted underline where the text first uses them. The first screen names no symbol: α and τ first appear in the guarantee section. A press opens a short definition under that line in `{colors.surface-2}`, as wide as the paragraph, so it fits a 320px screen. Escape, a press elsewhere or moving the keyboard focus away closes it.
- **`help-popover`**: a "?" in the console header opens the queue's shortcuts and the meaning of α, τ and g, α and τ in the words of `term-hint`. It closes the same way.
- **`source-note`**: a badge, "Fixture data, development only", on a card that shows sample data; a card with committed results has none. Its file and its commit show in the hover text of the numbers.

### Inputs and Footer
- **`activity-log`**: a fold in the first section of the right panel, "Activity log" with the number of its entries in ink-dim. Open, it lists the newest 100: the time in mono, the date only where it changes, who (Writer, Check, Reviewer, Rules, Person, Team or Guardrail) in semibold, what it was about in ink-dim on one line, and the words of the step. The list scrolls by itself at 320px, and "Download the log (CSV)" below it holds every entry.
- **`text-input`**: "Search the summary", and the message box of the folded section "Try a message" at the end of the right panel, headed "Sent to an external AI model that may log text. Do not enter personal data." Its results are labelled "live", or "AI details unavailable (quota reached)".
- **`footer-wordmark`**: "siaga" drawn in ink-dim halftone dots, at most 120px tall, that step aside from the pointer and settle back; static under reduced motion and `aria-hidden`, because the logo above it carries the name. The footer is opaque canvas, outside `<main>`, on the same column as the sections: the logo with one sentence and "Research demo, not an emergency service", then three groups of real links in sentence case (product, project, data and agents), and a last line with the author, the date and the HumAID attribution (CC BY-NC-SA 4.0).

### Failure States

| State | What shows |
|---|---|
| API waking | The status pill's waking text; `/healthz` polled every 5 s for up to 90 s |
| All five run slots busy (`429` with `Retry-After`) | A mono countdown from `Retry-After` and "Watch a recorded run" |
| API still unreachable after 90 s | "Watch a recorded run" |
| SSE dropped | `reconnect-banner`, then resume with `Last-Event-ID` |
| Recorded run playing | `tour-strip`; every card labelled "recorded run"; decisions stay in the browser, and one line in the queue header says so. "Try the live server" and "New replay" leave it |
| Basemap tiles missing, or none within 15 s | A line above the map with "Retry tiles", and coordinates in the incident list. When not one tile loaded, the markers stand on a labelled grid of latitudes and longitudes |
| Action not saved | The card returns to its earlier state with "Not saved" and the reason, and the queue header counts such cards |

## Motion

### Tokens
One set serves CSS and TypeScript, so both screens feel like one product.

| Token | Value | Use |
|---|---|---|
| `--dur-micro` | 120ms | Hover and press |
| `--dur-ui` | 220ms | Cards, panels, banners |
| `--dur-emph` | 360ms | α change, new P0 card |
| `--ease-out` | `cubic-bezier(0.22, 1, 0.36, 1)` | Elements entering |
| `--ease-in-out` | `cubic-bezier(0.65, 0, 0.35, 1)` | Elements moving |
| scrub | 0.6–1 | Pinned landing sections |

Exit takes 70% of enter (84, 154 and 252 ms). Console springs use `bounce: 0`. Stagger at most 8 elements, 40–60 ms apart.

### Rules
- Every animation shows a mechanism or real data. The landing page may be dramatic; the console moves only to mark a change of state.
- What is tied to the scroll position moves and scales but never fades body text, because a page can stop anywhere. Section titles start at 52% ink, which keeps 3:1 at their size in both themes.
- Only `transform` and `opacity` animate. Layout changes use the layout animation (FLIP) from `motion`; color swaps are cross-fades between two layers.
- Automatic motion on the landing page (hero stream, post strip, glyph backdrop, architecture packets) stops under `prefers-reduced-motion`, and the scripted parts also stop off-screen or when `document.hidden` is true. The hero stream and the post strip pause under the pointer, and the strip also while it has keyboard focus. There are no pause buttons, a known deviation from WCAG 2.2.2 for motion longer than 5 s. The console has no looping motion.
- The glyph backdrop sits behind the "Problem" section only, faded out at its top and bottom edges: ink-dim glyphs at 4% with a 25% haze, and one red ring per real P0 post. Behind the text the whole field is held to 40%, and to 35% in the light theme. Every other section and the footer sit on plain canvas, and so does this one on a computer without a GPU, where even a still field takes the processor for seconds.
- Under `prefers-reduced-motion` every section shows its final state. Nothing loops, travels or scales; short fades and color changes stay, because they move nothing.
- At most two pinned sections; today only "How it works", where the numbers 01 to 04 beside the drawing go straight to a step. Below 768px pins are off and become plain reveals.
- Lenis runs on the landing page only, with `respectReducedMotion` on; the console scrolls natively. What follows the scroll is scroll-driven CSS, which stays at rest in a browser without it, or `motion`; the two never animate the same element.

### Console Motion

| Event | Motion | Duration | Reduced motion |
|---|---|---|---|
| New P0 card | Enters from the top; other cards shift by layout animation | 240 ms | Appears without shifting; still announced via ARIA live |
| New draft | Fades in at the end of the drafts; the cards below shift by layout animation | 220 ms | Appears at once; still announced via ARIA live |
| α changed | τ line moves, queue re-sorts, numbers count | 360 ms | Jumps to the new state |
| New incident | Marker scales from 60% to 100% while fading in | 200 ms | Appears at once |
| Report joins an incident | Report count counts up | 300 ms | Number swaps |
| LLM breaker opens | Badge cross-fades to new text and tone | 160 ms | Swaps at once |
| SSE drops | "Reconnecting" banner slides down | 220 ms | Appears at once |
| Guarantee alarm (FNR lower bound > α) | Panel flashes once, then stays red with explanatory text | 2 × 300 ms | Red without the flash |

### Budget
- Hero canvas: DPR capped at 2; at least 50 fps and no long task over 50 ms in a 10-second recording.
- SSE bursts are batched per frame; counters update at most 4 times a second.
- Lighthouse CI targets: LCP ≤ 2.5 s, CLS ≤ 0.1, TBT ≤ 200 ms; score mobile ≥ 80, desktop ≥ 90, accessibility ≥ 95. Initial landing JS ≤ 180 KB gzip in the `vite build` report.

## Do's and Don'ts

### Do
- Keep `{colors.canvas}` as the anchor and lift with the surface ladder and hairlines.
- Spend yellow on three jobs only: the τ line, one primary action per view, the focus ring.
- Spend red only on P0 messages (in the console, cards that are likely urgent) and the guarantee alarm; cyan only on evidence: audit samples, guarantee status, data-origin labels and the check of a draft.
- Pair every color with text or an icon.
- Set headings in Barlow Condensed 600, sentence case, and every number in JetBrains Mono with tabular figures.
- Import every number at build time from committed files (`eval/results/`, the calibration files, `loadtest/results/`, `data/stats/`); the file and commit behind a result show in its hover text, and the footer links the repository. Fixtures carry `"fixture": true` and fail a production build.
- Use the allowed claim as written: "at most α of urgent posts missed, with 95% confidence, while new posts resemble the calibration data".
- Call HumAID counts "labeled tweets", and cite a source for any real-world social media volume.

### Don't
- Don't use purple gradients, glow, gradient text, sparkles or meteors, bento grids, emoji as icons, small letter-spaced uppercase labels above headings, endlessly pulsing elements, or fake logos or testimonials. They are template marks that make Siaga look like everyone else.
- Don't install these Aceternity components: `sparkles`, `aurora-background`, `lamp`, `vortex`, `background-beams`, `spotlight`, `glowing-effect`, `bento-grid`, `text-generate-effect`, `typewriter-effect`, `flip-words`, `moving-border`, `3d-card`, `wavy-background`.
- Don't claim "never misses", "100%" or "saves lives", and don't show user counts that are not real.
- Don't use red for form errors, connection trouble or decoration; don't use yellow for links, hover highlights or chart lines other than τ.
- Don't add shadows, and in the dark theme don't put light text on red or cyan fills (2.65:1 and 1.67:1).
- Don't animate layout properties or colors directly, loop anything in the console, or pulse a status dot.
- Don't pill-round buttons; the pill shape belongs to the status pill.
- Don't let the client compute the gate; it animates what `queue.snapshot` says.

## Responsive Behavior

### Breakpoints

| Name | Width | Key Changes |
|---|---|---|
| Desktop | ≥ 1280px | Console in three columns; display-xl at 80px |
| Laptop | 1024–1279px | Three columns; the map narrows, queue and controls keep their widths |
| Tablet | 768–1023px | Queue left; controls stacked over the map on the right |
| Mobile | < 768px | Console tabs: Queue, Map, Controls. Landing pins off; display-xl clamps toward 44px |

### Touch Targets
- Every control outside running text is at least 36px tall with a fine pointer and 44px with a coarse one, the headings of folds and the map's zoom buttons included; only the footer's links are 28px with a fine pointer. Tabs are always at least 44px, and card actions keep 8px between them, 12px where they wrap.
- Fields use 16px text below 640px, and at every width with a coarse pointer, so iOS does not zoom the page.
- A tap dims links and buttons to 80% while it is held, in place of the browser's own flash.

### Collapsing Strategy
- Console: the Queue tab keeps the threshold line, the summary fold and the audit cards together. While a run plays on a phone, the header is one row and its title is there for screen readers only.
- Landing: the architecture diagram shows from 1280px, where its labels keep their size, and the same steps are a list below that; two-column sections stack; "How it works" shows its four visuals in sequence; the first screen still holds "Open live console" and the hero's τ line.
- Images: the console preview is a real Playwright screenshot of the live console, AVIF or WebP at its own aspect ratio, never cropped; the hero canvas redraws on resize at no more than DPR 2.

## Accessibility

Contrast measured for this document with the WCAG 2.x relative-luminance formula, (L1 + 0.05) / (L2 + 0.05). The dark figures match the Siaga UI specification's to one decimal.

| Pair | Dark | Light | Passes |
|---|---|---|---|
| Ink on canvas | 16.74:1 | 16.90:1 | AAA text |
| Ink dim on canvas | 7.63:1 | 7.21:1 | AAA text |
| Emergency red on canvas | 6.31:1 | 5.13:1 | AA text |
| Verify cyan on canvas | 10.00:1 | 5.81:1 | AA text |
| Text on the primary button | 13.47:1 | 13.47:1 | AAA text |
| Text on a red fill | 6.31:1 | 5.56:1 | AA text |
| Red on surface-2, the weakest text pair on any surface | 5.48:1 | 4.73:1 | AA text |
| τ line and focus ring on surface-2 | 11.70:1 | 3.26:1 | 3:1 non-text |
| Control border on surface-2 | 3.32:1 | 3.71:1 | 3:1 non-text |
| Red map marker on the water of the basemap | 5.58:1 | 3.28:1 | 3:1 non-text |
| Gray ring of an actioned marker on that water | 6.74:1 | 4.61:1 | 3:1 non-text |

- **Focus**: a 2px `{colors.signal}` outline with a 2px offset on every focusable element, never removed; the offset leaves a gap in the color of the page around the yellow button. On the light basemap's water that outline measures 2.26:1, so on the map it runs inside the controls, and the map itself takes one in `{colors.ink}` (10.82:1).
- **Color**: never the only signal. Markers add shape, a count and words; card states add status text and icons.
- **Shortcuts**: `j` and `k` move between cards, `a` acknowledges, `t` assigns, `x` marks the wrong class, `u` undoes an action within its 5 seconds, only while the queue has focus (WCAG 2.1.4).
- **Skip links**: the first Tab shows "Skip to content" on the landing page and "Skip to console" in the console.
- **α dial**: a radiogroup driven by arrow keys; unavailable options stay focusable and announce their reason.
- **Announcements**: new urgent cards and new drafts go to one polite live region, batched; the reconnect banner is `role="status"`; the guarantee alarm is announced once with `role="alert"`.
- **Canvas and charts**: the hero canvas is `aria-hidden`, with a text summary carrying the same numbers; every chart has a "View as table" button.
- **Motion**: follows `prefers-reduced-motion`, with no pause buttons (see Motion); Playwright runs every landing section with `prefers-reduced-motion: reduce` emulated.

## Known Gaps

- The Siaga UI specification fixes the palette, families, weights and motion tokens. The type scale, spacing, radii, breakpoints, column widths and the two derived border colors are set in this document.
- The specification's component notes tint the footer wordmark and a once-drawn keyword underline signal yellow, outside yellow's three jobs. This document keeps the wordmark gray and marks key phrases with ink at weight 500, with no line.
- Open: the console motion table gives a new P0 card 240 ms while the token table puts it on `--dur-emph` (360 ms); 160, 200 and 300 ms also fall between tokens.
- The console preview, which is also the README's first image, is the dark console in both themes. `frontend/src/landing/scripts/capture-console.mjs` takes it from the guided tour of the recorded run; `--theme=light` takes a light one, which the landing does not show yet.
- Not covered yet: form error states.

## Sources

Format and starting point: the linear.app and aljazeera entries of awesome-design-md (MIT), https://github.com/VoltAgent/awesome-design-md; tokens from the Siaga UI specification.
