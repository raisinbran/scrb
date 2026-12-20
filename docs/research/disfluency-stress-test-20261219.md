# Filler and repeat stress test on high-disfluency text (2026-12-19)

Scope: a cloud-only test, no model run, no app code changed. It checks (1) the hiding rules in `packages/storage/src/disfluency.ts` (PR 715, with slice 3a, PR 739, on top) and (2) the repeat-typo word guard in `packages/app-core/src/vocabulary-exact.ts` (PR 740, main at 86adcbe). Method, counts and judgments only; no transcript text is quoted. The test scripts live outside git.

## Data

- AMI manual annotations v1.6.2 (public, CC BY 4.0), sha256 `b56e5bab...f9d` as pinned in `scripts/dev-assets.sh`. 171 meetings, 978,212 words, 80,489 speaker turns (a pause over 1 s ends a turn). Words are the human reference with its own punctuation, attached to the word before it, so commas and full stops are present.
- A synthetic set of 50 seeded sentences (legitimate repeats, comma repeats, fillers before a full stop, quotes, contractions) with the intended output written down before the run.
- Word list for the guard: SCOWL English plus American, level 70, rebuilt from `wordlist-english` 1.2.1 (111,630 words, the same count as `docs/plans/lexicon-scowl.md`).

## 1. Hiding (fillers and repeats)

Both switches on, slice 3a code (head f941c57).

| Measure                                          | Result                                          |
| ------------------------------------------------ | ----------------------------------------------- |
| Fillers hidden                                   | 43,451 (44.4 per 1000 words)                    |
| Repeat words collapsed, repeats switch alone     | 8,953 (9.2 per 1000)                            |
| Repeat words collapsed, both switches            | 9,552 (557 more only after a filler was hidden) |
| Turns that vanish because they hold only fillers | 4,143 of 80,489 (5.1%)                          |

Caveats on these numbers. AMI word times are contiguous (each word ends where the next starts), so the 700 ms gap rule never fired on this text; the synthetic set shows it works (a 400 ms gap collapses, 800 ms does not). Collapse counts are therefore an upper bound for text with real pauses. The 4,143 vanishing turns are lone "Mm." and "Hmm." replies; whether hiding a whole turn is wanted is a design call, not a bug.

### Hand-read collapses

Every label below is my own hand reading of the words around each collapse. Wrong means the repeat was legitimate or the collapse changed the meaning. Uncertain means a reasonable reader could go either way. Unclear cases are not counted as correct.

| Sample                                                                                              | n   | Correct | Wrong | Uncertain |
| --------------------------------------------------------------------------------------------------- | --- | ------- | ----- | --------- |
| Random collapses (seed 19, drawn before the apostrophe fix, so they exclude "it's it's" style runs) | 100 | 99      | 1     | 0         |
| Targeted words: "is" 30, "so" 18, "you" 14, "it" 14, "on" 10, "in" 10, "to" 8 (no comma)            | 104 | 98      | 2     | 4         |
| Every collapse across a comma (all 103 in the pre-fix set)                                          | 103 | 57      | 38    | 8         |

The 1,061 collapses added by contractions ("it's it's", "that's that's", "I'm I'm", "we're we're") were skimmed in full: all read as genuine stammers.

Findings:

1. **Collapsing across a comma is where it goes wrong.** 38 of 103 comma collapses were wrong. All 38 involve "it" (29), "you" (7) or "so" (2): a clause end followed by a new clause, as in "if you drop it, it breaks" becoming "if you drop it breaks". The other 50 comma cases (I, we, they, she, the, a, an, to, of, for, and, but, is, on, in) were all correct, with 0 wrong. A comma rule that excludes "it", "you" and "so" would have kept 50 correct collapses and removed all 38 wrong ones on this sample, at the cost of about 7 correct "it, it", "you, you" and "so, so" stammers left visible. This is the open "comma policy" question from the plan; the data supports allowing the comma only for the words that cannot end a clause as an object ("I, I think" style).
2. **Legitimate "is is" is rare but real.** In 30 random non-comma "is is" collapses, 2 were the grammatical "what X is is Y" form. Rate over the sample is about 7% of "is is" collapses and well under 0.1% of all collapses.
3. **Everything else held.** "so so", "you you", "it it", "on on", "in in", "to to" without a comma: all but 6 of 104 correct, 4 uncertain (a particle plus a preposition, or an object plus a subject run together).
4. **Overall estimate.** Without commas, wrong collapses were 3 in 204 hand-read (1.5%, with 4 more uncertain). With commas included at AMI's rate (about 1.4% of collapses carry a comma), the wrong share across all collapses is about 2%, almost all from the comma cases.

### Synthetic seeded set (50 sentences)

31 of 50 came out as intended. The 19 that did not:

- **Meaning changed (11):** the comma cases above ("drop it, it", "open it, it", "you, you", "so, so" twice, "on, on", "in, in"), "what it is is", "all that is is", "so so cold" (the emphatic "so so"), and a band name "The The".
- **Cosmetic (8):** the kept word is the last attempt, so a sentence-initial capital is lost ("We, we need" gives "we need"; same for "The the", "But but", "To to", "We we we", "It's it's", "That's, that's"), and an opening quote on the first repeated word is dropped (`"I, I do,"` gives `I do,"`). The quote loss damages output rather than just style.
- Working as intended: "I, I think" collapses; "I um. I agree" collapses past the hidden filler; "very very", "had had", "that that" are untouched (words not eligible); "Uh-huh", "okay", "oh", "ah" stay; fillers inside a collapsed run collapse together.

## 2. Repeat-typo word guard (PR 740)

The guard only runs when a user has taught a form ("heard X, meant Y"). A false automatic fix needs a taught form that equals something people really say and that the guard calls a non-word. Two arms:

- **Arm A, 3,000 real-word forms.** The 3,000 most frequent single words and word pairs in the AMI text were all taught as forms. Result: **0 automatic fixes** and 1,230,321 suggestions, every one with reason `real-word`. The guard never auto-fixed ordinary speech.
- **Arm B, worst case.** Every word type the guard calls a non-word (2,882 types, 11,654 tokens, 1.2% of the text) was taught as a form. All 11,654 would auto-fix, by construction. This measures the surface, not an expected rate: the guard is only wrong if a user has taught exactly one of these spellings. Hand reading 120 of the 2,882 types (the 60 most common and 60 random):
  - Real things a speaker can say but the guard misses: 79 (66%). Mostly hyphenated compounds ("user-friendly" style), British spellings (the word list is English plus American only, so "colour", "programme", "recognise" are non-words), names and weekday words.
  - Truncated fragments from the human reference: 20. A learned form equal to one of these is unlikely.
  - Notation artefacts (AMI spells acronyms with underscores): 15. Not reachable from real recognizer output.
  - Other (misspellings, nonsense): 6.

What-if, no app change made: adding British SCOWL (115,490 words) and treating a hyphenated word as a word when every part is listed removes 39% of that surface (11,654 to 7,134 tokens). The rest is names, fragments and notation.

Conclusion for the guard: no false automatic fix with realistic input; a residual risk for taught forms that equal a British spelling, hyphenated compound or name.

## Not measured

Real model output (the live engine and the final pass punctuate differently from the human reference, so the comma and sentence-end rates will differ); real recordings; word timing with real pauses; the screen, search and export wiring (slice 3a hooks); any non-English text.

## What would change if acted on

Not done here. Candidates, for the owner and plan to weigh: restrict comma collapsing to words that cannot end a clause as an object; keep the original sentence-initial capital and any opening quote on a collapsed run; consider "is is" as non-collapsing when a "what/all ... is" clause precedes it (small gain, easy to get wrong); decide whether a turn made only of "Mm." or "Hmm." should vanish; add British spellings and hyphen-part rule to the guard list.
