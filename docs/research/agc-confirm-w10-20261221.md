# Gain control: confirmation on a second meeting set (W10, 2026-12-21)

Round 1 (`audio-controls-ab-w10-20261219.md`, PR #752) found automatic gain control (AGC) worth building. This repeats Test B on nine other AMI meetings. No app code or app control was changed. Numbers only, no transcript text.

Command: `scripts/research/audio-controls-ab.mts --test B --loud --repeat --scored-counts --meetings ES2004b,ES2004c,ES2004d,IS1009b,IS1009c,IS1009d,TS3003b,TS3003c,TS3003d` (helper, recognizer, small.en model and Python given as options). Windows PC (Dell Precision 7760, Intel Xeon W-11855M, NVIDIA RTX A3000 Laptop GPU), Node v26, Python 3.13.0 (the interpreter bundled in the owner's ChatGPT tools folder; nothing installed). Arm on = `--agc on --ns off --aec off`; arm off = the unprocessed WAV.

## Setup (all OK)

- `scrb-apm-filter.exe` in `native/apm-filter/build/`: SHA-256 `0c3e35f7...b3f81` equals `binarySha256` in `apm-filter-build-manifest.json`. Not rebuilt.
- `whisper-cli.exe`: whisper.cpp checkout at 284029c07012d2000941a08d38a31ffb71f4734e.
- Models: `ggml-large-v3-turbo-q5_0.bin`, `ggml-small.en-q5_1.bin`, `ggml-silero-v6.2.0.bin` present (files read by the run; their hashes are checked by `scripts/dev-assets.sh`, not re-checked here).
- AMI ES2004b/c/d, IS1009b/c/d, TS3003b/c/d Mix-Headset and annotations present. ES2004a, IS1009a and TS3003a were not used.

## Harness change (made before any run, not changed after)

New flag `--loud` in `scripts/research/audio-controls-ab.mts`: adds Test B condition `loud+10dB` (input +10 dB, samples limited to full scale) and records, per arm, the count of clipped samples (16-bit samples with absolute value at least 32766, that is at or within 1 LSB of full scale) in the WAV the recognizer reads. Without `--loud` every default is unchanged. The `--repeat` check now also covers Test B (off arm, normal, large-v3-turbo). The first harness run was this one; no result was seen before the change.

## Test set

Window rule as the confirm-C report (30 s, one speaker at least 90% of the words and at least 60 words, time order, words counted as `score_ami_wer.py` counts them, up to ceil(1000/9) = 112 per meeting, then topped up to at least 1,000). Count check against the scorer's `ref_words` passed on 3 windows. 18 windows, **1,285 scored words** (the same window list as the confirm-C report): ES2004b B 90-120 (60), C 210-240 (73); ES2004c B 150-180 (60), D 240-270 (87); ES2004d C 240-270 (77), C 300-330 (65); IS1009b D 120-150 (97), D 150-180 (91); IS1009c A 90-120 (71), A 210-240 (62); IS1009d A 90-120 (60), A 270-300 (78); TS3003b A 120-150 (66), A 150-180 (70); TS3003c A 150-180 (66), D 360-390 (70); TS3003d A 90-120 (62), A 120-150 (70). Windows are joined with 1 s gaps, filtered as one file (silent reference WAV for `--ref`), transcribed with final-pass settings (Silero VAD on), split by time and scored. One run per cell.

## Results

WER % (errors / 1,285). Difference is on minus off in points (negative = gain control better).

large-v3-turbo-q5_0 (judged):

| Condition | off | on | difference |
|---|---|---|---|
| normal | 14.3 (184) | 12.3 (158) | -2.0 |
| quiet -14 dB | 18.4 (236) | 11.6 (149) | -6.8 |
| very quiet -28 dB | 27.1 (348) | 12.5 (161) | -14.6 |
| loud +10 dB | 13.0 (167) | 11.1 (142) | -1.9 |

small.en-q5_1 (alongside, not used for the verdict):

| Condition | off | on | difference |
|---|---|---|---|
| normal | 16.3 (210) | 11.8 (152) | -4.5 |
| quiet -14 dB | 19.1 (245) | 11.9 (153) | -7.2 |
| very quiet -28 dB | 28.8 (370) | 13.2 (170) | -15.6 |
| loud +10 dB | 12.6 (162) | 12.1 (156) | -0.5 |

## Clipped samples

Samples at or within 1 LSB of full scale, in the whole transcriber input (same counts for both models):

| Condition | off | on |
|---|---|---|
| normal | 236 | 204 |
| quiet -14 dB | 0 | 167 |
| very quiet -28 dB | 0 | 43 |
| loud +10 dB | 16,958 | 172 |

The 236 in normal come from the source recordings themselves. In loud, off keeps the 16,958 clipped samples made by the +10 dB limiting; on has 172 (the filter's gain control pulled the level down). In quiet and very quiet, on creates 167 and 43 clipped samples from none (about 0.01% of the 1.2 M samples), so the filter's output does touch full scale after boosting; it is a small count and not in the pass bar.

## Repeat check

Off arm, normal, large-v3-turbo, run twice: transcripts identical (same words), 184 errors both times.

## Time

Recognizer time 3,545 s total (large-v3-turbo 2,689 s, small.en 856 s), 17 large and 8 small runs, including the repeat.

## Verdict

Pass bar, fixed before the run: on large-v3-turbo, on at least 2.0 points lower in quiet or very quiet; normal and loud each no more than 0.5 point higher; on adds no clipped samples in loud compared with off.

- Quiet 6.8 lower and very quiet 14.6 lower: met.
- Normal 2.0 lower and loud 1.9 lower (none higher): met.
- Loud clipped samples: on 172, off 16,958, so on adds none: met.

**Gain control confirmed** on a second, independent meeting set. Small.en agrees in direction in all four conditions. One run per cell, 18 windows with one speaker each; the effect at normal levels is small enough (about 2 points) that it should not be claimed beyond "no worse".
