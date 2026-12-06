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

The strong model clears both bars on this set: recall 79% strict (89% lenient) and 0 of 48 claims invented. Caveats: four meetings, one extractor and one judge, and the judge is a Claude session, so a human spot check of a few matches is still owed. The 4B column uses a different scorer, so the comparison shows direction, not a precise gap.

## Reading

- The bar is reachable and the annotations are usable when matching is done by meaning. The earlier low scores came partly from the trigram and lexical scorers.
- The model and the pipeline both matter. A strong model reading the whole meeting beats the 4B model with windows. Pass 1 windowing caps the 4B recall.

## Next model step (proposal)

1. Cheapest and most informative: run the same whole-transcript protocol with a mid-size local model. The 6 GB laptop GPU cannot hold a 14B at useful speed. Qwen3.5-9B Q4_K_M is roughly 6 GB, so it needs partial CPU offload (63 GB RAM is plenty) and will be slow, but a batch eval does not need speed. This needs a download of about 6 GB and the owner's approval.
2. Judge with a meaning-level judge (independent Claude session) instead of the lexical scorer, so results are comparable to this note.
3. In parallel, test long-context handling on the 4B: whole-meeting prompts (about 10k tokens needs `-c 16384`) to see whether windowing, not model size, is the main loss.
4. Hybrid fallback that respects the owner's rule: the app runs the local model, and an optional "improve with my ChatGPT/Codex account" step sends the transcript only with explicit per-meeting consent through the owner's own account. Costs: no per-token fee to us, the owner's plan limits apply, and privacy needs a clear consent screen.
5. Distillation: use strong-model extractions on invented or public meetings as training pairs for a small local model. Highest effort, so only if steps 1 to 3 fail.

Recommendation: do 3 now (no download), then 1 on approval.
