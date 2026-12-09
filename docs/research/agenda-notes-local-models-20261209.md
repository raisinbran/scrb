# Agenda notes: every local model tried, and the conclusion (2026-12-09)

Dev-only research note. It gathers all local-model results for the agenda-notes feature in one place, adds a bake-off of three small models (2.6B to 8B) run on Regiurn on 2026-12-08, and states what to do next. Public AMI meetings only. Numbers only: no meeting text appears here. Nothing ships in the app.

## Conclusion

No local model tried so far reaches the product bars: **at least 23 of 28 decisions found and under 5% invented claims**. The best local result is Qwen3.5-27B (15 strict, 19 lenient, 0 invented), which still misses recall and needs about 10 GB of GPU memory and 8 GB of free RAM. Models of 8B and below are clearly unusable: the three newest small models tried here found between 0 and 5 of 28 decisions. A strong hosted model, reading the whole meeting, is the only thing that has come near the bars (18 strict, 21 to 23 lenient under the same judge).

Recommendation: do not spend more effort on small local models for decisions. Keep the plan already merged (PR 686): the app's local model for private, low-stakes work, plus the opt-in route through the user's own account for decision extraction. Revisit local models only when a model that fits in about 6 GB of VRAM shows 15 or more strict decisions on this same test.

## Test set and bars

- Meetings: AMI ES2006a, ES2002a, ES2006c, ES2002d, 28 annotated decisions in total (manual annotations 1.6.2, CC BY 4.0, kept outside git).
- Bars: at least 23 of 28 decisions found (about 80%) and under 5% invented claims.
- Strict means the claim states the annotated decision. Lenient also counts a true but partial or tentative statement. Invented means the transcript does not support the claim.

## Results by model

| Model                        | Size on disk | Where run | Pipeline                     | Decisions strict / lenient (of 28)                                            | Claims                | Invented                                   | Verdict                         |
| ---------------------------- | ------------ | --------- | ---------------------------- | ----------------------------------------------------------------------------- | --------------------- | ------------------------------------------ | ------------------------------- |
| Strong hosted model (anchor) | n/a          | hosted    | whole meeting                | 18 / 21 to 23 (judge passes differ)                                           | 48                    | 0                                          | Near the bars                   |
| Qwen3.5-27B IQ4_XS           | 15.8 GB      | Regiurn   | whole meeting                | 15 / 19                                                                       | 54                    | 0                                          | No recall                       |
| Qwen3-14B Q4_K_M             | about 9 GB   | Regiurn   | whole meeting                | 12 / 15                                                                       | 73                    | 9 (12.3%)                                  | Fails both                      |
| Qwen3.5-9B Q4_K_M            | n/a          | Mac       | two-pass, then whole meeting | 0 (original scorer) / 2 (span coverage) in two-pass; whole meeting not judged | 17; 12                | not judged                                 | JSON unreliable, under-extracts |
| Qwen3.5-4B Q4_K_M            | n/a          | W10       | two-pass                     | 0 (original scorer) / 10 (span coverage)                                      | 131; 54 after hygiene | 16.8%; 18.5% unsupported by lexical scorer | Fails both                      |
| LFM2-2.6B-Transcript Q4_K_M  | 1.56 GB      | Regiurn   | whole meeting                | 5 / 6                                                                         | 35                    | 6 (17%)                                    | Fails both                      |
| Gemma 4 E4B QAT q4_0         | 5.15 GB      | Regiurn   | whole meeting                | 3 / 3                                                                         | 17                    | 1 (6%)                                     | Fails both                      |
| Qwen3-8B Q4_K_M              | 5.03 GB      | Regiurn   | whole meeting                | 0 / 0                                                                         | 0 parsed              | n/a                                        | Output unusable                 |

The 4B and 9B rows use an earlier lexical scorer and a two-pass pipeline, so they show direction, not an exact gap. The other rows use the whole-meeting prompt and a meaning-level judge. Sources for earlier rows: `agenda-notes-upper-bound-20261206.md` (strong model, 9B), `agenda-notes-ami-4b-run-20261205.md` and `agenda-notes-ami-hygiene-run-20261206.md` (4B), and `agenda-notes-regiurn-14b-20261208.md` (14B, 27B; PR 707).

## The 2026-12-08 bake-off in detail

Why these three: the owner asked for recent open models of about 8B or smaller that fit on Regiurn while normal apps run. Gemma 4 E4B (Google, Apache-2.0) and LFM2-2.6B-Transcript (Liquid AI, built for meeting transcripts) were the newest candidates. Qwen3-8B (Apache-2.0) is the same family as the 14B, to separate the effect of size. Gemma 4 12B and Qwen3.5-9B were left out: the first is over 8B, the second had already failed on JSON output on the Mac.

Files, all from Hugging Face, sizes and sha256 matched after download:

| File                             | Source repository                   | Bytes         | sha256 (first 12) |
| -------------------------------- | ----------------------------------- | ------------- | ----------------- |
| gemma-4-E4B_q4_0-it.gguf         | google/gemma-4-E4B-it-qat-q4_0-gguf | 5,154,941,280 | 676c35070db6      |
| Qwen3-8B-Q4_K_M.gguf             | Qwen/Qwen3-8B-GGUF                  | 5,027,783,488 | d98cdcbd03e1      |
| LFM2-2.6B-Transcript-Q4_K_M.gguf | LiquidAI/LFM2-2.6B-Transcript-GGUF  | 1,563,669,248 | 74832bbf09a5      |

### Per-meeting judge counts

Columns: claims, gold decisions, strict, lenient, supported, partly supported, invented, duplicates, non-decisions. One judging pass saw all sets unlabelled.

| Set / meeting    | Claims | Gold | Strict | Lenient | Supported | Partial | Invented | Dup | Non-decision |
| ---------------- | ------ | ---- | ------ | ------- | --------- | ------- | -------- | --- | ------------ |
| LFM2 ES2006a     | 9      | 1    | 1      | 1       | 4         | 3       | 2        | 0   | 2            |
| LFM2 ES2002a     | 11     | 3    | 2      | 3       | 6         | 4       | 1        | 1   | 2            |
| LFM2 ES2006c     | 1      | 16   | 1      | 1       | 1         | 0       | 0        | 0   | 0            |
| LFM2 ES2002d     | 14     | 8    | 1      | 1       | 6         | 5       | 3        | 1   | 4            |
| **LFM2 total**   | 35     | 28   | 5      | 6       | 17        | 12      | 6        | 2   | 8            |
| Gemma ES2006a    | 10     | 1    | 1      | 1       | 7         | 3       | 0        | 0   | 8            |
| Gemma ES2002a    | 6      | 3    | 1      | 1       | 5         | 0       | 1        | 0   | 4            |
| Gemma ES2006c    | 1      | 16   | 1      | 1       | 1         | 0       | 0        | 0   | 0            |
| Gemma ES2002d    | 0      | 8    | 0      | 0       | 0         | 0       | 0        | 0   | 0            |
| **Gemma total**  | 17     | 28   | 3      | 3       | 13        | 3       | 1        | 0   | 12           |
| Anchor ES2006a   | 4      | 1    | 1      | 1       | 4         | 0       | 0        | 0   | 1            |
| Anchor ES2002a   | 5      | 3    | 1      | 1       | 5         | 0       | 0        | 0   | 1            |
| Anchor ES2006c   | 20     | 16   | 12     | 13      | 18        | 2       | 0        | 1   | 0            |
| Anchor ES2002d   | 19     | 8    | 4      | 6       | 18        | 1       | 0        | 2   | 1            |
| **Anchor total** | 48     | 28   | 18     | 21      | 45        | 3       | 0        | 3   | 3            |

Qwen3-8B was not judged because no meeting produced parseable claims.

### What went wrong with each model

- **LFM2-2.6B-Transcript:** fast (2, 2, 4 and 5 seconds) and never failed to parse, but it produced one claim for the 1,600-line ES2006c meeting (the harness also dropped 17 rows there), 17% of its claims were invented, and many cited lines do not support the claim. It is a summarizer, not a decision extractor.
- **Gemma 4 E4B:** 12 of its 17 claims were not really decisions, and the longest meeting (ES2002d) hit the 3,000-token cap in 33 seconds with JSON that did not parse, so it yielded 0 claims.
- **Qwen3-8B:** all four meetings failed to parse even with thinking off. The first reply was missing a closing bracket; the other three repeated rows until the cap (101, 79 and 83 rows with only 37, 18 and 18 distinct). A repeat run with replies saved gave the same result.

### Speed and memory

| Model                 | Seconds per meeting (ES2006a, ES2002a, ES2006c, ES2002d) | Layers on GPU | Peak GPU total, including other apps | Peak server working set | Lowest free RAM |
| --------------------- | -------------------------------------------------------- | ------------- | ------------------------------------ | ----------------------- | --------------- |
| LFM2-2.6B             | 2, 2, 4, 5                                               | 31/31         | 4,623 MiB                            | 651 MiB                 | 4,521 MiB       |
| Gemma 4 E4B           | 5, 3, 4, 33                                              | 43/43         | 5,882 MiB                            | 3,562 MiB               | 3,160 MiB       |
| Qwen3-8B              | 7, 31, 42, 47                                            | 37/37         | 9,883 MiB                            | 924 MiB                 | 5,653 MiB       |
| Qwen3-14B (earlier)   | 25, 21, 37, 115                                          | 36/41         | 12,076 MiB                           | 2,581 MiB               | 4,332 MiB       |
| Qwen3.5-27B (earlier) | 77, 86, 189, 191                                         | 39            | about 10,790 MiB                     | n/a                     | 6,211 MiB       |

Small models are fast, but speed was never the limit. The earlier 4B run used 3,569 MiB of video memory on the W10 PC.

## Hardware and settings

- **Regiurn:** RTX 3080 12 GB, 32 GB RAM, Windows. llama.cpp b12854 CUDA 12, `--fit off -ngl 99 -c 32768`, q8_0 key and value cache, one slot, `--cache-ram 0`, `--load-mode none` (Gemma's scored run used `--load-mode mmap`; with `none` its first load dropped free RAM to about 400 MiB and was stopped). Chrome and other apps were open, as in normal use, apart from the 27B run (Chrome and ChatGPT closed).
- **Harness:** `packages/outline/eval/model-test/agenda-whole.ts` from main at fdd6d713 for the bake-off (outline code unchanged since the 14B and 27B runs), prompt v1, thinking off, 3,000 token cap, temperature 0, seed 20261115.
- **Earlier runs:** 4B on W10 (RTX A3000 6 GB, llama.cpp b13007, `-c 8192 -ngl 99`); 9B on the Mac (M5, 16 GB unified, `-c 8192` two-pass and `-c 24576` whole meeting).
- **Judge:** a Claude model, in a separate session from the one that ran the models, reading claims unlabelled, with the 48 claims of the strong-model run in each pass as an anchor.

## Caveats

- Four meetings, one judging pass per set, and a Claude judge scoring Claude-written anchor claims. The judge states its ranking confidence as high and individual counts as good to about 1 to 3 either way. The anchor scored 18 strict in every recent pass but 21 to 23 lenient, so lenient numbers are the softer ones.
- LFM2 ran at temperature 0 with the shared prompt because the harness cannot set its recommended 0.3 and system prompt. It might do somewhat better in its own recommended setup, but 35 claims and 17% invented leave a long gap.
- The free-RAM lows for LFM2 and Gemma used a different Windows counter from the earlier runs (A-1572), so they may read higher than the true minimum.
- Two background memory samplers left over from the 14B and 27B work ran until the bake-off, which cost a little extra load (A-1573). Their effect on the numbers is not measured.
- Models differ in generation and size at once (Qwen3 against Qwen3.5, Gemma 4, LFM2), so the table cannot separate size from generation. The ordering of the 8B and smaller models is weak evidence; the gap to the bars is not.
- The 4B and 9B rows use an older lexical scorer. The gold annotations are sparse, so a correct claim for a decision the annotators missed counts as unmatched, which makes the strict numbers conservative.

## Licences

- Gemma 4 E4B and Qwen3-8B: Apache-2.0.
- LFM2-2.6B-Transcript: LFM 1.0 licence. Commercial use only when annual revenue is under $10M, redistribution must keep the licence and notices, the patent grant ends if the user sues, and breach ends the licence. This would need a legal read before Scribe could bundle it. Its LICENSE file was not saved with the model.

## Where raw results are kept

Raw replies, claim files and judge output stay outside git on Regiurn (`C:\Users\brand\scrb-private-eval\bakeoff-20261208`), and the model files in `C:\Users\brand\scrb-dev-assets\models\llm\bakeoff-20261208` (11.7 GB, kept). They hold meeting text from public AMI data only.
