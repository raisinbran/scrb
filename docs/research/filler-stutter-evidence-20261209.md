# Filler and stutter evidence (slice 2): reference counts only, model run not completed

**Status:** reference side complete over all 171 meetings; model side measured on one 14-minute meeting only (see "Update: model-side run" at the end). Public AMI data only; no owner recordings; no transcript text in this note. Plan: `docs/plans/filler-and-stutter-removal-20261208.md`. Rule module: draft PR 715 (`packages/storage/src/disfluency.ts` at `4a474a12`).

## What ran

- **Reference:** all 171 meetings in the local AMI manual annotations (`words` layer, every speaker, 978,212 words). Each speaker's words, with punctuation re-attached to the preceding word, went through the real `applyDisfluencyFilter` (repeats on) and a filler count over `FILLER_WORDS`. Timing for the 700 ms gap rule is the annotation's own.
- **Model output: not obtained.** I ran the app's own whole-file speech stage (`transcribeWholeFile`, installed app `whisper-cli.exe`, `ggml-large-v3-turbo-q5_0`, Silero VAD) on public AMI Mix-Headset audio, CPU only, 2 threads, below-normal priority, hard cap 18 minutes (inside the 20-minute rule). The first and shortest meeting (IS1009a, about 14 minutes of audio) did not finish inside the cap and was stopped, so no model words exist. Regiurn's installed whisper build is CPU only (no GPU was used). The run started 18:37 PT on 2026-12-08; the program logged it stopped at 20:02 PT, far past the 18-minute cap (cause unknown; the PC may have slept, which stalled the cap timer). See incident A-1542.
- **Not done, and why:** a rerun needs more time than 20 minutes (see "What is needed").

## Reference results (all 171 meetings)

| Measure | Count | Per 1000 words |
| --- | --- | --- |
| Filler tokens on the plan's list | 43,451 | 44.4 |
| of which "uh" | 25,765 | 26.3 |
| of which "um" | 12,394 | 12.7 |
| of which "mm" | 3,831 | 3.9 |
| of which "hmm" | 1,446 | 1.5 |
| of which "er", "hm" | 15 | under 0.1 |
| Collapsible runs (rule as written) | 8,097 | 8.3 |
| Words the repeat rule hides | 8,953 | 9.2 |
| Immediate repeats of any non-filler word (gap 700 ms or less, no sentence end) | 16,772 | 17.1 |

- The repeat rule's closed list covers about half (53%) of all immediate repeats; the rest (for example emphatic doubles of other words) are left alone by design.
- Of the collapsible runs, about 91% are two words long, about 8% three, under 2% four or more. Most-collapsed words, in order: "the", "I", "to", "a", "and", "it", "we", "you". Nothing outside the eligible list can be hit.
- AMI annotators wrote fillers out in full, so these rates are an upper bound for the filler switch only if the model transcribes them as faithfully; **what our pipeline emits is the open question and is unmeasured here.**

## False-hide check of the repeat rule (reference side)

I hand-read a seeded random sample of 200 collapsed runs from the reference (the model side had no runs to add). For each I read about 9 words before and 7 after, and judged whether collapsing it would remove something the speaker meant.

- **199 of 200 were true stammers or restarts** (including runs of three to five, and doubles after a stop-start). Collapsing them gives the clean version.
- **1 of 200 was a legitimate repeat:** the same pronoun ended one clause and began the next, separated only by a comma. The rule ignores commas (only sentence-ending marks stop a run), so it would have hidden one of the two.
- So the plan's target (zero legitimate repeats in 200) was **narrowly missed: 1 of 200, 0.5%** (95% upper bound about 2.8%).
- Commas inside a collapsible run are rare: roughly 1.4% of runs (about 100 of about 7,100 counted in a quick second pass that did not decode apostrophe entities, so treat as approximate).

## Reading

- **Repeats:** the rule is nearly clean on human-verbatim text. A one-line tightening, "a comma between the repeated words stops the run", would have removed the single miss at the cost of leaving at most about 1.4% of real stammers visible. That is a slice-3 decision for the owner; no rule change is made here.
- **Fillers:** about 44 per 1000 words in the reference. Whether the model keeps them is the number that decides whether the filler switch is worth building. Not answerable from this run.
- The reference counts do not describe our output: the model's own rate of fillers, of repeats, and of invented duplicates remains unmeasured.

## What is needed to finish

1. Owner approval for a model run longer than 20 minutes (the 14-minute meeting did not finish in 18 minutes at 2 threads; I estimate 10 to 20 minutes per meeting at 4 threads, so 30 to 60 minutes for the three shortest meetings), and a window when no recording or processing is running (heat: the CPU reaches about 100 C at 4 threads).
2. Local AMI audio exists for IS1009a, ES2004a, TS3003a, ES2015c, ES2003c only. The meeting layer (speaker splits) is not needed for the filler counts. For repeats the run would treat all words as one speaker, which can only over-count collapses; each is then checked against the reference speaker.
3. Scripts and the raw reference summary are on Regiurn at `C:\Users\brand\scrb-dev-assets\eval-filler-20261209` (outside git, kept per the evidence-retention rule).

## Update: model-side run (one meeting)

**Run.** Public AMI IS1009a only (839 s of audio), the app's own whole-file speech stage (installed `whisper-cli.exe`, `ggml-large-v3-turbo-q5_0`, Silero VAD), CPU, 2 threads, below-normal priority, 12-minute cap, no live temperature stop (owner choice). Started 23:30:03 PT, finished 23:38:38 PT on 2026-12-08: 514 s wall (0.61 times real time), within the cap. No recording or Scribe processing was running at start. The earlier 60 s timing clip took 44.7 s wall. Device: Regiurn (CPU only; no GPU build exists on the PC and none was downloaded). All words were treated as one speaker (no speaker splits), which can only over-count collapses.

**This is one meeting and 1,628 model words, so every rate below is thin.** Treat it as a direction, not a measurement of the whole corpus.

| Same meeting | Model output | AMI reference |
| --- | --- | --- |
| Words | 1,628 | 1,986 |
| Filler tokens on the list | 6 (3.7 per 1000 words) | 77 (38.8 per 1000) |
| Collapsible repeat runs (rule as written) | 2 (1.2 hidden words per 1000) | 15 (7.6 per 1000) |
| Immediate repeats of any non-filler word | 4 | 28 |

- **The model drops most fillers and most stutters on its own:** it kept about 8% of the reference fillers (6 of 77) and about 13% of the collapsible repeats (2 of 15). On this meeting the filler switch would hide about 4 words per 1000 and the repeat switch about 1 per 1000.
- **False hides on the model side:** both collapses were checked against the reference speaker's own words and by hand: both were real spoken stammers (0 of 2 legitimate). A 200-case sample is not possible from this run; the 200-case hand check above (reference side) still stands.

## The two cases the owner asked to track

**(a) A filler carrying sentence-ending punctuation between two copies of the same eligible word.** The rule would collapse across the hidden filler, because the kept word itself has no sentence mark.
- Model output (IS1009a): **0 cases.**
- Reference, all 171 meetings: **1 case** (0.001 per 1000 words). Collapsing was correct (a restart after the filler). So 1 correct, 0 wrong. Too rare to matter either way.

**(b) A comma between two repeated eligible words** (gap 700 ms or less).
- Model output (IS1009a): **0 cases** (so zero legitimate and zero stammers there).
- Reference, all 171 meetings: **108 cases**, about 1.3% of collapsible runs (0.11 per 1000 words). I hand-read a seeded random sample of 99 of them (about 9 words either side): **42 were legitimate repeats** (the word ends one clause and begins the next, for example an object pronoun then a subject pronoun, "you" before a question or aside, or "so" before "that"), and **57 were stammers**. So roughly 42% of comma-separated repeats are legitimate.
- Whisper output punctuates more than AMI annotators did, so comma frequency in model output may differ from the reference; on the one meeting run it was zero.

**What this says about the rule.** Stopping a run at a comma would protect about 46 legitimate repeats (estimated from 42 of 99 across 108) and leave about 62 real stammers visible, out of about 8,100 collapsible runs in the reference: 0.6% legitimate hides avoided against 0.8% stammers left. It is a small trade either way; the owner can choose it in slice 3. No rule change is made in this PR.

**Remaining gap.** Only one meeting has model output. The model's filler and repeat rate, comma frequency and punctuation behavior on other meetings, and on the owner's real recordings, remain unmeasured.
