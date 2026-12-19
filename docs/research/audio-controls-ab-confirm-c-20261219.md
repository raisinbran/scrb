# Audio controls: confirmation of the sensitivity result on a second meeting set (2026-12-19)

Round 1 (`audio-controls-ab-20261219.md`, PR #752) found Silero threshold 0.3 better than the current default. This repeats Test C's two relevant arms on separate AMI meetings. Harness: `scripts/research/audio-controls-ab.mts --meetings ES2004b,ES2004c,ES2004d,IS1009b,IS1009c,IS1009d,TS3003b,TS3003c,TS3003d --babble ES2004a,IS1009a,TS3003a --arms current,vad-0.3 --scored-counts --repeat`. Model large-v3-turbo-q5_0, final-pass settings (Silero VAD on). Mac, Apple Silicon; recognizer time 113 s. Numbers only.

## Test set

9 meetings (b, c, d of ES2004, IS1009, TS3003), none used in round 1. Window rule as round 1 (30 s, one speaker at least 90% of words and at least 60 words, time order), but counted exactly as `score_ami_wer.py` counts (its `reference()`; checked equal to the scorer's `ref_words` on 3 windows), up to ceil(1000/9) scored words per meeting, then topped up in time order. 18 windows, **1,285 scored words**: ES2004b B 90-120 (60), C 210-240 (73); ES2004c B 150-180 (60), D 240-270 (87); ES2004d C 240-270 (77), C 300-330 (65); IS1009b D 120-150 (97), 150-180 (91); IS1009c A 90-120 (71), 210-240 (62); IS1009d A 90-120 (60), 270-300 (78); TS3003b A 120-150 (66), 150-180 (70); TS3003c A 150-180 (66), D 360-390 (70); TS3003d A 90-120 (62), 120-150 (70). Babble comes from ES2004a, IS1009a and TS3003a (outside the set).

## Results

WER % (errors / 1,285 words):

| Arm | clean | quiet (-14 dB) | babble 5 dB | pink-only words (3 min) |
|---|---|---|---|---|
| current | 13.9 (178) | 17.6 (226) | 34.5 (443) | 0 |
| threshold 0.3 | 15.2 (195) | 17.5 (225) | 35.2 (452) | 0 |

Babble-only (real speech, not pure false triggers): current 431, 0.3 424 words.

Difference of 0.3 against current: clean +1.3, quiet -0.1, babble +0.7.

## Repeat check

Current arm, clean, run twice: transcripts identical (same words), 178 errors both times. The recognizer is deterministic here.

## Verdict

**Not confirmed.** The bar needs at least 1.0 point better in some condition and none more than 0.5 worse. 0.3 is better by at most 0.1 point and is worse in clean (+1.3) and babble (+0.7). Round 1's gain (babble -6.0) did not reproduce on independent meetings, so the threshold effect looks like noise from the first small set. A sensitivity control is **not supported** by the data.
