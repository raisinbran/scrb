# Audio controls: noise suppression and gain control on W10 (2026-12-19)

Tests A and B from PR #752 on the Windows PC (Dell Precision 7760, Intel Xeon W-11855M, NVIDIA RTX A3000 Laptop GPU). Harness: `scripts/research/audio-controls-ab.mts --scored-counts --test A|B --repeat` (helper, recognizer and Python paths as options). Numbers only, no transcript text.

## Setup (all OK)

- Branch `claude/audio-controls-evidence` updated with `git pull --ff-only`; existing changes kept.
- `scrb-apm-filter.exe`: OK, already built here (`native/apm-filter/build/`); its SHA-256 and the source SHA-256 match `apm-filter-build-manifest.json`. Not rebuilt.
- `whisper-cli.exe`: OK, `scrb-dev-assets/upstream/whisper.cpp/build/bin/`, whisper.cpp checkout at 284029c07012d2000941a08d38a31ffb71f4734e.
- Models: OK, `scrb-dev-assets/models/whisper/`: `ggml-large-v3-turbo-q5_0.bin`, `ggml-small.en-q5_1.bin`, `ggml-silero-v6.2.0.bin`.
- AMI ES2004a, IS1009a, TS3003a Mix-Headset and annotations: OK, `scrb-dev-assets/downloads/ami/`.
- Node v26 (not 22) with the repo's `tsx`, Python 3.13. Nothing installed or changed system-wide.

## Test set

Round 1 meetings, scored-word counting as `score_ami_wer.py` (checked equal to its `ref_words` on 3 windows). 15 windows, **1,003 scored words**: ES2004a B 90-120 (66), 120-150 (69), 150-180 (71), 660-690 (63); IS1009a A 120-150 (68); TS3003a A 60-90 (64), 120-150 (60), 150-180 (67), 210-240 (62), 330-360 (78), 360-390 (61), 390-420 (61), 420-450 (76), 480-510 (70), 1140-1170 (67). Windows are joined with 1 s gaps, filtered as one file (silent reference WAV for `--ref`), transcribed with final-pass settings (Silero VAD on), split by time and scored. Pink noise seed 1234 (+ window index); babble = three other-meeting windows summed. Small.en used the same final-pass settings through the CLI, not the live server path.

## Test A: noise suppression

WER % (errors / 1,003). Standard = `--ns moderate`, strong = `--ns high`, both `--aec off --agc off`.

large-v3-turbo-q5_0 (judged):

| Condition | off | standard | strong |
|---|---|---|---|
| clean | 13.9 (139) | 13.9 (139) | 13.4 (134) |
| pink 10 dB | 15.3 (153) | 16.1 (161) | 16.3 (163) |
| pink 5 dB | 23.7 (238) | 23.4 (235) | 27.9 (280) |
| babble 10 dB | 16.5 (165) | 22.5 (226) | 19.3 (194) |
| babble 5 dB | 38.3 (384) | 39.6 (397) | 34.4 (345) |
| pooled noisy | 23.4 (940) | 25.4 (1019) | 24.5 (982) |

small.en-q5_1 (alongside):

| Condition | off | standard | strong |
|---|---|---|---|
| clean | 12.7 (127) | 13.3 (133) | 13.3 (133) |
| pink 10 dB | 23.1 (232) | 19.4 (195) | 19.3 (194) |
| pink 5 dB | 25.4 (255) | 27.6 (277) | 26.3 (264) |
| babble 10 dB | 24.2 (243) | 24.4 (245) | 28.2 (283) |
| babble 5 dB | 44.1 (442) | 47.3 (474) | 45.7 (458) |
| pooled noisy | 29.2 (1172) | 29.7 (1191) | 29.9 (1199) |

**Verdict: not worth building.** The bar needs pooled WER at least 2.0 points lower than off, lower in at least 3 of 4 noisy conditions, and clean no more than 0.5 higher. On large-v3-turbo standard is 2.0 points worse pooled (better in 1 of 4), strong is 1.1 worse (better in 1 of 4, babble 5 dB). Small.en agrees: neither level is better pooled. Suppression helps pink noise for small.en at 10 dB only.

## Test B: automatic gain control

Arm on = `--agc on --ns off --aec off`.

| Condition | model | off | on |
|---|---|---|---|
| normal | large | 13.9 (139) | 12.1 (121) |
| quiet -14 dB | large | 14.9 (149) | 13.6 (136) |
| very quiet -28 dB | large | 53.0 (532) | 12.7 (127) |
| normal | small | 12.7 (127) | 11.7 (117) |
| quiet -14 dB | small | 12.7 (127) | 13.7 (137) |
| very quiet -28 dB | small | 53.8 (540) | 12.4 (124) |

**Verdict: worth building** by the bar (on at least 2.0 points lower in quiet or very quiet, normal no more than 0.5 higher): very quiet is 40.3 points lower on large-v3-turbo, quiet 1.3 lower, and normal 1.8 lower. Small.en agrees for very quiet (41.4 lower) but is worse at -14 dB (+1.0). The gain is almost all in the very-quiet case, where recognition collapses without gain control; at ordinary levels the effect is within about 2 points. One run per arm, 15 windows from 3 meetings, one speaker per window, so confirm on a separate meeting set before shipping.

## Repeat check

Test A off arm, clean, large-v3-turbo, run twice: transcripts identical, 139 errors both times. Not repeated further.

## Time

Recognizer time 5,735 s (A, including the repeat) and 1,986 s (B).
