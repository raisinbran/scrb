# Plan: hide filler words and repeated words (stutters) in transcripts

**Status:** draft for one independent review round, then owner approval. No code, no contract change in this PR. Base: `main` at `fdd6d71`.
**Risk class:** touches the shared transcript display path (screen, search, export, summary input) and needs contract changes, so a written plan is required first.

## Problem

Owner request (2026-12-08): the Recordings page should be able to remove "um", "uh" and similar filler words, and repeated words or stutters ("I I I think"), so transcripts read cleanly.

## What the repo already says (checked 2026-12-08)

- **Never planned as such.** A search of `dev-plan/` (requirements v1.2, development plan v2.0, UI specification), `docs/plans/`, `docs/handoffs/`, `docs/research/` and `docs/design/` finds no requirement, spec or code for um/uh removal or stutter removal.
- **Nearest relative, unbuilt:** the "Short replies" setting. `docs/plans/overlap-chronological-order.md` section 8 ("Possible later item") and `docs/handoffs/2026-11-14-short-replies-and-export-checkbox-contract.md` describe a display-time filter for backchannels (yeah, mm-hm, okay). Owner decisions of 2026-11-14 there: filtering happens at display time and never deletes data; exports follow the screen setting; the export dialog always shows a checkbox that starts at the screen setting and affects only that export. The contract change was never approved and `shortReplies` appears nowhere in `packages/contracts/`. This plan reuses that design so both features share one mechanism and one export checkbox.
- **Words are first-class data.** `transcript.json` holds segments with per-word `startMs`/`endMs` and stable word IDs; corrections attach by word ID; `resolveDisplay` (`packages/storage/src/corrections.ts`) is the single function that screen, search (`search.ts`), export and library summary input read.
- **The model can emit fillers:** a fixture in `packages/transcription/test/parsing.test.ts` has a token "um". How often it does so is **unmeasured** (see Evidence).

## Recommendation in short

1. **"Remove" means hide in the transcript view, search and exports. It does not edit audio and does not delete words.** Same rule as Short replies. Turning it off restores everything. Cutting audio is out of scope: it would damage word timestamps and collide with trim. (Assumption to confirm with the owner: the request is about text, not audio.)
2. **Two independent switches, both off by default:** "Hide filler words" and "Hide repeated words". Export dialog checkboxes per the 2026-11-14 decision (each starts at its screen setting, one export only), one per switch because the switches are independent.
3. **Conservative, closed rules** (below). A word is hidden only if a fixed rule says so; no model guesses.
4. **Hidden everywhere text is shown:** screen, search hits, exports, and the text fed to summaries and agenda notes (a summary must not see hidden text differently from shown text, as the Short replies note already requires). Word timestamps are untouched, so playback, click-to-seek and trim keep working.

## What it does not do

- It never changes `transcript.json`, so Re-process, trim, voice-profile rebuild and undo/redo are unaffected. It is a pure view over stored words, computed fresh each time.
- A correction on a hidden word still works once the switch is turned off; a hidden word keeps its speaker.

## Rules

**Fillers.** Hide a token that, lowercased with trailing punctuation stripped, is exactly one of: um, umm, uh, uhh, uhm, er, erm, hmm, hm, mm, mmm. One fixed list in one source file, with tests.
- Deliberately not listed: "uh-huh", "mm-hm" (backchannels, belong to Short replies), "ah", "oh", "okay", "well", "like", "you know", "I mean", "sort of", "so". These carry meaning or tone; "like" is too often a real verb. A discourse-marker list can be a later opt-in.
- A word with an active user correction is never hidden.
- A segment left with no visible words draws no row.

**Repeats (collapse a run of the same word into one).**
- Same normalized word, same speaker, same track, consecutive words, gap at most 700 ms, no sentence punctuation between (the final pass punctuates, so "No. No." stays).
- Only for a **stutter-eligible list**: I, we, you, they, he, she, it, the, a, an, to, of, and, but, so, is, in, on, for, with, I'm, we're, it's, that's. Everything else (no, yes, very, really, had, that, bye, numbers, names, product terms) is never collapsed, so "very very", "no no no", "had had" and "that that" survive.
- The kept token is the **last** of the run (the complete attempt), widened to start at the first word's `startMs`, so highlight and click-to-seek cover the whole stammer. Runs of three or more work the same.
- Not in V1: repeated two-word phrases ("I think I think"), fragments ("th- the"), anything touching corrections.

## Evidence needed before the default and wording are final (fixed before any run)

1. **How often does our model emit fillers and stutters?** Count them on the public AMI meetings already used for evaluation (annotations are fetchable from the cloud; model runs need a GPU PC and the owner's go-ahead per PC). If the model already drops fillers, the filler switch ships small or not at all, and the owner should know before any UI is built.
2. **False-hide rate for repeats:** list every collapsed run on those transcripts and compare with AMI reference words. Target: zero legitimate repeats hidden in a hand-read sample of 200 collapses; any hit narrows the eligible list.
3. The owner checks one of their own short meetings with the switches on and off (numbers and plain words only in any report; no transcript text).

## Interactions

- **Word timestamps:** unchanged. Live paragraphing and any pause measuring use raw stored words, not the filtered view.
- **Speaker corrections and overrides:** the filter runs after `resolveDisplay` applies overrides, so a hidden word never changes who owns a segment. Adjacent same-speaker segments are not re-merged afterwards (no reflow surprises).
- **Corrections, speaker edits and "apply to all":** the filter is a **separate layer applied after `resolveDisplay`**, never inside it. `resolveDisplay` and raw consumers such as `activeSpeakers` keep returning every stored word. Each filtered display token keeps the full list of stored `wordIds` and original `startMs`/`endMs` it stands for (a collapsed repeat carries all ids of the run, as a correction token already does), and the repeat highlight span is a separate display field, so ids and timestamps are never rewritten. `corrections.ts` requires consecutive stored ids on one track, so a selection that crosses a hidden word cannot be "visible words only". **Policy:** the edit covers the full raw span between the selection ends, and the edit popup states it ("Includes 1 hidden filler word"); nothing hidden is included without that line. Undo restores the span as before. "Apply to all" still matches on stored words, so it is identical with the switch on or off. A speaker rename or override works by time span, so hidden words inside it follow the same speaker. Tests: correction, speaker override and apply-to-all across a hidden filler, across a collapsed run, and at a run edge; `activeSpeakers` unchanged.
- **Search:** searches the filtered view while a switch is on, so a hit never lands on hidden text.
- **Trim (`docs/plans/recording-trim-20261208.md`, PRs 704 to 706):** no data interaction; trim edits stored words and this only filters them. `previewTrim` should count stored words; its dialog line must not imply a visible-word count. Note this in the trim slice that builds `previewTrim`.
- **Exports and summaries:** both read the filtered view; the export option overrides per export.
- **Live view:** out of scope for V1 (a word vanishing as it finalizes is distracting). Switches apply to saved meetings in Recordings.

## UI (follow `docs/design/scribe-design-guide.md`)

- **Where:** a compact "View" control in the Recordings transcript toolbar with two Switch rows, "Hide filler words" and "Hide repeated words" (Short replies joins later). Standard spacing, tokens only, shared Tooltip, no layout shifts: only the transcript list re-flows.
- **Settings:** a "Transcript" card with the same two switches as defaults (see Open question 3).
- **Feedback:** while something is hidden, one inline line under the toolbar: "Hiding 38 filler words and 12 repeats". Not a Banner, no animation.
- **Export dialog:** two checkboxes, "Hide filler words" and "Hide repeated words", each starting at its own screen switch when the first Export button is clicked, affecting that export only (Short replies adds a third later). Tests: all four combinations of the two switches as the starting state, and that toggling changes one export only.
- UI PR needs owner screenshots (light and dark) and the guide's section 14 checklist ticked.

## Contract changes (owner approval and `packages/contracts/APPROVALS.md` rows needed)

| Change | Purpose |
| ------ | ------- |
| Settings `hideFillerWords: boolean`, `hideRepeatedWords: boolean` (default false) | Persist switches; validators, preload and main allowlists, mock |
| `TranscriptExportOptions.hideFillerWords?: boolean` and `hideRepeatedWords?: boolean` (each absent means follow the screen setting) | Independent per-export overrides, so every mix of the two switches is representable |
| Optional `hiddenCounts: { fillers: number; repeats: number }` on the transcript page type, plus `hideableCounts` (same shape, counted even when the switch is off) | Drives the inline line and the discoverability badge without the UI re-deriving the rules |

No new calls or events. The UI never filters text itself; the backend returns the filtered display plus counts, so the rules live in one place.

## Slices (each about 700 lines or less, in order)

1. **Rules module and tests (backend, no contract):** `disfluency.ts` in `packages/storage/`: filler list, eligible list, collapse rule, a pure function over display tokens returning tokens and counts. Tests: every list item; near misses (uh-huh, "ah", "very very", "had had", "No. No."); gap above and below 700 ms; speaker and track boundaries; runs of 3+; corrected word kept; one-word segment dropped; widened span math. Unwired.
2. **Evidence run (research only):** AMI counts and false-hide sample in `docs/research/`. Owner decides afterwards whether to ship fillers, repeats or both.
3. **Wiring and contract (needs owner approval and APPROVALS rows):** settings, page builder, search, export, summary input, `hiddenCounts`, mock backend. Tests: switch off is identical to today; search, export and summary agree with the screen; re-process and trim keep stored words; old files without the setting.
4. **UI:** toolbar switches, inline count line, Settings card, export checkbox; owner screenshot approval.
5. **Owner check** on one of their own meetings.

## Owner answers (2026-12-08)

1. Text only is acceptable.
2. Both switches default off, **but they must be easy to find and obviously present**: the transcript toolbar control is always visible (not buried in a menu or only in Settings), labelled in plain words, and the first time a meeting with detected fillers or repeats is opened the control shows a small count badge ("38 can be hidden") so users learn the feature exists. The badge uses `hiddenCounts`-style counts computed even while the switch is off (add a `hideableCounts` field to the contract row below). Screenshots must show the control in its default state.
3. Owner found the plan sensible at a glance; independent review still required before approval.

## Open questions for the owner

1. **Text only, or audio too?** This plan hides text only. Removing the sounds from audio is a separate, riskier feature and is not planned here.
2. **Both switches default off?** Recommended yes, until the evidence run and the owner check.
3. **Global setting or view-only per session?** Recommended: global defaults in Settings plus the same switches in the transcript view.
4. **Fold Short replies in?** Recommended: build this first, then Short replies as a small follow-up reusing the toolbar, setting pattern and export checkboxes.
5. **Opt-in third list ("like", "you know", "I mean")?** Recommended: not in V1.

## Review rounds

1. Independent review at `b40ea078`: REJECTED with two P2s, both accepted and fixed above (selection across hidden words and the filter kept out of raw `resolveDisplay` consumers; independent per-filter export overrides). Review kept the text-only, reversible, off-by-default design and the evidence gate. Needs a re-review at the new head before owner approval.
