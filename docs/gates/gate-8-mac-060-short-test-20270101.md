# Gate 8: Mac 0.6.0 update and short installed-app test (2027-01-01)

Owner-requested short test, run before any long run. MacBook Air M5, installed app only, no sound played (output muted and left as found), recording the quiet room through the microphone. Test profile and library were throwaway folders under the OS temporary directory; the owner's library, profile and settings were not used.

## Update

Built `main` at 9acd2e57 (version 0.6.0) with `scripts/package-mac.sh --install` and replaced `/Applications/Scribe.app` (was 0.5.1). The owner's data lives outside the app and was not touched. The build first stopped because meson and ninja were missing; a throwaway Python venv with the meson version that made the existing build folder (1.12.1) fixed it. Build log: `~/scrb-long-run/build-0.6.0.log`. The 0.5.1 app was copied to `~/scrb-long-run/Scribe-0.5.1.app.bak` first.

## Short test (15 minutes, Stop, final pass)

Start 02:55 PT, about 15 minutes, the app's Stop, then the app's final transcript. Evidence: `~/scrb-long-run/short-060-20270101-025518` (`REPORT.txt`, `run.log`).

| Check | Result |
| --- | --- |
| Meeting finishes after Stop (PRs #802, #803) | PASS: status `ready`, not recovered; final transcript took 0.5 min |
| Length is right | PASS: 898.8 s saved against 900 s planned (timeline 898.820 s) |
| Microphone track | PASS: 180 chunks, no gaps, no dropped frames, drift 0.00 ms |
| Memory and CPU | PASS: whole app peak 825 MB while recording, helper CPU 2.95% |
| Final transcript uses the speech detection tool (#803) | PASS in the installed app: the final-pass settings file lists `whisper-vad-speech-segments`, and the bundled tool ran on the recorded mic audio (0 speech segments, as expected in a quiet room) |
| Final transcript saved in pieces (#799, #803) | NOT DIRECTLY SEEN. With no speech the track is one long pause, so the cut rule (`pieceCuts`) should cut it once near 10 minutes, but the saved pieces are deleted when the pass finishes and the test did not capture them while they existed. A test with speech and a watched cache folder is still needed |
| Harness verdict | FAIL, for the meeting track only: no meeting audio was recorded (0 chunks, 1 marked gap) because nothing played on the computer. The earlier short runs used played sound. This says nothing about capture of real meeting sound |

## Microphone settings in the installed app

Checked in the installed app on a throwaway profile (Settings > Audio; screenshot and log in `~/scrb-long-run/short-060-settings`).

| Row | Result |
| --- | --- |
| G8-IN-04 automatic gain control, setting | PASS: the switch is live, on by default, and after unticking and pressing Save it stayed off after closing and reopening the app |
| G8-IN-04 automatic gain control, effect | NOT RUN in the installed app, and a defect found. The final pass logged `gain-control filtered=false bypassReason=no-reference`: the filter helper is bundled, but `filterMicCopy` (`packages/transcription/src/noiseFilter.ts`) returned early when there was no meeting-track file, even though gain control alone does not use it, so in 0.6.0 a recording without meeting audio never gets gain control. Fixed in the code by this PR (#817), with unit tests; the fix has not been run with the real filter helper or in the installed app. Measuring the effect on speech needs sound, which this test did not play |
| G8-IN-14 labels and controls | Echo cancellation, Bypass system audio input processing and Audio device suggestions show as disabled switches with "Placeholder" tips, so they are not exposed as working. The gain and No audio detected warning switches are live and their descriptions match the code |
| G8-IN-05, 09, 13 | NOT RUN (placeholders; nothing to test) |
| G8-IN-08 No audio detected warning | NOT RUN for its warning; the muted-room recording did not raise one because the microphone sent faint room sound (peak 1745 of 32768) |

Microphone list seen by the app: MacBook Air Microphone (default), Microsoft Teams Audio, Steam Streaming Microphone and Speakers.
