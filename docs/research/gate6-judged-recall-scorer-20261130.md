# Gate 6 judged-recall scorer (2026-11-30)

**Provisional tooling note. It changes no gate target and authorizes no run.** Numbers and categories only; no transcript or reference text. Code: `packages/summary/eval/recall.ts`, wired into `eval/gate6.ts`. Motivation: on the fresh 8-meeting set the 50% word-overlap rule scored 63/100 while two agent readers judged 84 and 86 of 100 covered ([hand check](gate6-fresh-miss-hand-check-20261130.md), [second reader](gate6-fresh-second-reader-20261130.md)), because the reference sentence is often longer than the output item that states the same point.

## Design

The word-overlap rule stays and is always printed. A second figure, **judged recall**, is added:

1. **Pairs.** Each reference sentence is paired with output actions and decisions (pooled, as before). A _rule pair_ is one the old rule matches. A _candidate pair_ is one it does not match but with at least 2 shared content words and either 25% of the reference's or 50% of the output item's content words shared (this catches a longer reference). The best 3 candidates per reference are kept. All other pairs count as "different". The whole output is searched, not only items near the reference's timestamp.
2. **Verdicts.** A judge records `same`, `partial` or `different` per pair in `<meeting>.mapping.json`. Entries are keyed by 12-character hashes of the normalised sentence texts, so a file holds no text, a verdict is reused whenever the same output text recurs (the unchanged items in the other arm of an A/B run), and a verdict about text that is no longer in the output is ignored. A recorded verdict beats the rule in both directions, so a judge can reject a rule match.
3. **Per reference sentence the best pair wins**: same (covered), partial, pending (an unjudged candidate), different (omitted). Pending items are never counted as covered: the report gives covered, partial, pending and omitted counts, recall on covered only, recall with partials, and a best case if every pending item were covered. Same inputs and mapping give the same figures.
4. **Judges.** A person or agent fills the pack (`--pack-dir` writes `<meeting>.pending.json` with the pairs still waiting). Alternatively `--llm-judge` asks the local model one pair at a time with a fixed prompt at the end of `recall.ts`; the mapping's judge label carries the prompt hash. Running that needs the model, so it belongs on Regiurn.
5. **Agreement.** `agreement()` compares two mappings pair by pair (identical verdicts, and same-versus-not), which the earlier notes could only bound from totals.

Gate use stays the owner's decision. This note does not say judged recall may replace the rule figure; per the plan, any such unit change is a redefinition made after seeing control results and must be stated as one.

## What the cloud tests cover

`packages/summary/test/recall.test.ts`, invented sentences only: candidate detection for a longer reference, rule pairs ranked first, duplicate output text, pending versus covered versus omitted, partial counting, judge rejecting a rule match, stale verdicts ignored, bounds, the fill-and-resolve workflow with a stub judge, and agreement counts. The CLI path is not exercised in the cloud because it needs the model for `--llm-judge`; plain runs with `--mapping-dir` and `--pack-dir` need none.

## How to validate on Regiurn

Nothing here needs a long run; the model is only needed for step 4, and the whole check is well under 20 minutes.

1. Build, then score the fresh set with a pack: `node dist/eval/gate6.js <fresh fixtures> <control output> <8 meetings> --mapping-dir <dir outside git> --pack-dir <dir outside git>` (empty mapping first). Expected: the rule figure is unchanged at 63/100 and the judged line shows covered equal to the rule-only count with the remaining sentences pending or omitted.
2. Convert each reader's existing per-item labels (covered, partial, omitted) into mapping files: for each reference sentence labelled covered or partial, record the verdict against the output item that reader had in mind (or the best-overlap pair if it was not recorded). Run again with each reader's mapping. Expected (unverified until run): judged recall reproduces that reader's figure (84 or 86 of 100) up to any pair the reader judged outside the kept candidates, and any such sentence shows as a gap to examine instead of being lost.
3. Run `agreement()` on the two mappings to get item-level agreement, which the notes could not measure.
4. Optional: `--llm-judge` on the same set, then compare its mapping to both readers with `agreement()`. A local model that agrees with the readers about as well as they agree with each other can serve as a cheap judge; otherwise use agent or human mappings.
5. Keep mapping and pack files outside git; they contain reference and output text.
