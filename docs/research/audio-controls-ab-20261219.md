# Audio controls A/B: measured effect (2026-12-19)

Question: which greyed Settings > Audio controls help transcription? Public AMI audio only; numbers only, no transcript text. Harness: `scripts/research/audio-controls-ab.mts`. Run on the Mac (Apple Silicon) at base commit `73d4277a`. One run per arm; run-to-run determinism was not separately checked. Test C runs took 315 s of recognizer time in total.

## Feasibility

- Branch, assets (`dev-assets.sh` upstream, tools, asr, ami, build): OK. `whisper-cli`, `ggml-large-v3-turbo-q5_0.bin`, `ggml-small.en-q5_1.bin`, `ggml-silero-v6.2.0.bin`, AMI ES2004a, IS1009a, TS3003a Mix-Headset and annotations are present. (The sherpa-onnx part of the build printed `install_name_tool` rpath errors; unrelated to these tests.)
- meson and ninja: installed into `~/scrb-dev-assets/tools/venv` only.
- **Audio filter on macOS: MISSING.** `native/apm-filter/build.sh` fails compiling `apm_filter.cpp`: `webrtc/rtc_base/platform_thread_types.h:20:10: fatal error: 'winsock2.h' file not found`. The filter source was not patched. **Tests A (noise suppression) and B (automatic gain control): NOT RUN. They need the W10 PC**, where the Windows build is verified. They were then run on the W10 PC: results in [audio-controls-ab-w10-20261219.md](audio-controls-ab-w10-20261219.md).
- Python 3 for `score_ami_wer.py`: OK.

## Test set

Windows: 30 s, one speaker at least 90% of the words and at least 60 words, in time order per meeting, first up to a third of 1,000 words per meeting, then topped up in time order from the remaining qualifying windows. Only one IS1009a window qualifies, hence the top-up. A first attempt was discarded before any result was used for selection: its selection counter did not unescape XML entities and the per-meeting cap left only 648 scored words, below the 1,000 required. The selection was fixed (not tuned on results) and everything re-run.

14 windows, 1,022 words by the selection counter; the scorer counts **924 reference words** (it drops more tokens), a little under the 1,000 asked for. Windows (meeting, speaker, start-end s, words): ES2004a B 90-120 (72), 120-150 (75), 150-180 (83), 660-690 (67); IS1009a A 120-150 (72); TS3003a A 60-90 (74), 120-150 (68), 150-180 (75), 210-240 (68), 300-330 (62), 330-360 (90), 360-390 (67), 390-420 (69), 420-450 (80).

Windows are joined with 1 s gaps into one WAV per condition, transcribed once per arm with the final-pass settings (large-v3-turbo-q5_0, Silero VAD on unless the arm says otherwise), split back by time and scored per window for its speaker, then pooled. Babble = three other-meeting qualifying windows summed, at 5 dB SNR against the window's level. Noise-only files: 3 min at the level of the 5 dB babble condition (pink noise, seed 1234; babble from 3 summed streams of qualifying windows). The live model (small.en) was not run, because only A and B ask for it.

## Test C: input sensitivity and advanced voice activity

WER % (errors / 924 words):

| Arm | clean | quiet (-14 dB) | babble 5 dB |
|---|---|---|---|
| current (Silero, default) | 14.5 (134) | 13.7 (127) | 37.7 (348) |
| Silero threshold 0.3 | 12.4 (115) | 13.7 (127) | 31.7 (293) |
| Silero threshold 0.7 | 14.2 (131) | 16.3 (151) | 34.1 (315) |
| VAD off | 11.5 (106) | 11.7 (108) | 40.4 (373) |
| gate -55 dBFS | 15.6 (144) | 80.3 (742) | 34.8 (322) |
| gate -45 dBFS | 66.7 (616) | 94.0 (869) | 64.8 (599) |

Words output with no target speech, 3 min each. The babble file contains real speech from other people, so those counts are not pure false triggers; pink noise is the clean false-trigger test.

| Arm | pink only | babble only |
|---|---|---|
| current | 0 | 338 |
| 0.3 | 0 | 351 |
| 0.7 | 0 | 369 |
| VAD off | 12 | 366 |
| gate -55 | 0 | 392 |
| gate -45 | 0 | 51 |

Verdict against the fixed bar (a non-default arm at least 1.0 point better in some condition, no condition more than 0.5 worse, or false-trigger words cut by half with none worse):

- **Threshold 0.3 meets the bar**: clean -2.1, quiet 0.0, babble -6.0 points versus current. By the bar a sensitivity control is **worth building**. Caveats: one run, 14 windows from 3 meetings, one speaker per meeting; the babble gain is the largest single effect and should be confirmed on a second window set before shipping. The confirmation run on 9 separate meetings did not confirm it: see [audio-controls-ab-confirm-c-20261219.md](audio-controls-ab-confirm-c-20261219.md).
- VAD off fails (babble +2.7), threshold 0.7 fails (quiet +2.6), gate -55 fails (quiet +66.6), gate -45 fails (+52 clean). Energy gates are harmful here: the AMI headset mix sits low, so gating at these levels cuts speech. The false-trigger route does not pass: no arm halves the counts without breaking a condition (gate -45 cuts babble-only to 51 but ruins WER).
- **Advanced voice activity (VAD on/off)** as a user switch: **not worth building**; off is better in clean and quiet but worse in babble and adds pink-noise output.
- Observation: current and 0.3 are identical in quiet (127 errors), and clean-versus-quiet for current differs by 7 errors only: the recognizer is largely insensitive to a 14 dB level drop with VAD on.

## Tests A and B

NOT RUN on macOS (audio filter does not build on macOS; see Feasibility). Run afterwards on the W10 PC: see [audio-controls-ab-w10-20261219.md](audio-controls-ab-w10-20261219.md). Pass bars as set in the task are unchanged: A worth building if a level is at least 2.0 points lower pooled over the four noisy conditions, lower in at least 3 of 4, clean no more than 0.5 higher; B worth building if on is at least 2.0 lower in quiet or very quiet and normal no more than 0.5 higher. They need the W10 PC.
