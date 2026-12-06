# Agenda notes: strong-model upper bound on four public AMI meetings (2026-12-06)

Dev-only research note. Nothing ships in the app. No transcript text appears here; numbers only.

## Question

Is the gap to the product bars (under 5% invented, about 80% recall of decisions) caused by the 4B local model, by the pipeline, or by the bar itself?

## Method

- Meetings: ES2006a, ES2002a, ES2006c, ES2002d (the fixed four; 28 annotated decisions in total).
- A strong model (Claude Sonnet 5.5) read each full transcript once, blind to the annotations, and wrote claims (decision, action, tentative, opinion) with line ranges. No windowing, no two-pass pipeline.
- A separate independent judge session matched each claim to the 28 annotated decisions by meaning, then rated each unmatched claim real, partial or invented against the transcript.
- Extraction files and judge output are kept outside git in the private project folder.

## Results

| Measure                   | Strong model, whole transcript | Qwen3.5-4B two-pass (PR 679 hygiene run)                          |
| ------------------------- | ------------------------------ | ----------------------------------------------------------------- |
| Decisions found, strict   | 22 of 28 (79%)                 | see PR 679 note (lexical scorer, 0 to 10 of 28 depending on view) |
| Decisions found, lenient  | 25 of 28 (89%)                 | not comparable                                                    |
| Claims produced           | 48                             | see PR 679 note                                                   |
| Unmatched claims real     | 23                             | unsupported rate 16.8% in the PR 677 run                          |
| Unmatched claims partial  | 1                              | n/a                                                               |
| Unmatched claims invented | 0 (0%)                         | n/a                                                               |

Against the product bars (under 5% invented claims, at least 80% decision recall, so 23 of 28):

- Invented: 0 of 48 claims, clears the bar.
- Recall: strict 22 of 28 is 78.6%, just below the bar; lenient 25 of 28 (89%) clears it. So the strong model clears the invented bar and the lenient recall bar, and misses the strict recall bar by one decision.

Disposition of claims: 48 claims, of which 24 are unmatched (23 real, 1 partial, 0 invented). That leaves 24 matched claims, but the judge reported 25 lenient matches. The two numbers differ by one and cannot be reconciled from the summary; the judge's per-claim file is needed to settle it, and until then treat the lenient count as approximate. Recall (a share of the 28 annotated decisions) and claim-level ratings (a share of the 48 claims) are different denominators and are reported separately.

Caveats: four meetings, one extractor and one judge, and the judge is a Claude session, so a human spot check of a few matches is still owed. The extractor, the pipeline (whole transcript against windows) and the judge all differ from the 4B run, so this result is a promising upper bound, not a measure of how much each factor contributes. The 4B column uses a different scorer, so the comparison shows direction, not a precise gap. Like-for-like judging is required before any acceptance decision.

## Reading

- The bars look reachable by a strong model, and the annotations are usable when matching is done by meaning. The earlier low scores came partly from the trigram and lexical scorers.
- A strong model reading the whole meeting did far better than the 4B model with windows, but the change bundled a different model, pipeline and judge, so the causes are not separated.

## Local 9B runs on the Mac (Qwen3.5-9B Q4_K_M, Apple M5, 16 GB, no download needed)

Same four meetings, thinking off, `-c 8192` for two-pass and `-c 24576` for whole-meeting.

| Run                                         | Claims kept       | Decisions matched (28 gold)                      | Notes                                                                                                                                       |
| ------------------------------------------- | ----------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Two-pass with hygiene (PR 679 pipeline)     | 17                | 0 original scorer, 2 span coverage               | 29% unsupported strict; pass 1 cited only 4 of 28 gold decisions; one meeting produced no candidates; 669 s total                           |
| Whole-meeting single pass (agenda-whole.ts) | 12, all decisions | not judged; at most 12 of 28 even if all correct | ES2006a empty reply, ES2006c complete but unparseable reply (stop reason normal, 682 tokens, same at 3000 and 6000 caps); about 332 s total |

Findings:

- The 9B is no better than the 4B on the two-pass pipeline. The cap is pass 1, not model size.
- Given the whole meeting, the 9B under-extracts (3 or 4 items per meeting) and is unreliable on JSON. The strong model produced 48 claims and 22 of 28 decisions.
- Context was not a limit: the longest prompt was about 16.8k tokens and nothing was truncated.

## Next model step (proposal)

1. Done for the 9B (see above): it does not close the gap. A larger local model is not practical on a 6 GB laptop GPU.
2. Judge with a meaning-level judge (independent Claude session) instead of the lexical scorer, so results are comparable to this note.
3. Whole-meeting reading was tried on the 9B; it did not help (see above).
4. Hybrid fallback that respects the owner's rule: the app runs the local model, and an optional "improve with my ChatGPT/Codex account" step sends the transcript only with explicit per-meeting consent through the owner's own account. Costs: no per-token fee to us, the owner's plan limits apply, and privacy needs a clear consent screen.
5. Distillation: use strong-model extractions on invented or public meetings as training pairs for a small local model. Highest effort, so only if steps 1 to 3 fail.

Recommendation: stop local-model experiments on this hardware. Build the hybrid (item 4) with the owner's ChatGPT/Codex account as the strong model, opt-in per meeting, local by default; revisit local when a stronger small model appears.
