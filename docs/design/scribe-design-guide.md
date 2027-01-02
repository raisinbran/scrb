# Scribe design guide

Read this before any UI work. It describes the app as it is, so a change looks like it was always there. Baseline source was checked against `main` at `73e899d0` on 2026-11-20; pending PR #383 changes are explicitly distinguished from already-merged behavior. If this guide and the code disagree, the code wins: fix the guide in the same PR.

Source of truth: tokens in `apps/desktop/src/ui/theme/tokens.css`, shared pieces in `apps/desktop/src/ui/components/`, screens in `apps/desktop/src/ui/screens/`, shell in `apps/desktop/src/ui/shell/`. Screen list and states: `dev-plan/Meeting Scribe - UI Specification.md`.

## Status: implemented vs pending

Checked against `origin/main` (`73e899d0`) on 2026-11-20. **Proposed** describes work on draft PR #383, not on main until merged and rebuilt.

**Implemented on main:** tokens and both themes; Button, IconButton, Tooltip (100 ms hover delay, theme tokens); PopupLayer/PopupBanner, Dialog, Menu, Progress; sidebar status icons (red pulsing mic, spinning disc); fixed 160px sidebar; Settings docked save bar; greyed-out placeholder controls in Settings > Audio with "Placeholder: ..." tooltips (Automatic gain control and No audio detected warning are normal switches with a one-line description); "Whole meeting" auto-delete wording; .docx/.pdf/.vtt names; Re-process tooltip; mini recording label gating, equaliser bars, Hide as a dash button left of Open Scribe, warning flag (PR #305); Live Mic/Meeting levels beside the two pickers (PR #288/#315); and Test mic with mic-only level meter inside Settings (PR #288/#315).

**Proposed on draft PR #383:** instant themed tooltips (including the mini window), removal of Settings/Help pointer underlines/shadows, regression coverage for their hover tips, and positioning Settings Test mic first in the Audio section. These source changes are not proof that the already-built Mac A2 package contains them.

**Owner rules not yet fully in code:** the mini window still uses its own `data-tip` tooltip instead of the shared component (PR #383 makes it immediate and themed); remaining row-style notices (import voice-profile notice, Live and mini-window alerts, Settings inline error line).

## 1. How to use this guide (short version)

1. Find the existing screen or component closest to what you need. Copy its pattern.
2. Reuse a shared component. Never write a second button, tooltip, banner, dialog or meter, and avoid one-time exceptions (section 13, rule 6).
3. Colours, spacing, type sizes and radius come from tokens only.
4. Finish with the checklist in section 14 and tick every line in the PR.

When unsure, do less and match what exists. A plain screen that matches beats a clever one that does not.

## 2. Principles and why

| Principle      | Meaning in this app                                                                                                                                   | Why                                                                          |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Calm           | Few colours, little motion, no decoration. Nothing moves unless it reports a real state.                                                              | A meeting tool stays open for hours beside a call. It must not pull the eye. |
| Legible        | Large enough text, AA contrast on every surface, transcript size adjustable.                                                                          | People read live text at a glance, mid-conversation.                         |
| Keyboard first | Every action reachable by keyboard, visible focus ring, shortcuts for start/stop, pause, jump to live, undo, redo.                                    | Hands are often busy; accessibility is a requirement, not a bonus.           |
| Accessible     | Names for every control, roles on status and alerts, reduced motion respected.                                                                        | Screen-reader and low-vision users must get the same facts.                  |
| No surprises   | Same place, same look, same wording for the same thing. Nothing floats over controls. Destructive actions confirm.                                    | A non-technical owner must predict what a click does.                        |
| Honest status  | Recording health and transcription lag are separate. Say "provisional" when text will change. Never show a setting as active when nothing applies it. | Trust in a recorder depends on never overstating.                            |

## 3. Why a dark, low-glare, single-accent theme

- The app is used next to video calls, often in dim rooms and for long stretches. A dark surface (`--color-surface` `#2b2d31`, not pure black) reduces glare while text stays bright (`#f2f3f5`).
- One accent (soft indigo, `--color-accent`) marks the primary action and focus. Red, amber and green are reserved for status (recording, paused/warning, ok), so colour always means something.
- Contrast is not a taste call: `theme/theme.test.ts` fails the build if any text token drops below WCAG AA 4.5:1 on any surface, in both themes.
- Dark is the design centre. **A Light theme also exists** and Settings offers Light, Dark and System (`ThemeSetting`; System follows the OS, default is System). Every token must exist in both themes; a test enforces matching names.

## 4. Colour system

All values live only in `tokens.css`. A test fails any `#hex`, `rgb()` or `hsl()` in any other `.css` or `.tsx` under `ui/` (SVG path data is exempt).

| Token                                                | Use                                                                                                          | Do not use for                   |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------- |
| `--color-app`                                        | Window frame behind everything                                                                               | Panels                           |
| `--color-surface`                                    | Main workspace, inputs                                                                                       | Raised cards                     |
| `--color-surface-sidebar`                            | Sidebar, Settings section boxes                                                                              | Workspace                        |
| `--color-surface-raised`                             | Dialogs, popups, tooltips, save bar                                                                          | Page background                  |
| `--color-surface-hover`                              | Hover fill                                                                                                   | Selected state                   |
| `--color-surface-selected`                           | Selected tab or item, meter track                                                                            | Hover                            |
| `--color-page`, `--color-card`, `--color-card-inset` | Tonal design (the app's one design): backdrop, card, and the step inside a card (tab bar, selected nav item) | Dialogs and popups               |
| `--color-border`                                     | Every 1px border and divider                                                                                 | Text                             |
| `--color-text`                                       | Body and headings                                                                                            | Hints                            |
| `--color-text-muted`                                 | Hints, secondary lines, inactive items                                                                       | Anything that must be read first |
| `--color-word-idle`, `--color-word-current`          | Transcript word states                                                                                       | Other text                       |
| `--color-accent`, `--color-on-accent`                | Primary button, focus-adjacent emphasis, checkbox colour; text on accent                                     | Status                           |
| `--color-focus`                                      | Focus ring only                                                                                              | Decoration                       |
| `--color-recording`                                  | Recording only                                                                                               | Errors                           |
| `--color-paused`, `--color-warning`                  | Paused, warnings                                                                                             | Errors                           |
| `--color-ok`                                         | Success, level meter fill                                                                                    | Neutral info                     |
| `--color-danger`                                     | Errors, destructive actions                                                                                  | Warnings                         |
| `--color-backdrop`                                   | Behind modal dialogs                                                                                         | Anything else                    |
| `--shadow-overlay`                                   | Dialogs, popups, tooltips, save bar                                                                          | Flat panels                      |

Rules:

- Never write a raw colour. Never invent a token inline. A new colour needs a token in both themes plus a contrast entry in `theme.test.ts`, and an owner-visible reason.
- Never use colour alone for meaning: pair it with text or an icon (the sidebar mic is red _and_ announces "Recording in progress").
- Native checkboxes, radios and sliders get the accent through `accent-color` in `tokens.css`. Do not restyle them.

```css
/* Do */
.note {
  color: var(--color-text-muted);
  border: 1px solid var(--color-border);
}
/* Don't */
.note {
  color: #888;
  border: 1px solid rgba(255, 255, 255, 0.2);
}
```

## 5. Typography

| Token                    | Size                          | Use                                             |
| ------------------------ | ----------------------------- | ----------------------------------------------- |
| `--text-xs`              | 12px                          | Tooltips, meter labels, fine print              |
| `--text-sm`              | 13px                          | Help text under a control, warnings in sections |
| `--text-md`              | 14px (body, line-height 1.45) | Everything default                              |
| `--text-lg`              | 18px                          | Dialog titles, empty-state titles               |
| `--text-xl`              | 22px                          | Screen title (`h1`)                             |
| `--transcript-font-size` | 15px default, user adjustable | Transcript only                                 |

- Fonts: `--font-sans` (system UI stack: `system-ui`, `-apple-system`, Segoe UI) and `--font-mono` (paths, timers). **No web fonts are loaded**; the app matches each OS and never waits on a download.
- Weights: 400 body, 600 for headings, labels, the active sidebar item and primary buttons. Nothing heavier.
- Sentence case everywhere. No ALL CAPS, no letter-spacing tricks.
- One `h1` per screen, from `<Screen title>`. Dialogs use `h2`.
- Clocks and timestamps use the surrounding text's font, not monospace (monospace looked too large; `theme/timer-font.test.ts` enforces it). `--font-mono` is for paths and similar.

## 6. Spacing, radius and rhythm

Grid is 4px, steps are tokens:

`--space-1` 4 · `--space-2` 8 · `--space-3` 12 · `--space-4` 16 · `--space-5` 24 · `--space-6` 32 · `--space-7` 48

- **Layout B (every screen):** left sidebar | optional second column (a scrollable list) | content panel. Screens with a list (Recordings, Settings, Vocabulary) use `screens/SplitLayout.tsx` and nothing else: one fixed column width (`clamp(200px, 24vw, 280px)`), title at the top of the column, an optional pinned header (search, filters, actions), then the list on its own scroll; the content panel scrolls on its own too. List rows use `components/ListItem.module.css` (`list` and `item`: same padding, radius, hover and selected tint). Screens without a list (Live, Speakers, Help) are one content card on the page tone with the same outer gutter. Do not use top pills for sections.
- **Sidebar:** labels and icons by default; a toggle at its bottom left shrinks it to icons only (state saved in the browser's local storage under `scrb.sidebar.collapsed`, since the contract has no field for it). Icons-only items keep their names for screen readers and show them in the shared tooltip. **No button in the left menu may move, sideways, up or down, when it collapses or expands (owner rule, 2026-12-23).** That covers every item, Settings, Help and the toggle. Both states share one vertical layout with the same item height and icon inset; only the width changes and the labels hide. `e2e/speakers-layout-and-chrome.spec.ts` compares the positions to a hundredth of a pixel. At 1000px window width or less it collapses on its own and the toggle is disabled.
- **List rows with status:** the status badge sits on the same line as the speaker count; a processing meeting shows a short fixed-width bar on that line (outside the row button so it keeps its progress role). No separate rows for status.
- **One inner padding:** `--space-card-pad` (tokens.css) is the padding of every card and panel. Text, inputs, buttons and tabs start that far from the card edge; a row with its own tint (list rows, transcript lines) extends into it by its own padding so its text lands on the same edge. Every button, input and tab inside a card, including toolbars, footers, player bars and floating buttons such as Jump to Live, keeps at least `--space-card-pad` from every edge of that card; none touches it (`e2e/transcript-control-inset.spec.ts` enforces this for the transcript cards).
- **Banners never push content:** every banner, notice and note is an overlay (absolutely positioned, raised, higher z-index) in a space that is always reserved and empty, so it moves nothing and hides no text: the meeting panel keeps a 40px strip at its top (`--popup-gutter`); app notices and list notes float at the bottom edge. Showing or dismissing one must not move or resize anything below it. Use `PopupLayer`/`PopupBanner`; `overlays.test.ts` guards the rule.
- **Progress bars:** a known percentage fills left to right; with none, a short soft segment sweeps left to right and restarts (never back and forth); reduced motion shows a static partial fill. Keep `role="progressbar"`.
- **Recordings search:** clicking into the field opens a Filters dropdown: rows with an icon, plain wording and the typed keyword in muted text (`source:`, `from:`, `to:`), then More filters, which opens a dialog (Source, Before/After dates, Clear filters, Cancel, Apply filters). Typing a keyword prefix narrows the rows; a picked filter becomes a chip in the field; the x or Backspace removes it. Escape, an outside click and Tab-away close it.
- **Skip buttons:** `SkipButton`, an open circular arrow with 15 inside, clockwise to skip forward and mirrored to skip back.
- Tonal design (the only design in every build, set by `data-design="tonal"` in `index.html`; `e2e/tonal-design.spec.ts` checks it in Electron): one gap, `--space-card-gap` (8px), between stacked cards and panels. Buttons, tabs, cards and panels have no outline: a fill (`--color-card-inset` inside a card, `--color-card` on the page background, set per row with `--btn-fill`) and the radius separate them. Every button, tab and toggle has three looks: selected (card tone, unchanged), idle (soft neutral fill, full-strength text; on the page use `--color-control` with hover `--color-control-hover`, set per row with `--btn-fill` and `--btn-hover`) and disabled (muted text, fill at 30% of idle so it nearly vanishes into the background; stays legible). The keyboard focus ring stays. Inputs and selects keep their subtle edge so the field passes non-text contrast. List-style menus (Settings groups, the Recordings list) share `components/ListItem.module.css`: hover `--color-card-inset`, selected `--color-page`. Secondary menus hug their content; the main panel takes the rest.
- Two corner radii: `--radius` (10px) for panels, cards, dialogs, menus, section boxes and the save bar; `--radius-control` (6px) for buttons, inputs, selects, tabs, list items, tooltips, banners (compact strips), badges and small bars. A test allows only those two tokens, `50%` or `0`. The mini window is exempt from the test but uses `--radius-control`. A control inside a card is always one step tighter than the card.
- **Icon and text pairs** (a person icon with a count, an icon with a label): one `inline-flex` with `align-items: center`, `line-height: 1` on the text, and the icon the same height as the text's cap height or a little more (16px beside 13 to 16px text). Zoom the screenshot to check that the centres line up.
- **List cards stay compact.** A row in a list card (Recordings, Speakers, Vocabulary) holds a title, a meta line, chips and at most one thin progress bar. No banners, multi-line notices or reminders inside a list card, not even a dismissable one: a notice that must be shown goes in the panel's `PopupLayer` (transient, fades) or into a tooltip on the row's chip. If a row grows taller while something runs, it is a design flaw.
- **One scroll bar (owner rule, 2026-12-23).** Every scrolling area uses the slim rounded bar in `tokens.css`: `--scrollbar-size` (8px, the gap between cards), no arrows, no track. It shows only while the pointer is over that area or for a second after a key scrolls it, and its strip is always kept, so nothing shifts. `lib/scroll-bars.ts` decides when. Windows high-contrast themes keep the system's bars.
- **Every scrolling area works by keyboard.** `SplitLayout`'s content panel is a named region and becomes a tab stop when it scrolls (`contentLabel` names it). Page Up and Page Down in the list beside it (`SettingsNav`) scroll the panel. A new scrolling area without controls inside needs `tabIndex={0}`, a role and a name.
- **A toggle stays under the pointer (owner rule, 2026-12-23).** A button that switches something on and off, or opens and closes something, sits in exactly the same spot in both states, so a second click without moving the mouse undoes the first. This holds even when the thing it controls changes size (the sidebar) and when its icon or label changes (Play and Pause). Test it by comparing the button's position in both states.
- **One row of buttons stays one row.** Never let a row of buttons, tabs or tools wrap to a second row. When they no longer fit, group them: tabs become one dropdown button (current tab as its label) beside the tools; secondary actions go into a menu. Measure the width a full row needs, keep it, and decide the same way on every tab so nothing shifts when the person switches tabs.
- **A control that does nothing yet is greyed out (owner rule, 2026-12-19).** Any button, switch, field or menu item that looks usable but has no effect today is shown disabled, never left looking usable. Its tooltip starts with one word saying why, then one short sentence: "Placeholder: words aren't used for transcription yet." Keep the control in place and keep its saved value. A control that does only part of what its label says goes to the owner before it changes.
- **Every icon-only or compact button has a tooltip**, including menu buttons such as the playback speed button ("Speed", one word). A menu that opens from a compact button is exactly as wide as the button, with its labels centred and the same padding left and right.
- Screen padding: `--space-5` top, `--space-6` sides, max width 880px (`Screen.module.css`). This is only the untoned fallback: in the tonal design (the only design) `Screen.module.css` sets `max-width: none` and the screen is one full-width card, and `SplitLayout` content panels have no cap. A new screen copies the tonal rule, not the 880px number; a cap leaves the right of the workspace blank.

**Hard rules for rhythm**

1. **Settings spacing.** Sections are boxes with `--space-3` padding top/bottom, `--space-4` sides, `--space-3` between sections; legend sits `--space-2` above its contents; field grids use `--space-3` rows and `--space-4` columns. A new section copies these.
2. No magic pixel values for spacing. The few px literals that exist are fixed sizes (30px controls, 64px meter), not gaps.
3. Fixed-size controls do not resize when their value changes (the sensitivity value box reserves `9ch` so "Automatic" and "-100 dB" take the same room; the slider itself is meant to be a fixed 220px, which is pending in PR #288). Test: change the value and confirm nothing shifts.

Equal gaps between siblings (section 13, rule 5):

```css
/* Do */
.row {
  display: flex;
  gap: var(--space-2);
  align-items: center;
}
/* Don't */
.row > * + * {
  margin-left: 10px;
}
.row > button:last-child {
  margin-left: 14px;
}
```

## 7. Shell and screen layouts

**Window:** 40px title bar (`--titlebar-height`) with the recording indicator and elapsed time; sidebar fixed at 160px (no drag handle); workspace scrolls inside the remaining area on `--color-surface`. Usable at 1280×720 and up. The spec's right-hand **inspector panel and draggable panel sizes are not implemented**; do not add them.

**Sidebar** (`shell/Sidebar`): Live, Recordings, Speakers, Vocabulary at the top; Settings, Help and the collapse toggle at the bottom, all in one column. Items use muted text, hover fill, and `--color-surface-selected` + weight 600 for the current page (`aria-current="page"`). Hover/pointer focus never adds an underline or drop-shadow; keyboard focus keeps a visible focus ring. When collapsed, every item, Settings and Help included, shows an immediate theme-matched tooltip on its right; when open, the label is already there. Status lives on the icon: the Live mic turns red and fades while recording (steady amber when paused); the Recordings disc spins while any recording is processing or importing; with reduced motion the animation stops and a small accent badge appears instead.

**Live:** Notices float inside the transcript card, under its toolbar. Start/Pause/Stop controls; Meeting app and Microphone pickers with the Mic and Meeting meters beside them in the same row, under a "Levels" label; elapsed time, transcript, privacy banner where it applies. Transcript rows: speaker name (underlined dotted when editable), timestamp link, text. Provisional text is italic. **Settings**, not Live, contains Test mic and its mic-only level meter; directly above the audio switches.

**Recordings:** list view with search and filters, import action; detail view beside the list (no back button; the sidebar Recordings item closes it), title, meta line, one action row (one Export button whose menu offers Transcript and Audio, Open meeting folder, which holds the transcript and audio subfolders so there is no separate audio-folder button, optional Re-process, Copy transcript, and Delete alone at the far right end of the row; the Audio tab keeps its own Open audio folder link), tabs Transcript / Summary / Audio. Copy transcript uses a shared icon button with the standard overlapping-documents icon and hover tooltip; it never adds a second row above transcript text. Tabs use `role="tablist"`, arrow keys move between them, the selected tab uses a tonal fill. Hints that explain a button go in that button's tooltip, not in a permanent paragraph.

**Settings:** `SplitLayout`. Second column: the Settings groups (`settings/SettingsNav`), one `ListItem` row per group, with the group in view marked as selected while the panel scrolls and a click scrolling to its section. Content panel: a stack of cards (audio, transcription, summary, storage, auto-delete, theme and others) that fill the panel width: no screen max width and no `ch` cap on notes, because a cap makes long notes wrap at half the card and grow tall. Help text may use the full card width. The Test mic button and mic-only meter sit together immediately above the audio switches inside the Audio section. Unsaved changes show a **save bar docked to the bottom of the panel**, out of the layout flow, with space always reserved so the last section is never covered and nothing shifts when it appears.

**Vocabulary:** `SplitLayout`. Second column: search field and the usage note pinned on top, then terms under Suggested (n), Enabled (n) and Disabled (n) headers (empty groups are hidden), each term one `ListItem` row with the selected tint. Content panel: the selected term's panel sized to its content (name, Heard as, Edit / Enable or Disable / Delete, with Enable and Disable greyed out as placeholders until terms are used for transcription; a suggestion shows its correction counts with Remember and Dismiss) and a separate small History panel. With nothing selected it says "Select a term". The note "Terms are saved but not used for transcription yet." stays in the column header.

**Speakers:** `SplitLayout`. Second column: contacts-style rows (round initial, name, meeting count) with the selected tint. Content panel: a detail card for the selected voice (name, meetings and last heard, then Play sample, Rename, Merge into…, Split into…, Delete) and a Samples card when clips exist; delete errors use `PopupBanner`. Split into… is disabled with a tooltip because the contract has no profile-level split (see `docs/handoffs/profile-split-contract-gap.md`). In a meeting, the **Speakers** tab (between Summary and Audio) lists that meeting's speakers with Rename, Merge into… and Split into…. Empty state: `EmptyState compact` in the list column, inset to the heading's left edge, and a centred `EmptyState` in the content card (never a blank card).

**"?" links:** every screen in the sidebar except Help has one "?" (`components/HelpLink.tsx`) directly after its title. It opens Help at that screen's User Manual chapter. Pass the chapter number to `SplitLayout` as `helpChapter`; do not add a second "?" elsewhere on the screen. In a narrow window the title row's action wraps under the title, so nothing overlaps.

**Help:** `SplitLayout`. Second column: search in the title row, then the chapters. Content panel: one card per chapter on one scrolling page, the same card gap as Settings. Long text (`help/ManualText`) has a 76-character line, 1.6 line height, and a bold label that opens a paragraph ("**Live text.** …") sits on its own line as a small heading. Third-party notices are megabytes of text and never go on the page: a button opens them in a dialog, one at a time.

**Dialogs:** `Dialog` / `ActionDialog` (440px wide, or 720px with `size="wide"` for reading long text; 24px padding, title at `--text-lg`, actions right aligned with `--space-2` gap, 24px above them). Focus is trapped, Escape closes unless the dialog is required, focus returns to the opener.

**Mini recording window:** always-on-top, frameless, draggable (`-webkit-app-region: drag`, buttons are `no-drag`). Shows the speaker label only while a track is above -40 dBFS, equaliser bars (static with reduced motion), elapsed time, warning flag, then the button row: Pause/Resume, Stop, Hide (a minimise-dash button named "Hide mini window", tooltip "Hide (recording continues)") immediately left of Open Scribe. There is no expand toggle. The warning flag is focusable and its tooltip is the warning text. All on main since PR #305. Note: the mini window styles its tooltips with its own `data-tip` CSS rather than the shared `Tooltip`; a known inconsistency, do not copy it elsewhere.

## 8. Component catalogue

Always import these (section 13, rule 6).

### Button (`components/Button.tsx`)

Variants: `secondary` (default, bordered, transparent), `primary` (accent fill, weight 600, one per view), `danger` (danger-coloured text and border). 1px border, radius token, padding `--space-1` × `--space-3`, disabled = 0.6 opacity.

```tsx
// Do: one primary, the rest secondary
<Button variant="primary" onClick={start}>Start</Button>
<Button onClick={cancel}>Cancel</Button>
// Don't: a second primary, or a raw <button> with new CSS
<button style={{ background: 'purple' }}>Start</button>
```

### IconButton (`components/IconButton.tsx`)

30×30 square, 16px stroke icon from `ICONS` (24-unit grid, 1.75 stroke, round caps). `label` is required: it is the accessible name **and** the tooltip. Use `tip` for longer explanation. Add a new icon to `ICONS`, drawn as strokes, matching the others. Standard icons (owner rule): minimise is a **dash** ("-"), dismiss is an **X**, back is a chevron, delete is the trash. Never repurpose an icon.

```tsx
<IconButton label="Export" icon="export" onClick={openExport} />
<IconButton label="Delete" icon="trash" danger onClick={askDelete} />
// Don't: an icon-only <button> with no label or Tooltip
```

### Tooltip (`components/Tooltip.tsx`)

Wraps one control. Opens without a hover delay, instantly on keyboard focus, then fades in and out over 80ms; hides on leave, blur, Escape or click. Themed (raised surface, border, `--text-xs`) using the resolved Light/Dark/System color tokens. Existing accessible descriptions are preserved when the tooltip is open. Max 240px; `\n` makes a line break. **No line for a single leftover word (owner rule, 2026-12-23).** Shorten the sentence until it fits; a sentence plus a link is two lines, one each. Aim for two lines in any tooltip. `text-wrap: pretty` in the shared bubble keeps a longer one from ending on a lone word. Use it for: icon-only names, why a control is disabled ("Placeholder: this switch doesn't remove echo yet."), short explanations that replace a permanent paragraph. Never put essential information only in a tooltip: the control must still be usable and named without it. Do not use the `title` attribute for tips. **Pointer:** every tooltip has a pointer with a softly rounded tip, centred on the target. The bubble has a 1px `--color-border` outline and the pointer is a rotated square carrying the same outline, so it shows on a surface of the bubble's own tone (a dialog or card), where a shadow-only pointer vanished. **Placement:** see the fixed-placement rule below. A tooltip must not cover the target's neighbours, meaning controls in the same row as the target; it may cover controls and text in other rows.

**One fixed placement per tooltip (owner rule, 2026-12-23).** A control's tooltip always opens on the same side, whatever the window size, the scroll position or the controls around it. It never picks another side to fit. For an exception, see section 13, rule 6. Pick the side once, in code, so that it has room everywhere the control can be:

| Where the control is                                                                       | `placement`       |
| ------------------------------------------------------------------------------------------ | ----------------- |
| Title bar, title rows, toolbars, banners, dialogs                                          | `below` (default) |
| The bottom of the window (player bar), or anything that scrolls (list rows, Settings rows) | `above`           |
| The sidebar                                                                                | `right`           |

At the window's edge the bubble only slides to stay inside, with its pointer still aimed at the control. A menu button's tooltip opens on the same side as its menu. For the sidebar, "same row" means the sidebar's own controls: a tooltip on its right may lie over the column beside it, as in any icon sidebar.

**A tooltip appears only when asked for (owner rule, 2026-12-23).** That means the pointer moved onto the control, or a navigation key (Tab, arrows, Home, End) moved focus to it. Coming back to the window with Alt+Tab, a dialog closing, or a script moving focus opens nothing, and a tooltip that is open closes when the window loses focus. `components/tooltip-intent.ts` decides this for every tooltip; do not open one from a plain `focus` event.

**Links in hints:** when a tooltip, banner or notice sends the person to another screen, the destination word is a `ScreenLink` (`lib/navigation.tsx`), not a button, shown in the accent colour with an underline. A tooltip holding a link takes `interactive`: it can be hovered and stays open 250ms after the pointer leaves. Its links are pointer-only, so the same place must also be reachable from the sidebar or tabs.

### PopupLayer and PopupBanner (`components/PopupBanner.tsx`)

For transient notices (errors, re-process notes, "final transcript is still being processed" with a `Progress` bar). `PopupLayer` is a zero-height sticky layer meant to be placed **first inside the panel it belongs to** (on main some layers still sit at a wider level; panel-anchoring is pending PR #315); banners overlay the panel's top, centred, max 640px, and never push content. `level`: `info` (accent edge), `warning`, `danger`. `role="alert"` only for errors the person must notice, otherwise `status`. Add `onDismiss` wherever dismissing makes sense.

```tsx
<PopupLayer>
  <PopupBanner level="danger" role="alert" onDismiss={clear}>
    <p>The folder could not be opened.</p>
  </PopupBanner>
</PopupLayer>
```

Hard rule: **a banner anchors to the panel it belongs to, never to the whole page, and never covers a control the person needs.** If a banner would cover the action it talks about, move the layer to a panel that does not contain that control, or use an inline line. Check the screenshot at 1280×720.

Not converted yet (left as rows by design): the import list's per-file voice-profile notice, Live and mini-window alerts, the Settings inline error line. Do not copy those as the pattern for new work; use PopupBanner.

### Dialog / ActionDialog (`components/Dialog.tsx`)

Use for confirmations and short forms. Title is a noun phrase or verb phrase, sentence case. One confirm button (primary, or `danger` for destructive) plus Cancel. `ActionDialog` keeps the dialog open and shows the error if the action rejects.

When the safe choice is to stay (`QuitDialog`), staying is the primary button on the right and carries `data-autofocus`, so Enter never interrupts work. The other button names what it does.

### Menu (`components/Menu.tsx`)

`MenuButton` with `role="menu"`; arrows, Home, End move; Escape or Tab closes and returns focus.

### Progress (`components/Progress.tsx`)

`role="progressbar"`, 0 to 1 `fraction`. Omit `fraction` when the backend reports none: the bar then only shows that work is under way. Never fake a percentage. Optional `text` draws a short centred label inside a taller (20px) bar: `--color-on-track` over the empty part, `--color-on-accent` over the fill, both AA. The final-transcript banner uses one row: that bar, the percent to one decimal (`formatPercent`) and the time left (`estimateRemainingMs`, from measured speed; "Estimating..." until 3% and 30 s in), with fixed-width tabular cells so updates move nothing.

### Level meter (`screens/live/LevelMeters.tsx`)

`role="meter"`, 8px tall, 64px wide, `--color-ok` fill on a `--color-surface-selected` track, range -60 to 0 dB, updated straight on the DOM (no React render per level). **Hard rule: any control that takes audio input shows this same meter.** Reuse `LevelMeters` or its `Meter`.

### Toggles, radios, selects, sliders

Native elements, accent via `accent-color`. Selects get the shared caret, ellipsis and subtle edge from `tokens.css` (`:root:root select`); do not add your own arrow, and set a select's fill with `background-color`, never the `background` shorthand, which wipes the caret. A select in a new app copies this rule so every dropdown looks the same. Control rows: label (600) above the control for grids, label to the right of a checkbox for toggles, help text below at `--text-sm` muted. **A note about a dropdown's current choice goes inside the box** (`components/SelectNote.tsx`): an amber warning or muted info icon left of the caret, with the words in its tooltip. Amber only when the choice will not work as it stands (the app is not running); a fact about a choice that works, such as Bluetooth quality, is the muted info icon, so nobody thinks they did something wrong. It never gets a line under the box, and showing it moves nothing. A control owned by a preset is **disabled, dimmed 0.55, with a "Set by <preset>" tooltip**.

### Tabs

`role="tablist"` / `tab` / `tabpanel`, `aria-selected`, arrow keys. See `MeetingDetailView`.

### Lists and empty states

`ItemList`/`Item` for simple rows; `EmptyState` (title at `--text-lg`, one sentence, centred; `compact` inside a section). `DataView` renders the shared loading and failed states.

### Other shared pieces

`DismissButton` (X with tooltip), `RecordingDot`, `PlayingIndicator`, `PrivacyBanner`, `LocationField`, `FirstLaunchLocation`, `SpeakerLabel`. Search `components/` before building anything.

## 9. States

| State            | Pattern                                                                                                                                                                                                                                                    |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Empty            | `EmptyState`: what is empty plus the one next step. No illustration.                                                                                                                                                                                       |
| Loading          | `DataView`: holds the screen's space, shows "Loading…" only after 300ms so quick loads never flash. Use `Progress` for long work.                                                                                                                          |
| Error            | Say what failed and what to do. Screen load failure: `role="alert"` text via `DataView`. Transient: `PopupBanner level="danger" role="alert"`. Recording keeps running; say so when true.                                                                  |
| Disabled         | Native `disabled`; dimmed; explain why in a tooltip when it is not obvious.                                                                                                                                                                                |
| Focus            | Global 2px `--color-focus` ring with 2px offset from `tokens.css` on `:focus-visible`. Never remove it. The only exception, enforced by a test, is `h1[tabindex='-1']` (code-focused headings). Mouse clicks on sidebar items show no ring; keyboard does. |
| Recording        | Title-bar indicator with elapsed time; red = recording, amber = paused; sidebar mic red and pulsing.                                                                                                                                                       |
| Processing       | Spinning disc in the sidebar; banner on the meeting: "Final transcript is still being processed. This text is provisional…" with progress.                                                                                                                 |
| Provisional text | Italic transcript. User corrections are kept and said to be kept.                                                                                                                                                                                          |
| Unsaved          | Docked save bar (Settings).                                                                                                                                                                                                                                |

Every screen must handle every state the UI Specification lists for it. A state not designed is a bug.

## 10. Motion and feedback

- Motion only reports real state: mic fade, disc spin, equaliser bars, tooltip fade (120ms), meter smoothing (100ms).
- Every animation has a `prefers-reduced-motion: reduce` branch that stops it and keeps the information another way (colour, badge, static bars). Existing files with reduced-motion handling: tooltip, sidebar, progress, playing indicator, recording dot, mini window.
- Transcript navigation is functional feedback, not decoration: **Jump to Live** and **Jump to current position** should visibly accelerate and decelerate, and finish within one second even for distant virtualized rows. Live follow-along also moves smoothly. Never remove the motion to meet the time limit; bound its duration instead. Reduced-motion users get an immediate move.
- No bounce, slide-in, parallax or auto-playing decoration. Banners appear without moving content.
- Feedback for a click is immediate (hover fill, pressed state, busy state from `useAction`). Long actions show `Progress` or a busy label.

## 11. Accessibility checklist

- [ ] Every control has an accessible name (`accessibility.test.tsx` fails unnamed buttons, inputs, tabs).
- [ ] Reachable and operable by keyboard; tab order follows reading order; no keyboard trap except `Dialog` (which traps on purpose and returns focus).
- [ ] Focus ring visible on every control.
- [ ] Text contrast AA from tokens; meaning never by colour alone.
- [ ] Targets: icon buttons are 30px and sidebar footer buttons 36px; do not go smaller. Primary clickable rows are at least 30px tall.
- [ ] Errors `role="alert"`, status `role="status"`.
- [ ] Reduced motion respected.
- [ ] Meters have `role="meter"` with value; progress has `role="progressbar"`.
- [ ] Headings in order, one `h1`.
- [ ] Transcript text size adjustable (A− / A+ buttons) and not clipped at larger sizes.
- [ ] Screen-reader-only text uses the `.hidden` pattern in `Sidebar.module.css` (clip, not `display:none`).

## 12. Copy and wording

- Plain words for a non-technical reader. Say "speech recognition", not "ASR"; "the audio", not "the stream"; "your computer" not "the host".
- Sentence case for buttons, titles, labels, tooltips. Short: one idea per line.
- A button names the action: "Start", "Re-process", "Export", "Delete recording". Cancel and the confirm button are different words.
- File types appear as `.docx`, `.pdf`, `.vtt` (owner feedback).
- Put quotation marks around example words (owner rule, 2026-12-23): words such as “um” and “uh”, never bare.
- Wording must match what happens. Example from feedback: the auto-delete option that deletes everything is "Whole meeting", and the sentence under it lists what goes: the audio, the transcript, the summary, the meeting notes and the exports. Test every option's sentence.
- Say what is true now. A setting that is only saved and applies nothing is **not implemented**: do not describe it as adjusting anything.
- Errors: what happened, what is safe, what to do next. No error codes, stack text or blame.
- Numbers: times as `00:28`, durations as "58 min", dates as "Oct 29, 2026, 9:00 AM".

## 13. Owner rules (hard rules, learned from feedback)

1. **Banners never cover controls.** They anchor to their own panel via `PopupLayer`, not the whole page. Example: the "final transcript still being processed" banner overlays the meeting panel's top-right but must not hide the title, the icon-button row or the tabs; if it would, shorten it or move the layer.
2. **Audio input shows live levels.** Anything that lets someone check or choose an input (Test mic, pickers) uses `LevelMeters`/`Meter`, same size and colour. On Live, Mic/Meeting meters stay beside both pickers under "Levels"; in Settings, Test mic's mic-only meter sits directly above the audio switches.
3. **Add a new button to the existing row, in a consistent position.** Do not float it or add a new row. Example: Hide is in the mini window's button row immediately left of "Open Scribe"; export, folder, audio folder and delete sit together in the meeting icon row.
4. **Icons are standard.** Minimise is "-", dismiss is X, trash is delete. One icon, one meaning, everywhere.
5. **Options of equal standing match (owner rule, 2026-12-28).** Options of equal standing on the same screen or menu use the same text size, control size and spacing. Equal standing means the same role: the switches in Settings, the items in one menu, the buttons in one row. A heading and the options under it are not equal.
   - **Text size:** all their labels use one text token, and all their descriptions use one text token.
   - **Control size:** dropdowns, buttons and icon buttons that share a row are `--control-height` (30px) tall so they line up, and segmented options use the shared button size. The few roles with a size of their own are in the button set table (Round 14 rules). Every control that shares a row uses `box-sizing: border-box`, so `--control-height` already includes its padding and border; a `content-box` button with `min-height: var(--control-height)` ends up taller than its neighbours (this made the speed button 40px tall). Check the row's heights in the browser before showing a screenshot.
   - **Spacing:** siblings in one row or column use one gap token, set with `gap` on the parent, not margins on children. Never mix 8px and 12px between neighbours. The values for Settings are in section 6.
   - If one of them needs to differ, rule 6 applies.
6. **Avoid one-time exceptions if possible (owner rule, 2026-12-28).** If one item needs different handling, make it an option with a sensible default.
   - **Behaviour:** the option is a choice the person can make for every similar item, not a special case in code for one of them. A new setting still needs approval first (rule 8).
   - **Look and layout:** reuse the shared piece; never make a second copy or a one-screen version. If it does not fit, change the token or the shared component (`tokens.css`, `Menu`, `Tooltip`, `SplitLayout`) so every screen gets the change, or give the component an option whose default leaves the other screens as they are. Do not use a screen-only pixel value, a copied gradient or a `:global` override. Breakpoints that switch layout live in one place (a constant or token), not in both JS and CSS.
   - **Covers** screen layouts, card padding, section spacing, scroll bars, banners, button styles, tooltip pointers and level meters alike. A tooltip that opens on a different side also needs the owner's explicit permission for that tooltip.
   - Exceptions this guide already records stay as they are.
7. **Explanations go in tooltips, not permanent rows.** Re-process info became a tooltip. A permanent paragraph is for facts the person needs before acting.
8. **Do not add a hidden option.** A setting, field or contract change that is not approved stays out of the UI. `packages/contracts/` changes only with owner approval; if the contract lacks something, write a handoff note in `docs/handoffs/`. Example: a model picker or benchmark button needs approved contract changes, so it is documented in a handoff, not built.
9. **Do not show what does not work.** Hide or label honestly (see "Automatic" sensitivity).
10. **Layout does not shift.** Fixed-size bars, reserved space for the save bar, zero-height banner layer, delayed loading text.
11. **Colours only from tokens; radius only `--radius` or `--radius-control`.** Both are tests. Use a tonal fill for selected buttons and tabs. Keep the focus ring for keyboard focus.
12. **Mouse clicks leave no ring on sidebar tabs and footer buttons.** Keyboard focus keeps it.
13. **Options that depend on a master control are shown, never hidden, and go dead with it.** When a checkbox or card switches a group of options on or off (Export's Transcript and Summary cards), the group stays visible and every part of it is disabled and dimmed while the master is off: checkboxes, radios, their `i` info buttons, the group's labels and notes. Showing and hiding options moves the layout and is discouraged. A control that cannot be used has no live info button either. Put sub-options in a lighter second-tier card inside the master card (`--color-card`, `--radius-control`) rather than dividers and indents.

## 14. Pre-merge UI checklist (copy into the PR and tick)

- [ ] Read this guide and matched the nearest existing screen.
- [ ] Spacing: only `--space-*`; settings rows and headings use the standard rhythm.
- [ ] Options of equal standing match in text size, control size and spacing (section 13, rule 5).
- [ ] Screen heading, empty-state text and card content share one left inset (`--space-card-pad`); the list card and the first content card have the same top edge. A `PopupLayer` is never a flex sibling that adds a gap. Check the empty state too, and guard it with a real bounding-box test (see `speakers-layout-and-chrome.spec.ts`).
- [ ] Controls inside any card keep the card inset (`--space-card-pad`); none touch the card edge.
- [ ] Colours: tokens only; no `#`, `rgb`, `hsl` outside `tokens.css`; radius is `var(--radius)` (panels) or `var(--radius-control)` (controls).
- [ ] Reused shared components (Button, IconButton, Tooltip, PopupBanner, Dialog, Progress, meters); nothing duplicated, no one-time exceptions (section 13, rule 6).
- [ ] Every icon-only control has a `label` and tooltip.
- [ ] Banners, notices and toasts are dismissed with the shared X `DismissButton`, never a text button.
- [ ] Banners use `PopupLayer` inside the right panel and cover no control (checked at 1280×720).
- [ ] Any audio input control shows the shared level meter.
- [ ] Keyboard: reachable, operable, focus ring visible, Escape works where expected.
- [ ] States handled: empty, loading, error, disabled, plus the screen's own states from the UI Specification.
- [ ] Reduced motion handled for any animation.
- [ ] Wording: plain, sentence case, true to what happens.
- [ ] No unapproved contract, setting or hidden option added; UI imports only from `@scrb/contracts`, no backend modules.
- [ ] Mock backend matches the contract exactly (`ui/mocks/`); behaviour shown in mock mode equals real mode.
- [ ] Tests added or updated; `npm run check` passes (token, contrast, accessibility tests included).
- [ ] Screenshot of the changed view attached (light and dark if colours changed), or the PR says not verified in the running app.
- [ ] Approved visual reference for the Live and Recordings panels: [docs/design-refs/v7-side-by-side.png](../design-refs/v7-side-by-side.png). Compare your screenshot to it before showing the owner.

## 15. Contemporary design: choices and where the app does them

| Practice                                  | In this app                                                                                                                                |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Dark theme first, accessible light option | Dark is the design centre; Light and System exist and share one token set with enforced AA contrast.                                       |
| One accent colour                         | Soft indigo `#9aa1f7` (dark) / `#4149b8` (light); status colours separate.                                                                 |
| Soft elevation                            | One shadow token, `--shadow-overlay`, only on floating things (dialogs, popups, tooltips, save bar). Flat panels use a 1px border instead. |
| 4/8px grid                                | `--space-1` to `--space-7` (4, 8, 12, 16, 24, 32, 48); control height 30px.                                                                |
| Generous hit targets                      | 30px icon buttons, 36px-high full-width sidebar items. Larger targets for primary actions are welcome, smaller are not.                    |
| System fonts                              | `system-ui` stack; no font downloads.                                                                                                      |
| Restraint with motion                     | Only state-reporting motion, always with a reduced-motion branch.                                                                          |
| Consistent rounded corners                | 10px panels and 6px controls, set by two tokens.                                                                                           |
| Responsive to the window                  | Grids wrap, text ellipsises, fixed controls keep their size. Not a mobile design: **not implemented** for phone widths.                    |

**Not implemented (do not assume):** inspector panel, draggable panel sizes, a high-contrast theme, a font-size setting beyond the transcript, a command palette, animations other than those listed in section 10.

## 16. Writing a new screen: recipe

1. Wrap in `<Screen title="…">`; load data through `DataView`.
2. Put a `PopupLayer` first inside the scrolling panel if the screen can show notices.
3. Group content in boxed sections like Settings (`--color-surface-sidebar`, 1px border, `--space-3`/`--space-4` padding).
4. Rows of controls: `display:flex; gap: var(--space-2)`; heights `--control-height`.
5. Add a CSS module per component; use only tokens.
6. Give each interactive element a name; wire Escape and arrow keys where a pattern exists.
7. Add the screen's states to the mock backend (`ui/mocks/`, dev menu: Ctrl+Shift+Alt+D) and cover them with a test.
8. Run `npm run check`; tick section 14.

- **Dismissing is always the X:** dismissing a banner, notice or toast uses the shared `DismissButton` (X, tooltip and name "Dismiss…") in the banner's `dismissSlot`, never a text button; `components/dismiss-button-rule.test.ts` fails on a text Dismiss button.
- **One banner look:** every banner or notice that pops over a panel uses `components/Banner.module.css`: 75% of that panel's width, centred, compact padding, raised surface, no border (a coloured inner edge marks the level: accent for information, amber for warnings, red for errors).
- **One list column width:** every two-column screen (Recordings, Settings, Vocabulary, and Speakers later) uses `SplitLayout`'s `clamp(212px, 24.6vw, 282px)` column and nothing else. Measured in the browser: 236px at 960, 266px at 1080 and 282px from about 1146px up, identical on all three screens.
- **Vocabulary list:** one line per term (name, then a small badge for Suggested or Disabled, none for Enabled), a segmented All, Suggested, Enabled, Disabled filter with counts above, sorted Suggested, Enabled, Disabled. The misheard versions live in the detail panel.

## Round 9 rules

- Banners hug their text: `fit-content`, centred, at most 75% of the panel and 32rem, `text-wrap: balance`. Stacked banners keep a gap.
- The playback row is always one row. The seek track flexes and shrinks; below 460 px of player width the transport buttons tighten and volume moves into a popover (it never disappears). The speed button is sized to its widest label and its menu is exactly as wide as the button. A list row shows the speaker count as a person icon and number (tooltip "Speakers") so the Processing row, with its status chip and progress bar, fits the 212 px column without clipping. The window minimum width is 720 px.
- Deliberate exception to the soft idle fill, idle only (owner, 2026-12-28): media transport icons (play or pause, skip back, skip forward) have no fill at rest. Hovered, pressed or disabled, they look like every other `IconButton` and have no styles of their own for those states (`e2e/transport-buttons.spec.ts` compares them with the volume button). The hit target stays 34 px. Speed and Jump to playback keep the normal button fill.
- The sidebar toggle sits at the bottom; the sidebar is its own card.
- Search fields show their full placeholder at 960 px. A title-row action (Import, info icon) sits right of the title.

## Round 13 rules

- Disabled controls keep the normal default cursor everywhere. Never use `cursor: not-allowed` (the crossed-out circle); greyed text and the faded fill already say it is off.
- Jump to playback is always in the player row, always an icon with a tooltip and `aria-label`. It is disabled while the transcript tab already follows the playhead, like Jump to Live in the live transcript, and enabled on every other tab.
- Banners hug their content: `fit-content`, minimum 280 px, at most 75% of the panel and 32rem, 16 px symmetric horizontal padding, balanced text with a dismiss button after it in the same row. Stacks run vertically with a gap and overlay the content.
- Settings > Notifications has one checkbox per optional banner category (tips, summary, paused audio, privacy reminder, processing progress), all on by default and saved in the UI's own storage. Errors and anything that affects recording or data safety have no toggle. **Exception (owner decision, 2026-11-30):** the privacy reminder's switch does not remove it. With the switch off, the reminder still shows for about 8 seconds at the start of each new recording, with the usual close button, then hides itself; the switch's help text says so. With the switch on it stays until dismissed, as before.
- The first dismissal of an optional banner shows one temporary pointer to Settings > Notifications (8 s, once ever). It appears in the popup stack of the panel the person is in (Live, a recording, otherwise the app notices), looks like every other banner and moves nothing.
- Live transcript toolbar: the title "Live transcript" with the text-styles info icon on the left, only A- and A+ on the right. Undo and redo exist in the Recordings transcript, and for voice profile renames and merges beside the Speakers title (owner, 2026-12-17); live corrections stay on double-click and Ctrl+Z. Jump to Live sits in a fixed strip under the text, always present, and is disabled (default cursor) while the transcript already follows.

## Round 14 rules

- No banner gutter. The popup layer has zero height and banners float over the top of the card; every card keeps the same small top padding (`--space-card-pad`).
- Every optional banner has an X; only errors and recording or data-safety notices lack one. A dismissal lasts for that meeting or session and counts as the first dismissal for the one-time pointer. The pointer is persisted when it closes, so a dismissal with no pointer showing is never lost.
- Banners use the elevated tokens `--color-banner` (lighter than the card in dark, a cool off-white in light) and `--shadow-banner`, plus the coloured left accent for warning and danger.
- Button set (the only styles in use):

| Role                                                     | Component                                                        | Size                                  | Padding                   | Type                     |
| -------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------- | ------------------------- | ------------------------ |
| Text button (secondary, primary, danger)                 | `Button`, and the Recordings and Live text buttons that match it | min-height 30 px (`--control-height`) | `--space-1` × `--space-3` | `--text-sm`, primary 600 |
| Icon button, incl. A−/A+, undo/redo, export, trash, info | `IconButton`                                                     | 30 × 30, 16 px icon                   | none                      | none                     |
| Media transport (play, skip)                             | `IconButton`/`SkipButton`                                        | 34 px target, no idle fill            | none                      | none                     |
| Start and Stop (Live)                                    | `.startButton`/`.stopButton`                                     | 88 px wide, 30 px high                | `--space-1` × `--space-3` | 600                      |
| Tags and chips                                           | `Chip`                                                           | text height                           | `--space-1` × `--space-2` | `--text-xs`              |

The Live and Recordings transcript toolbars use the same two `IconButton`s for text size, so they match in size, radius and icon.

## Round 15 rules

- **Toggle rule (one sentence):** in content and detail panels, the selected tab or segmented option takes the dark fill (`--color-control`) and every available option takes the lighter fill (`--color-card` on the page, `--color-card-inset` inside a card); disabled is about 30% of the idle fill. Menus and lists (Help, Settings groups, the Recordings list, filter menus) keep their own selected style.
- Every segmented option and every button uses `--radius-control`; the selected segment never uses the accent colour.
- Stacked banners share one container: as wide as the widest banner (at least 280 px, at most 75% of the panel), centred at the top of the panel, each banner stretched to that width, 8 px between them, X at the top-right of each. The same container class is used by panel stacks, Live alerts and the app notices.
