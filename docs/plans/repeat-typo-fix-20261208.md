# Repeat-typo fix: learn from the user's own corrections

**Status:** plan for review. Replaces the guessing pass in [vocabulary-correction-pass-20261128.md](vocabulary-correction-pass-20261128.md), which failed its slice 2 bars (held-out recall ceiling 5.6 to 9% against 30%; 3 false fixes from control lists against 0). Owner direction (2026-12-08): no help needed for never-seen typos, but proper nouns and acronyms that are mis-typed the same way across many meetings must stop repeating.

## 1. What is built

When a user has taught the app that a spelling X means term Y (a vocabulary term with a learned misheard form, saved from the user's own corrections), later meetings fix X to Y on their own, **only when X is not an ordinary word**. When X is an ordinary word ("there", "pen"), nothing changes by itself; the app offers a fix the user accepts.

No guessing, no fuzzy matching, no confidence gate. The user's own correction is the evidence.

## 2. Evidence (public AMI meetings, 13 meetings, 90 term occurrences heard wrong; counts only, in `~/scrb-dev-assets/eval-vocab/s2/pass/repeat-forms.json`)

- 36% of the wrong occurrences repeated a form that had already appeared in the same meeting or series, so a learned fix has something to catch.
- 88% of those repeats were confident (token probability 0.85 or higher). The old "only unsure words" gate would have blocked them, so this plan has no such gate.
- 74 of 90 wrong forms were ordinary words. Replacing every learned form changed about 200 correct words to fix about 30 wrong ones. Hence ordinary words are never auto-replaced.
- Non-ordinary forms: 11 forms still broke 2 correct places, because the test dictionary treated some real words as rare. The common-word list in section 3 must be broad, and the bar in section 5 is zero.
- Limit: the test terms were invented and their mishearings came out mostly as ordinary words. The user's real names and acronyms may differ. The app cannot read the user's recordings from here, so the owner measures on their own meetings (section 5, step 4).

## 3. Design

1. **Source:** accepted `vocabulary_misheard` forms only (user-confirmed; `preserved` forms included). A form mapped to two terms is ignored. Disabled terms are ignored.
2. **Rule:** a transcript span (1 to 4 adjacent words, same track, gaps under 500 ms, none edited by the user) whose normalized text equals a learned form is replaced by the term, if the form is not in the common-word list. The matcher's `misheard` exact path already does this; this plan removes the confidence gate for non-common forms and turns the common-form path into suggestions.
3. **Common-word list:** a bundled frequency list (about 10,000 English words plus common phrases) with a compatible license, checked in under `packages/app-core/` with source and license noted. A form is common if every word is on the list.
4. **Visible and undoable:** each automatic fix is recorded as a correction marked as made by the vocabulary, shown in the transcript like other corrections, and revertible with the existing revert action. Reverting a fix twice for one form turns that form off automatically (the user disagreed with it).
5. **Suggestions:** ordinary-word forms appear in a short per-meeting review list ("Accept" applies to this meeting and keeps the rule off for other meetings unless the user opts in). Reuses the existing apply-to-all flow.
6. **Timing:** runs once after the final pass and after re-process, on text only (no audio). Existing user corrections are never overwritten.
7. **Switch:** a Settings toggle "Fix repeated typos from my vocabulary", **off by default until the owner measures it**, then proposed default on.

## 4. Slices (each under about 800 changed lines; each independently reviewed)

1. **Matcher + list** (backend, `packages/app-core`): common-word list, exact-form rule without the gate, suggestion output for common forms, tests. Disabled and unwired.
2. **Wiring** (backend + contract): run after the final pass; store fixes as vocabulary-made corrections; revert counters. **Needs owner approval for a contract change** (a correction `source` field and the setting), recorded in `packages/contracts/APPROVALS.md`.
3. **UI** (design guide, screenshots for owner approval): Settings toggle, transcript marker and undo, review list, and the Vocabulary page wording. The remove prompt currently says "Later meetings will stop using this term", which is untrue while nothing uses the list; slice 3 makes the page say what actually happens.
4. **Owner measurement:** a local-only script that counts, on the owner's own meetings, how many learned forms would fix and how many correct words would change, printing numbers only (never text).

## 5. Bars (fixed before running)

- Public AMI held-out controls: **0 false automatic fixes** (any correct word changed, including wrong-to-different-wrong), using forms learned in other meetings of the same series and the 1,000+ invented terms from slice 2.
- Fixes caught must be reported but are not a pass bar: the value depends on the user's own meetings.
- Step 4 on the owner's meetings: **0 correct words changed** among a spot check of the owner's own choosing. Any change stops the default-on proposal.
- WER not higher in any meeting. Run time per meeting under 50 ms.

## 6. Decisions the owner holds

- Contract change in slice 2 (approval row required).
- Whether the feature may become default on after step 4.
- List source and license (default: a permissively licensed English frequency list, reviewed in slice 1).
- Whether accepted ordinary-word suggestions may apply to later meetings.

## 7. Not in scope

Fuzzy matching of unseen typos, hints to the speech engine, fine-tuning, cloud, changes to Electron settings, any reading of the owner's recordings by the agent.
