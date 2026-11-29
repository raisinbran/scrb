# Plan: vocabulary correction pass (owner option C)

**Status:** draft for owner approval, **independent review pending**. Docs only: no code, no decode, no recordings. Date 2026-11-28, base `origin/main` `a2240c4e`.
**Owner decision (2026-11-28):** option C. Recognition stays untouched (hints stay off, PR #505). A pass **after** recognition swaps likely mishearings for the user's terms. It must support thousands of terms.
**Builds on:** [vocabulary-stage2.md](vocabulary-stage2.md) section 2A (the idea, now made concrete), [vocabulary-gate5-evaluation.md](vocabulary-gate5-evaluation.md), [Stage 2 results](../gates/vocab-gate5-stage2-results-20261125.md) (FAIL: hints skipped speech, 4 false events), [Stage 1 results](../gates/vocab-gate5-stage1-results-20261112.md).

## 0. Plain summary

After the final pass or an import, look only at words the speech engine was **unsure** about. If such a word (or run of 1 to 4 adjacent words) sounds and is spelled very close to exactly one of the user's terms, and clearly closer than to anything else, swap it. Everything else stays. The pass can only **replace** words, never delete or add speech, so it cannot cause the skipped-speech failure of Stage 2. Each swap is a reversible correction the user can see and undo, and any manual edit wins. Precision beats recall: an unsure case is left alone.

## 1. Matching rule

**Where the signals exist (read from code).** `parseWords` (`packages/transcription/src/whisper.ts:82`) gives each word `confidence` = mean token probability. `FinalTranscript.words` carries it, and `toModelReplacement` (`app-core/src/final-pass.ts:121`) drops it. Stored transcript words have no confidence field. So the pass runs **on `FinalTranscript.words` before `toModelReplacement`**, with no storage field for confidence. Slice 1 verifies the import path (`importFile.ts`) has the same property. Whether mean token probability separates real mishearings from correct words is **unverified**; section 5 measures it before anything else.

**Candidate spans** (all must hold, else no change):

1. A span is 1 to `Lmax` adjacent words, `Lmax` = words in the longest term + 1, capped at 4, same track, each gap under 500 ms (tunable on calibration data only).
2. **Confidence gate:** the span's lowest word confidence is below `T_low`, and **no** word in it is at or above `T_hard` (never touch a high-confidence word). Starting values `T_low` 0.60 and `T_hard` 0.85 are placeholders; they are set from the calibration meetings in the slice 2 note, then frozen before held-out scoring.
3. The span has no word already inside a user correction, a prior pass correction, or a user speaker edit region (section 3).

**Similarity to a term.** Compare the span and each term after normalisation: NFC, lowercase, strip punctuation, **remove spaces** (so "key stone" and "Keystone", "auto cad" and "AutoCAD" compare as one string), strip a trailing possessive or plural from both sides before comparing (reattached after, see casing). Two scores:

- **Spelling:** Damerau-Levenshtein distance on the joined letters, as a ratio of the longer length.
- **Sound:** a rule-based English phonetic key (Double-Metaphone-style, written in-repo, no network, no dictionary download), compared by the same distance on the keys.

Accept a pair only when **both** hold: sound distance at most 1 edit (keys under 6 characters: 0 edits) **and** spelling similarity at least `S_min` (placeholder 0.70). Terms shorter than 4 letters never match fuzzily; they match only through an exact learned misheard form (below).

**Learned misheard forms** (`vocabulary_misheard`, the user's own earlier fixes) are an exact-match path: a span equal (normalised) to a stored misheard form of a term, with confidence below `T_low`, is accepted without the similarity test, **unless** the form is a common word (guard: bundled frequency list, top N words, N tuned on calibration data; "pen", "kick off", "there" type traps), in which case it also needs the fuzzy test to pass.

**Margin (ambiguity left alone).** Score = spelling similarity plus sound closeness, both in 0 to 1, equal weights. Accept the best term only if its score is at least `S_accept` and at least `delta` (placeholder 0.10) above the best score of any **different** term, and the span is not itself exactly another user term or a word the engine was at least `T_low` sure of. Two terms tied, or a form mapping to two terms: skip and record as "skipped, unsure" (no write beyond a count in slice 1).

**Casing.** Output uses the term's stored spelling. If the term is entirely lowercase and the replaced first word was capitalised (sentence start), capitalise the first letter. Mixed or upper-case terms (acronyms, "AutoCAD") are kept exactly.
**Plural and possessive.** Strip `'s`, `s'`, `es`, `s` from the span (never from the term) for matching, and put the same suffix back on the output. Not applied when the term itself ends in that suffix, and never for irregular plurals (not attempted). Terms ending in "s" match only unsuffixed.

**Conflict history** (from the Stage 2 plan, kept minimal): a term the user ever reverted a pass fix for gets a higher `S_accept` for that same misheard form (section 3 tombstone). All numeric values are fixed in the slice 1 PR description before the first scored run and are **not** tuned on held-out data.

## 2. Scale: thousands of terms, cheap per meeting

- **Targets:** 10,000 terms normal, 100,000 stress. Today `enabledTerms()` (`storage/src/db/vocabulary.ts:396`) returns 200 rows at most; the pass needs a **new unbounded read** of enabled terms plus misheard forms (storage code, not the contract).
- **Index, built once per job, in memory:** per term: joined normalised string, phonetic key, length. Hash maps: exact phonetic key to term list; and a **symmetric-delete index** over phonetic keys (every 1-character deletion of each key maps to its terms), so a lookup of one span is about `n` hash probes for a key of length `n`, not a scan of all terms. A second small map handles exact misheard forms. 10,000 terms with keys of about 8 characters is roughly 100,000 delete entries.
- **Per-meeting cost:** only low-confidence spans are looked up. For a 2-hour transcript (about 20,000 words) with perhaps 15% below `T_low`, that is at most about 12,000 spans of 1 to 4 words, each a few dozen hash probes plus a handful of distance computations on short strings. Cost grows with transcript length, not with term count (except index build).
- **Budgets to verify (section 5):** index build under 1 s and 50 MB at 10,000 terms, under 8 s and 400 MB at 100,000; pass under 2 s for a 2-hour transcript at either size; single thread only.
- **Cooling:** the pass is a few seconds of one core after the (much heavier) recognition job has finished, so it adds no sustained load. The tests use saved decode output, no new decoding, so the Mac overheating limit is not engaged except in the optional batch D below.
- Index is rebuilt when the term set changes (count plus latest `updated_at`); not persisted.

## 3. Where it runs, recording, undo, manual wins

**Where:** the **offline final pass** and **import** only, in `app-core` between recognition output and `toModelReplacement`, behind a disabled flag (constant like `VOCABULARY_HINTS_ENABLED`). **Not live** in V1: live text has less context and fewer confidence signals, and a live replacement would flicker; revisit after the final-pass evidence.

**Recording.** Each swap becomes an ordinary `Correction` (`storage/src/formats/transcript.ts:61`) applied to the stored words after the model text is merged, so it already has original text, timing, state and an audio link and shows through `resolveDisplay`; **export and search follow `resolveDisplay`**, so a pass fix appears in both and an undo removes it from both (slice 3 adds a persistence test for export and search). Two **optional storage-format fields** are added to `Correction` (transcript file only, not the contract): `source: 'vocabulary'` (absent means user) and `vocab: { termId, score, rule }`. Slice 3 verifies old files and old code still read the file (unverified here).

**Manual always wins.**

- The pass skips any word covered by a correction in state `active` or `superseded` (`frozenWordIds`), and by a speaker override region it does not alter anyway.
- If the user edits a pass correction (same span, `applyCorrection` edit path), `source` is cleared to user and it is a normal user correction forever.
- **Reprocess** (`applyFinalPass` rekeys speakers, then `mergeModel` relocates frozen runs by neighbouring words): **user** corrections stay frozen exactly as today. **Pass** corrections are **not** carried: on a re-run they are dropped and the pass runs again on the new model text, so a better recognition result is not locked out by an old guess. To stop a reverted fix coming back, undo writes a small **tombstone** in the transcript file: (term id, normalised span text, approximate time ±2 s). The pass skips a span matching a tombstone, and raises `S_accept` for that term and form elsewhere.
- Concurrency: the pass runs inside the final-pass apply step, so a correction made by the user while the job runs is already in the transcript when frozen words are computed (existing `applyFinalPass` behaviour; slice 3 adds a test).

**Seeing and undoing.** Pass corrections show as ordinary corrected text; a per-meeting list "Fixed by your vocabulary" (before, after, time, term) with one-click undo, and "undo all vocabulary fixes in this meeting". Undo restores the model words byte-for-byte (existing revert), writes the tombstone, and does not alter the term. The slice 1 to 3 backend works with no UI; the UI is slice 4.

**Off switch:** a setting, default **off**; turning it off stops future passes and leaves saved transcripts as they are unless the user chooses "undo all".

## 4. Where terms come from, and what changes

Terms are the existing enabled `vocabulary_terms` plus their `vocabulary_misheard` forms (learned from the user's corrections and accepted suggestions). **No new term source.** Terms typed in by hand have no misheard forms and use the fuzzy path only; an owner decision below asks whether those should be included at first.

**Storage changes (no approval needed beyond review):** new unbounded read for matching; optional `source` and `vocab` on `Correction`; tombstone list in the transcript file; flag constant.

**Contract changes (none for slices 1 to 3; each below needs owner approval and a row in `packages/contracts/APPROVALS.md` in the same PR; slice 4 only):**

1. Optional `source` marker (`'user' | 'vocabulary'`) on `TranscriptWord` when `correctionId` is set, so the UI can style and list pass fixes.
2. A call to list pass fixes for a meeting: request `{ meetingId }`, response entries `{ correctionId, wordIds, before, after, termId, startMs }`.
3. A call to undo one correction by id, **only if** the contract has no equivalent (it exposes `applyCorrection` but no `revertCorrection` that I found; slice 4 checks), and `undoVocabularyFixes { meetingId }` for all of a meeting's pass fixes.
4. A setting key for the pass on/off, if settings go through the contract.
   Both new call names must be allowlisted in preload and main per the Electron rules. Mocks must match exactly. Until approved, the UI writes a handoff note in `docs/handoffs/`.

## 5. Evaluation (public AMI plus invented data only; never the owner's recordings)

**Reuse:** the saved Stage 2 decode JSON (13 meetings with at least 3 eligible terms, 7.435 h, plus 4 dropped meetings, 9.65 h unique) in `~/scrb-dev-assets/eval-vocab/s2/`, the term-selection rule (`scripts/research/vocab_stage2.py select`) and the scorer rule (aligned pass-off, pass-on and reference words: good fix, false replacement incl. wrong-to-different-wrong, missed). Whether the saved JSON keeps per-token probability is **unverified** (the commands used `-ojf`, which should); if lost, re-decode (batch D). **Calibration** meetings (thresholds only): ES2003c, ES2015c. **Held-out** (scored once, after thresholds are frozen in the slice 1 PR): the other 11 meetings. Hint-off decodes ran at `-mc 128`; production hints-off uses its own settings, so batch D confirms three meetings with the production arguments.

**Batches (all bounded; each is one command, run once, never auto-rerun):**

| Batch | What                                                                                                                                                                                                             | Hardware, estimate                                                                                                                         | Over 20 min?                                      |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| A     | Confidence analysis on saved JSON: share of hint-off errors on seeded terms with confidence below 0.6, 0.7, 0.8, and share of **correct** words below the same (the recall ceiling and the false-candidate pool) | one core, under 2 min                                                                                                                      | no                                                |
| B     | Pass on saved output, 13 meetings, term sets: own terms (true fixes), foreign terms from other series (negative control), **1,000+ list not containing the true terms**, term-free control                       | one core, under 5 min                                                                                                                      | no                                                |
| C     | Stress: 1,000, 10,000, 100,000 synthetic terms on a concatenated 2-hour transcript; time, peak memory                                                                                                            | one core, under 5 min each, 60 s pause between                                                                                             | no                                                |
| D     | Only if saved JSON lacks probabilities, or to confirm production arguments: re-decode up to 3 meetings, `-t 4`                                                                                                   | Mac, about 100 s per 0.6 h meeting (Stage 2: 1,693 s for 9.65 h) so about 6 min plus 5 min cool-down between, **about 20 to 30 min total** | **yes: owner approves duration before it starts** |

Total planned A to C: **under 30 min including setup**, run as separate bounded steps with no step over 5 min; any single run or the whole plan crossing 20 minutes, and all of D, needs the owner's explicit duration approval (the 2026-11-25 relaxation is noted, but confirm before long runs). **Stop criteria:** stop the batch on any false replacement in a negative control (report, do not tune); stop if `pmset -g therm` shows a warning or the fan is audible; stop if a stress step exceeds twice its budget; no sustained all-core load (single thread, `-t 4` only in D); no deletion of evidence.

**Pre-registered bars (fixed before the first scored run; calibration may set thresholds, held-out may not):**

| Test                                                                                                                                                      | PASS                                                                                                                                                                                                                                                                                           | FAIL                                                                        |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| False replacements, all negative controls on held-out (foreign terms, the 1,000+ list without the true terms, trap generator) and every unique audio hour | **0** (at 7.4 unique hours the 95% upper bound is about 0.4 per hour)                                                                                                                                                                                                                          | **4 or more** (same band as Stage 2); 1 to 3 is INCONCLUSIVE, owner decides |
| Term recall gain on held-out own-term meetings                                                                                                            | good fixes at least **30%** of the seeded errors the engine got wrong, with 0 false replacements                                                                                                                                                                                               | under 15%, or any false replacement in this set                             |
| WER on meetings where no term applies, and on every other meeting                                                                                         | pass-on WER **not higher** than pass-off in **every** meeting, against the Stage 2 baseline (WER 25.44% pass-off, 26.94% with hints on) the pass must not move the pass-off figure (the pass only replaces words, so deletions and insertions must be unchanged, checked as an alignment fact) | any rise                                                                    |
| Stress 1,000 / 10,000 / 100,000 terms                                                                                                                     | false replacements do not rise with term count; build and match budgets in section 2 met                                                                                                                                                                                                       | any budget missed by over 2x, or false replacements rise                    |
| Persistence (slice 3): restart, final-pass re-run, undo, redo, manual edit over a pass fix, tombstone, export and search showing and dropping the fix     | 100% (extends `gate5-persistence.test.ts`)                                                                                                                                                                                                                                                     | any failure                                                                 |

Batch A decides whether to go on at all: if fewer than 30% of the seeded wrong words fall under `T_hard` at a `T_low` where under 5% of correct words are candidates, confidence alone cannot reach the recall bar, and the plan stops after slice 2 with a report (no automatic redesign). Results are evidence on AMI and invented data, not on the owner's meetings; the first real signal is an owner trial with the flag on.

## 6. Slices (one PR each; nothing starts before approval of this plan)

1. **Matcher core, off:** pure module in `app-core` (normaliser, phonetic key, index, candidate spans, margin, casing, suffixes), unit and property tests (word boundaries, Unicode, idempotence, overlapping phrases, traps), trap generator, the flag constant set false. **Not wired. No contract, no storage change.** This is the smallest first slice; its PR description pre-registers every threshold value.
2. **Evaluation:** scorer extension and batches A to C on saved decodes; results note in `docs/gates/`. Go or stop decision.
3. **Wire behind the flag:** final pass and import, new unbounded term read, optional `Correction` fields, tombstones, persistence tests. Still no contract change; verifies old-file compatibility.
4. **UI and contract:** only after the owner approves the contract list in section 4: audit list, undo, settings switch, Vocabulary text.
5. **Default on:** only after slice 2 PASS and the owner's real-meeting trial.

Slices 1 and 3's storage read are independent enough to review separately; 2 follows 1; 4 follows approval.

## 7. Risks

- **Confidence may not separate errors from correct words** (largest unknown); batch A is first for that reason.
- **Near-miss false replacements grow with term count:** a 10,000-term list has many near neighbours of ordinary words. Mitigated by the margin, the common-word guard, `T_hard`, and the 100,000-term stress test; abandon if held-out shows 4 or more events after one fix round on the **rules** (not the thresholds).
- **Homophones the engine hears confidently** (right sound, wrong spelling, high probability) are untouched by design: recall is capped by the confidence gate.
- **Over-fitting:** term sets come from the same meetings' errors, so recall is optimistic; bars are stated as AMI evidence only.
- **Format compatibility** of the optional `Correction` fields is unverified until slice 3.
- **Scope creep:** no live path, no hint changes, no fine-tuning, no cloud, no change to Electron settings.

## 8. Open decisions for the owner

1. Approve the plan and slice order (slice 1 first, off by default)?
2. Hand-typed terms with no learned misheard form: included in the first release (fuzzy only, stricter), or only terms with learned misheard forms?
3. Recall bar: is 30% of seeded errors fixed (with 0 false replacements) the right "worth shipping" level, or should it be lower or higher?
4. Reprocess policy: pass fixes are recomputed on every final pass (recommended) rather than frozen like user edits. Agree?
5. Approve batches A to C (under 30 min total, bounded steps), and later separately batch D (about 20 to 30 min) if needed.
6. Contract list in section 4: approve now, or only when slice 4 starts?
7. After PASS: default on for everyone, or off until the user turns it on?

## Unverified

Saved decode JSON still on disk with token probabilities; usefulness of mean token probability as the gate; import path matches the final-pass path; contract has no single-correction undo call; old-file compatibility of new `Correction` fields; the bundled common-word list source; whether 100,000 terms is realistic for any user (stress only); timing figures are estimates from Stage 2 speeds, not measured for this pass.

Not run: no code, no decode, no recordings, no tests beyond `npm run check` on docs.
