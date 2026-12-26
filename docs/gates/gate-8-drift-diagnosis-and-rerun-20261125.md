# Gate 8 drift (V-e): diagnosis, verifier fix and 72-minute rerun, 2026-11-25

Owner approvals (chat, 2026-11-25): the overnight drift rerun ("Approved") and all test lengths ("All tests lengths are allowed"). Independent review pending.

## 1. Verdict

The 65.81 ms "drift" of the Nov 15 Mac run (limit 50 ms) was a **verifier artifact, not a capture clock error**. The verifier compared chunk start times of the two tracks as if chunks always have equal length. While the microphone ran at 24 kHz (AirPods handover, 05:26 to 05:29 PST) its chunks are 5.000 s long, and the meeting chunks are 5.0027 s long. Their boundaries slid apart by 2.63 ms per chunk for 25 chunks, which the verifier summed as drift. The original saved `REPORT.txt` is untouched and remains FAIL as a historical record.

## 2. Evidence (Nov 15 run, `~/scrb-long-run/gate8-mac-20261115/logs/*.chunks.log`, read only)

- Reported: worst 65.81 ms in a 4 h window, equal to the whole-run total, so the drift sat in one short stretch, not a steady slope.
- Chunk logs: from mic chunk 3197 to 3222 (25 chunks, 4.441 h to 4.476 h) the mic ran at 24 kHz with `frames` 120000, i.e. 5.000 s. The meeting track kept 240128 frames at 48 kHz, i.e. 5.002667 s. Every paired step in that stretch changed the start difference by exactly 2.63 ms; 25 x 2.632 = 65.8 ms. Outside it no step exceeded 1 ms except the re-anchors at device events (excluded by the verifier).
- Rollover is by frame count (`Double(writer.frames) >= chunkSeconds * rate`, `native/macos-capture/src/main.swift`), taken in slot-sized pieces, so chunk length depends on rate and slot size (48 kHz: 469 x 512 = 240128; 24 kHz: 120000). Chunk starts are host-clock stamps; chunk ends are start + frames/rate.
- Independent check, per track: the gap between each rollover chunk's end and the next chunk's start (the track's own sample-clock vs host-clock error) was -12.13 ms (mic) and -12.13 ms (meeting) at chunk 500, -26.13 both at 1000, -54.44 both at 2000, -80.29 both at 3000. The two tracks track each other to about 1 ms over 4 h, so there is no differential clock drift. After the event both continue at the same slope (about -0.035 ms per chunk).
- Re-computing the worst 4 h drift with a length-independent method (running sum of mic steps minus running sum of meeting steps) on the same logs gives **0.92 ms worst, 0.88 ms whole run** (`node --experimental-transform-types scripts/long-run/overnight.mjs --report ~/scrb-long-run/gate8-mac-20261115`, new code; it writes nothing into that folder).

What this does not show: no shared sound was recorded in the Nov 15 run, so true content alignment across the device switch was never measured acoustically. The logs show both tracks placed by the same host clock.

## 3. Fix (small, no contract change)

`scripts/long-run/overnight.mjs`: drift is now the running sum of each track's own end-to-start steps (microphone minus meeting), not the difference of chunk start times. Test `scripts/long-run-report.test.mjs` "does not call chunk-length differences drift": fails before (worst 264 ms), passes after. The existing test that 25 real 2.63 ms steps still fail the 50 ms limit stays and passes. The limits are unchanged. The capture code is unchanged: no capture defect was found.

## 4. Rerun (silent, isolated)

Method: `scripts/long-run/overnight-mac.sh --hours 1.2 --out ~/scrb-long-run/ve-drift-20261125` on the owner Mac (outside the repo, own folder, no app profile or library used). The real capture helper (built from this branch) recorded the default microphone (the room) and a generated 880 Hz tone on the meeting track for **4320 s (72 min)**, 2026-11-25 08:55 to 10:07 UTC, with the speakers muted (the process tap records before the volume; mute confirmed true during the run and restored after). No audio was played aloud. The verdicts below are the verifier's own report; drift is measured from track timelines, **not a shared sound**.

| Check                                                   | Result                                                                                         |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Helper clean stop, timeline 4320.465 s vs 4320.0 s wall | PASS                                                                                           |
| Chunk continuity (864 mic, 864 meeting), no stalls      | PASS                                                                                           |
| Drift between tracks in any 4 h (limit 50 ms)           | **PASS: worst 10.68 ms**, 863 rollover steps                                                   |
| Memory / CPU (helper)                                   | PASS (peak 41.9 MB; 2.07% of a core)                                                           |
| Meeting no lost audio                                   | FAIL: one unmarked 10.64 ms gap at minute 19.1 (limit 10 ms)                                   |
| Microphone no lost audio                                | FAIL: worst-hour net sample-clock overlap 18.6 ms (limit 10 ms, "provisional, not calibrated") |
| **Overall RESULT**                                      | **FAIL** (not Gate 8 evidence; 72 min, not 8 h)                                                |

Reading the drift number: the per-chunk step logs show mic -22.49 ms and meeting -11.82 ms in total. The only large step is the single 10.64 ms meeting gap at minute 19.1; without it both tracks accumulate the same -22.5 ms (differential about 0.03 ms in 72 min, 0.02 ms per hour). The 10.68 ms is that one lost-audio gap counted as drift (the verifier treats steps up to 12 ms as drift); it needs its own verdict, and the lost-audio FAIL stands. The cause of the gap is unknown and was not investigated. The -22.5 ms per track is the audio device's sample clock running about 5 ppm faster than the host clock; it is the same on both tracks, so it is not drift between them. It does trip the "worst hour net 10 ms" lost-audio rule on both tracks (the Nov 15 run showed 25.3 ms on both as well). These two lost-audio rules are existing, uncalibrated limits; they are a separate finding, left unchanged here.

Growth: the differential rate is about 0.02 ms per hour, so 8 hours would add under 1 ms; 72 minutes is long enough to show that no linear growth is present, not to cover the 8 h endurance claim.

## 5. What is NOT VERIFIED

- **Device-switch drift** (the Nov 15 context): no device switch was triggered (needs the owner's AirPods or an audible route change). NOT VERIFIED. The diagnosis in section 2 explains the 65.81 ms from logs only; the 24 kHz stretch was not reproduced live.
- **Shared-sound alignment** (`scripts/b0-track-sync.mjs`): needs the same beep in both tracks, which needs speakers or the owner. The tool was not run. NOT VERIFIED. Both tracks here are placed by the same host clock, so the timeline result is evidence, not proof of acoustic alignment.
- **8 h endurance, installed build, Windows**: not run. Gate 8 and V03 stay NOT VERIFIED.
- **Gate 8 / V03 status:** the 65.81 ms is explained as a measurement artifact. This run's 10.68 ms is a lost-audio gap counted as drift, with its own FAIL verdict. Gate 8 is not accepted until the lost-audio results are resolved and an 8 h installed run passes.

## 6. Repeat after the capture fixes, 2026-12-22

Owner approval (chat, 2026-12-22): 72 minutes, with no speaker noise. The sections above are unchanged and describe the Nov 25 run.

Method: `scripts/long-run/overnight.mjs --seconds 4320` on the owner's MacBook Air, helper built from main `d0455b7`, which includes [#571](https://github.com/raisinbran/scrb/pull/571) (split and mark device skips) and [#582](https://github.com/raisinbran/scrb/pull/582) (timeline follows the device clock). The test tone played at zero volume (`SCRB_TEST_TONE_VOLUME=0`) and the speakers were not muted or changed. Run from 00:14 to 01:26 PT. A 300 s smoke with the same settings passed first. Evidence is kept outside git in `~/scrb-long-run/g8-72min-20261222-001420`.

| Check                                                                                                 | Result                                                       |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Clean stop (exit 0), timeline 4320.226 s vs 4320 s                                                    | PASS                                                         |
| Chunk continuity (864 per track, none partial, damaged or recovered), no stalled minute               | PASS                                                         |
| Lost audio, each track: 0.000 s of gaps, 0 marked, 0 unmarked, 0 overlaps of 2 ms or more, net 0.0 ms | PASS                                                         |
| Drift between tracks (limit 50 ms)                                                                    | PASS: 0.00 ms over 863 rollover steps                        |
| Helper memory and CPU                                                                                 | PASS: peak 32.5 MB, growth 1.0 MB, average 5.12% of one core |
| **Overall RESULT**                                                                                    | **PASS** (72 min, not 8 h)                                   |

Clock report: 0 marked device skips, 0 skips inside chunks, 0 host-only steps of 2 ms or more, 0 dropped frames. Each track delivered 28.194 ms more audio than the host clock predicted (about 6.5 ppm), largest step 0.034 ms. No sleep, wake or device change was seen.

Limits:

- The meeting track was digital silence for the whole run. This shows the recorder kept running without gaps, not that meeting sound was captured correctly.
- Recorder only: no transcription, installed app or app memory budget. No device switch, no shared-sound alignment, no Windows run.
- The Nov 25 single 10.64 ms gap did not recur, so its cause is still unknown. One missed 512-frame buffer at 48 kHz (10.67 ms) would still fail the 10 ms per-gap limit.

## 7. Eight-hour Mac run, 2026-12-22: FAIL

Same method and silent tone as section 6, `--seconds 28800`, helper built from main `ae866aa`, 15:58 to 23:58 PT on the owner's MacBook Air (16 GB). A 300 s smoke passed first. Evidence: `~/scrb-long-run/g8-8h-20261222-155822`, outside git.

| Check                                                                 | Result                                                              |
| --------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Clean stop, timeline 28800.315 s                                      | PASS                                                                |
| Chunk continuity (5244 per track, none partial, damaged or recovered) | PASS                                                                |
| Drift between tracks                                                  | PASS: 0.00 ms                                                       |
| Helper memory and CPU                                                 | PASS: peak 43.3 MB, growth 2.1 MB, average 5.14% of one core        |
| Lost audio, each track                                                | FAIL: microphone 2583.851 s, meeting 2583.415 s of gaps, all marked |
| Stalled minutes                                                       | FAIL: 41 samples                                                    |
| **Overall RESULT**                                                    | **FAIL**                                                            |

Two separate causes:

1. **Sleep.** The Mac went to battery at 21:59:38 and its lid closed at 21:59:40; it woke at 22:42:39. The gap is 2583.765 s (microphone) and 2582.957 s (meeting). One more 266.7 ms meeting skip followed at 22:42:44, while macOS was reconfiguring audio after waking.
2. **A local AI model loading while memory was short.** At 19:27:00 the microphone lost 34.4, 29.9 and 21.7 ms and the meeting track 21.3 and 170.7 ms, all marked `deviceSkip`. Ollama had begun loading a 4B model at 19:26:59 with 2.2 GB free and no swap free. The helper's log shows five "skipping cycle due to overload" messages in the same second. These skips alone fail the 10 ms per-gap limit.

## 8. Can the recorder be protected? Paired test, 2026-12-23: no fix found

One overload report at 19:27 named page faults on the audio thread, and the helper's capture buffers were not locked in memory. A trial build locked them with `mlock`. The unchanged helper (main `67bddeb`) and the trial build (`d928e14c`) recorded side by side for 10 minutes while the same model was loaded five times.

| Result                    | Unchanged        | Buffers locked   |
| ------------------------- | ---------------- | ---------------- |
| Microphone gaps (longest) | 0.564 s (292 ms) | 0.564 s (292 ms) |
| Meeting gaps (longest)    | 0.653 s (555 ms) | 0.653 s (555 ms) |
| "Skipping cycle" messages | 9                | 10               |

- The skips matched between the two helpers to within 0.1 ms. Two of the five loads caused them, with 120 to 164 MB of memory free at the loads.
- **Locking the buffers did not help, so it is not included.** Identical losses in two separate processes suggest the stall is in something they share, such as the system audio service or the whole Mac. This is an inference. The two helpers ran together, so the unchanged one disturbing the other is not fully ruled out.
- What a user would see: a model load by another app on a memory-short 16 GB Mac can cost up to about half a second of audio in one skip. The recorder marks each skip as missing audio.

Checker fix found on the way: the chunk log and the sealed manifest can differ by 1 ns for the same gap, so `overnight.mjs` counted some gaps twice and said the lists disagreed. It now aligns them first. Re-reported on a copy, the 8-hour run has 4 marked and 4 matched gaps per track and still fails.

A repeat needs mains power, an open lid and no local AI model running. Passing it would show the recorder can run for 8 hours, not that it is immune to memory shortage.

## 9. Repeat 8-hour Mac run, 2026-12-23: PASS

Owner approved the repeat in chat. Same method as section 7, helper built from main `67bddeb`, 03:43 to 11:43 PT on the same MacBook Air. This time the Mac stayed on mains power with the lid open, and Ollama was closed for the whole run. A 300 s smoke passed first. Evidence: `~/scrb-long-run/g8-8h-20261223-034301`, outside git.

| Check                                                                                                 | Result                                                         |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Clean stop (exit 0), timeline 28800.442 s vs 28800 s                                                  | PASS                                                           |
| Chunk continuity (5758 per track, none partial, damaged or recovered), no stalled minute              | PASS                                                           |
| Lost audio, each track: 0.000 s of gaps, 0 marked, 0 unmarked, 0 overlaps of 2 ms or more, net 0.0 ms | PASS                                                           |
| Marked gaps, whole run (limit 100 ms)                                                                 | PASS: 0.0 ms                                                   |
| Drift between tracks (limit 50 ms)                                                                    | PASS: 0.00 ms over 5757 rollover steps                         |
| Helper memory and CPU                                                                                 | PASS: peak 93.7 MB, growth -18.8 MB, average 6.43% of one core |
| **Overall RESULT**                                                                                    | **PASS**                                                       |

Clock report: 0 marked device skips, 0 skips inside chunks, 0 host-only steps of 2 ms or more, 0 dropped frames. Each track delivered 214.5 ms more audio than the host clock predicted (about 7.4 ppm), largest step 0.040 ms.

A once-a-minute log (479 samples, 03:43:21 to 11:42:17 PT, largest gap 61 s) shows mains power, an open lid and no Ollama process in every sample. Memory free was 31 to 51%, swap used 4.4 to 6.5 GB, and the 1-minute load average 1.0 to 9.4, above 4 in 12 samples, without loss.

**Evidence that can be checked here:** the checker's full report is committed unedited as [mac-8h-recorder-20261223-REPORT.txt](gate-8/mac-8h-recorder-20261223-REPORT.txt). It holds only numbers. SHA-256 of the report and of the logs that stay on the owner's Mac (the audio is deleted, section 13):

| File                         | SHA-256                                                            |
| ---------------------------- | ------------------------------------------------------------------ |
| `REPORT.txt`                 | `d3d60123455074c4083b17c451187886ea9026af2bca2753ff9d410d95e5212e` |
| `logs/sealed.json`           | `df091679bd1c337529ce2e991632087c40e5bc500a4a932d861acc58688f57a0` |
| `logs/microphone.chunks.log` | `fb1b5e1b2f600cc29f8aaa5a9a8d0abb5a83ae630128d2601ec38e45cf5a4e7f` |
| `logs/meeting.chunks.log`    | `f2196aabd35cd573983517fb6100a92679ec0eda4a04273ef7a9a167673b9a63` |

The built helper and its hash were not kept, and the run's logs do not record them. That it was built from `67bddeb` rests on the run notes, not on a file.

Limits:

- The meeting track was digital silence, so this does not show that meeting sound was captured correctly.
- Recorder only: no transcription, installed app or whole-app memory budget. No Windows run.
- Conditions were controlled. Section 8 still applies: a model load by another app on a memory-short Mac can cost audio.

## 10. 8-hour Windows run, 2026-12-23: PASS

Same recorder-only method as sections 7 and 9, on Regiurn (the owner's Windows PC). Helper built from main `19185ca9`, 12:13 to 20:13 PT. The PC was in the owner's light to moderate use. `overnight.mjs` was called directly, with nothing shown on screen. A 300 s smoke passed first. Evidence: `C:\Users\brand\scrb-long-run\gate8-win-20261223`, outside git.

The meeting track recorded a hidden, very quiet looped sound (about -80 dBFS), because the Windows helper marks silent-flagged audio as padded and true silence would have failed the check.

| Check                                                                                                     | Result                                                                                    |
| --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Clean stop (exit 0), timeline 28800.163 s vs 28800 s                                                      | PASS                                                                                      |
| Chunk continuity (microphone 5762, meeting 5761, none partial, damaged or recovered), no stalled minute   | PASS                                                                                      |
| Lost audio, each track: 0.000 s of gaps, 0 marked, 0 unmarked, 0 overlaps of 2 ms or more, 0 padded spans | PASS                                                                                      |
| Steps under 2 ms between chunks (limit 100 ms net, 10 ms in any hour)                                     | PASS: microphone net -10.1 ms, worst hour 1.4 ms; meeting 0.0 ms                          |
| Marked gaps, whole run (limit 100 ms)                                                                     | PASS: 0.0 ms                                                                              |
| Drift between tracks (limit 50 ms in any 4 h)                                                             | PASS: worst 5.13 ms, -10.14 ms over the whole run                                         |
| Helper memory and CPU (CPU limit 10% of one core)                                                         | PASS: peak 17.6 MB, growth 0.4 MB, average 8.97% of one core, which is close to the limit |
| **Overall RESULT**                                                                                        | **PASS**                                                                                  |

The helper raised 3 discontinuity flags, all on the microphone (15:28:29, 16:36:29 and 17:12:47 PT), of 0.006 ms or less. None became a marked gap. 0 frames were dropped.

A once-a-minute log (468 samples) shows whole-PC CPU of 7.6% on average and 57% at most, and free memory of 1.8 to 11.1 GB. The Windows System log showed no sleep, resume, restart or shutdown among the providers checked. Another app's local AI model server was running at the start and after the end. The owner reported Scribe's final transcript processing loading the PC during the run. It was not observed running, so this run does not measure its effect on recording.

**Evidence that can be checked here:** the checker's full report is committed unedited as [win-8h-recorder-20261223-REPORT.txt](gate-8/win-8h-recorder-20261223-REPORT.txt). It holds only numbers. SHA-256 of the report, of the logs that stay on the PC (the audio is deleted, section 13) and of the helper that ran:

| File                    | SHA-256                                                            |
| ----------------------- | ------------------------------------------------------------------ |
| `REPORT.txt`            | `8cd7c85fca616247c6c530c7f9938923bc54edfb880d03d418eb15b098ae165f` |
| `sealed.json`           | `20fb60b74e260b397aa3b2c8bcdedd706d6a96d181c061181f8e916d4e6220f7` |
| `microphone.chunks.log` | `5acf3095d77ea99761a72a153f441abc78e2adc0c48ec231d31d01aeaf260ba9` |
| `meeting.chunks.log`    | `5bbed76e4ba1c560a3b9267192e5353301c69fe79f4cd3f6b028edf1095e44bb` |
| `scrb-capture.exe`      | `68713767558c8fac69c9054f0aaa4e0c4b06e88b5121008ca8dfb580904b0740` |

Limits:

- Recorder only: no transcription, installed app or whole-app memory budget.
- The recorded sound was not listened to or compared with its source, so this does not show that meeting sound was captured correctly.
- Drift compares the two track timelines, not a sound shared by both. The Windows helper reports no device-clock evidence, so the clock report has nothing to check here.
- One PC, one build, mostly light load.

## 11. 8-hour runs in the Scribe 0.5.0 app, 2026-12-24: recording PASS on both PCs, one live-transcription finding

Owner approval (chat, 2026-12-24): 8 hours in the installed app, with version 0.5.0. The app itself recorded, transcribed live and finished the transcript, driven by `scripts/long-run/app-run.mjs` on a throwaway profile and library. The source was the whole computer, playing public AMI meeting speech with the speakers muted. The quieter default (PR #787) was left out of both builds because its own test had not passed at that time; main has since gained it, so neither run covers it.

|                                                      | Mac (MacBook Air)                  | Windows (Regiurn)                                  |
| ---------------------------------------------------- | ---------------------------------- | -------------------------------------------------- |
| Copy of the app                                      | **Installed** in `/Applications`   | Packaged build, **not installed**                  |
| Source commit                                        | `8cb2c073` (local, see below)      | `dea9a801`                                         |
| Recording, PT                                        | 00:11 to 08:11                     | 00:34 to 08:34                                     |
| Chunk continuity, no stalled minute                  | PASS (5757 per track)              | PASS (microphone 5762, meeting 5767)               |
| Microphone lost audio                                | PASS: 0                            | PASS: 0, with the checker's jitter warning         |
| Meeting lost audio (limits 10 ms each, 100 ms a run) | PASS: 0                            | PASS: 5 marked gaps, 26.5 ms total, longest 6.0 ms |
| Drift in any 4 h (limit 50 ms)                       | PASS: 0.00 ms                      | PASS: 1.00 ms                                      |
| Recorder CPU, average (limit 10% of one core)        | PASS: 3.95%                        | PASS: 4.84%                                        |
| Whole-app memory while recording (limit 6144 MB)     | PASS: 1104 MB                      | PASS: 1639 MB                                      |
| Final transcript                                     | Ready after 63.1 min, peak 3587 MB | Ready after 264.4 min, peak **6909 MB**            |
| **RESULT**                                           | **PASS**                           | **PASS**                                           |

The Mac commit exists only on that Mac. It is `3cc4104e` with the merge of PR #787 reverted: main `e7f5dc93` plus the version number and the runner. The Windows installer built from `dea9a801` has SHA-256 `b81160f88c6cea9714db102271906a0ed530667fa89d26601bb57880c0927440`; an automatic permission check blocked its installation, so 0.4.0 stayed installed there.

**Finding: live transcription on the Mac missed about 12% of the audio.** The live worker received about 25,280 s of each track and missed about 3,430 s, counted from the app's own logs. The misses fall in two stretches: 00:20 to 00:46 and 06:45 to 08:08 PT. About 70% arrived in the first half hour, and 36 to 66% in each of the last three. The saved recording and the final transcript are complete. Section 12 has the likely cause and a fix. The checker's PASS does not cover live transcription. The same count was not taken on Windows, where live updates kept arriving, 2.8 s behind on average and 7.2 s at most.

**Finding: the final transcript used more than 6 GB on Windows.** The peak was 6909 MB over all Scribe processes, and free memory fell to 1.2 GB on a 32 GB PC with other programs open. The 6 GB budget is written for recording, so this is not a failed check.

The five Windows gaps are at 5759, 5759, 12020, 12020 and 15594 s into the recording, 5.0 to 6.0 ms each, cause "unknown" in the helper's log. The microphone warning means that its small timing steps (+195.0 and -205.1 ms in total) cancel out, so the timestamps alone do not prove continuity; the frame counts of all 5762 chunks were as expected.

**Evidence that can be checked here:** both checker reports are committed unedited: [Mac](gate-8/mac-8h-app-20261224-REPORT.txt) and [Windows](gate-8/win-8h-app-20261224-REPORT.txt). The reports and logs stay on the owner's PCs (the audio and transcripts are deleted, section 13), in `~/scrb-long-run/g8-app-8h-20261224-001137` and `C:\Users\brand\scrb-long-run\gate8-app-win-20261224\run8h`. SHA-256:

| File                         | Mac                                                                | Windows                                                            |
| ---------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `REPORT.txt`                 | `cad74e991ff9cf26ad56d546837653cd6c335d6486156d5ac4b09715d875fe1a` | `9b227c64068289a4232638d93bc4e02e737725212b249d9cbd0bd9e5e5d0f05f` |
| `logs/sealed.json`           | `38b84ab2db285742478aa7337fed026a49cb027c982f1fe20407e11050b7d26d` | `fe3f62ac8616f72addd7578cf03b6de565350dec36b7d15321f7254fad639a8c` |
| `logs/microphone.chunks.log` | `bd55fcb65dd8e2303288e644e8dabed5cd5d9f3b38f3e9e6a487fbda99b9911d` | `71289e0d3897616d300c49b4fe3d3c349f34652863f15cc81ac36d69b0c77c24` |
| `logs/meeting.chunks.log`    | `1211d6951e75981df4e2e6d2157546b97f7faf2e8be765fb3942346190e209d5` | `9be5ec41d1f8ae55c7bd46916ac452e3940794ef2d980c7b1ddd23e565b12436` |

Limits:

- Windows ran the packaged build, not an installed copy, so an installed 8-hour run is still missing there.
- The recorded sound was not compared with its source.
- On the Mac the played speech was too quiet for much of the run (90th percentile level about -50 dBFS in the first and last hours), so live transcription was tested weakly there. Its delay was not measured.
- On the Mac the app was started directly by the test program, not from the Finder, so Scribe's own macOS permission prompts were not tested.
- Neither run used pause and resume, a device change or a forced crash.

## 12. Why live transcription missed audio on the Mac, 2026-12-24

**Likely cause:** a short wait in the macOS live exporter (`native/macos-capture/src/LiveFeed.swift`). It took one 10.7 ms piece of audio per track, then nearly always asked to wait 2 ms. macOS can stretch that wait. When it lasts longer than 10.7 ms, audio arrives faster than it is taken, the queue of 64 pieces fills, and live audio is dropped. The saved recording uses a separate queue and thread, so it was not affected.

**Fix:** the exporter now empties the queue before it waits.

Test on the same Mac: the exporter alone, fed two 48 kHz tracks in real time for 60 s per case, with no app and no sound.

| How macOS ran the test                    | Typical length of the "2 ms" wait | Old code: delivered of 60 s | Fixed code: delivered of 60 s |
| ----------------------------------------- | --------------------------------- | --------------------------- | ----------------------------- |
| Normally                                  | 15 to 16 ms                       | 20.3 s                      | 60 s, nothing lost            |
| `taskpolicy -t 5 -l 5`                    | 15 ms                             | 33.7 s                      | 60 s, nothing lost            |
| `taskpolicy -c utility`                   | 14 to 15 ms                       | 34.3 s                      | 60 s, nothing lost            |
| Background, three `taskpolicy` variations | 107 to 112 ms                     | 0.7 s                       | 60 s, nothing lost            |

In the background cases macOS also delayed the test's own feeding thread, so those are less exact. The new unit test `testStretchedWait` makes every wait 50 ms long: the old wait drops 396 pieces and the fix drops none.

The 8-hour run's logs fit this cause: no delay in the app that reads the live audio, and about 50 ms lost per drop. A closer look puts the first losses at 00:25, not 00:20.

Not shown:

- The 8-hour run did not record how long the waits were, so the cause of its losses is inferred. Why the waits were short enough for hours and then too long is unknown.
- The fix has not been run for 8 hours.

**30 minutes in the whole app, same Mac, 14:52 to 15:22 PT (owner approved in chat):** a packaged build of main `265dfad7`, not installed, recorded public AMI speech with the speakers muted. This run does not prove the fix, because the old exporter, run beside it on synthetic audio, lost nothing either.

| Measure                               | Result                                        |
| ------------------------------------- | --------------------------------------------- |
| Live audio, fixed app                 | 1798.9 s delivered per track, nothing lost    |
| Live text delay, one reading a minute | Median 1.2 s, at most 4.2 s                   |
| Recording check                       | PASS: no gaps, 0.00 ms drift                  |
| Peak memory                           | 891 MB                                        |
| Final transcript                      | Ready after 5.0 min                           |
| Old exporter beside it: audio lost    | None                                          |
| Old exporter beside it: "2 ms" wait   | Median 7.8 to 7.9 ms, 95th percentile 10.0 ms |

The waits stayed just under the 10.7 ms at which loss starts. The report and logs stay on the Mac (the audio and transcript are deleted, section 13) in `~/scrb-long-run/g8-live-fix-30min-20261224-144822`; `REPORT.txt` has SHA-256 `b7d4b078f45138bc6c1b9123c959962a7243d119f86544234e5a2b30c6460b19`.

## 13. Test recordings deleted at the owner's request, 2026-12-24

The microphone tracks of these runs recorded the room, so the owner asked for the recordings to be deleted, in chat. This is an owner-approved exception to the [evidence retention rule](evidence-retention-policy.md), which keeps recordings until the gate passes. Gate 8 is still open. The rule still applies to every other run.

- **Deleted for good:** the audio, transcripts, library copies and throwaway profiles of the runs in this document (sections 2, 4 and 6 to 12), the 8-hour runs of 2026-11-29 and the short trials, on the Mac and on Regiurn.
- **Kept, outside git:** reports, run logs, chunk manifests and logs, and other numeric logs. After the deletion, the report and logs with SHA-256 values in sections 9 and 11 were checked again and still match. Those in section 10 were not checked again.
- **What this means:** the numbers can still be checked from the logs, but nobody can listen to these runs or measure their audio again.

## 14. 8-hour Mac run in the installed Scribe 0.5.1 app, 2026-12-25: FAIL at Stop, a product fault

Owner approval (chat, 2026-12-25): build 0.5.1 from main, install it and run 8 hours, with the speakers muted. Source commit `672ab508` (main `f07175d4` plus the version number). The installed app recorded and transcribed live on a throwaway profile and library, driven by `scripts/long-run/app-run.mjs --direct`, 01:40 to 09:40 PT, Balanced setting. The source was public AMI meeting speech, scaled to a 90th percentile level of -22 dBFS, playing on the muted Mac (MacBook Air).

**What failed:** Stop left the meeting with status `recovered`, length 0, no `chunks.json` and a leftover `writer.lock`. The Mac helper answered Stop and released its writer lock only when it exited. The app sealed the audio in between, saw the lock held and treated the recorder as still running. The app does not retry such a meeting at the next launch, and the leftover lock blocks deleting it. The audio on disk was complete. PR #802 releases the lock before the reply; it is not in the build that was tested. Why the helper exited too late this time and not in earlier runs was not measured. The Windows helper already releases its lock before it replies.

**How the meeting was recovered:** its `status` in `meeting.json` in the test library was set back to `recording` by hand and the app was reopened, which sealed the audio and ran the final transcript. A copy of the test library as Stop left it was kept first. The second report below was made from the sealed audio, so it covers the recording and not Stop.

| Measure                                     | Result                                                 |
| ------------------------------------------- | ------------------------------------------------------ |
| Stop finished the meeting                   | **FAIL**                                               |
| Recording after recovery                    | PASS: 28,799.4 s, 5757 chunks per track, no lost audio |
| Drift in any 4 h (limit 50 ms)              | PASS: 0.00 ms                                          |
| Recorder CPU, average (limit 10% of a core) | PASS: 3.25%                                            |
| Whole-app memory while recording            | PASS: 1071 MB (limit 6144 MB)                          |
| Whole-app CPU while recording               | 20.6% of a core on average, 24.1% at most              |
| Live audio lost, overflowed or rejected     | 0 frames on both tracks                                |
| Live text delay, one reading a minute       | Median 1.25 s, 95th percentile 3.9 s, at most 4.9 s    |
| Final transcript (on the recovered meeting) | Ready after 72.1 min, peak 2722 MB                     |

The live exporter fix of section 12 held for 8 hours: live audio was not lost.

**Final transcript coverage.** The meeting track has 59,342 words, between 5,483 and 9,240 in each hour. It has 24 stretches of 30 s or more with no words, the longest 257 s at 5.7 h. The recorded audio of eight of the louder stretches was transcribed again on its own with the final model: it gave 1 to 31 words for each stretch of 46 to 257 s. So no large block of clear speech is known to be missing, but the transcript was not compared with a reference, and the other 16 stretches were not transcribed again. **Saving the final transcript in pieces (PR #799) was not tested.** The installed app's `final-pass.json` leaves out `tools.whisperVad`, so speech detection fails and each track is transcribed in one go. This was found in the Windows run and checked in this run's profile. PR #803 fixes it and needs a new build to be tested.

**Evidence:** both checker reports are committed unedited: [as Stop left it](gate-8/mac-8h-app-20261225-as-stopped-REPORT.txt) and [after recovery](gate-8/mac-8h-app-20261225-after-recovery-REPORT.txt). Audio, logs and the test library copy stay on the Mac in `~/scrb-long-run/g8-app-8h-051-20261225-013956` and `-recheck`. SHA-256:

| File                          | SHA-256                                                            |
| ----------------------------- | ------------------------------------------------------------------ |
| `REPORT.txt`, as Stop left it | `ff4a42237321247e6888825161fbc0a4bad3b22ad21737e38c73c129fb76fdfd` |
| `REPORT.txt`, after recovery  | `d62d99b72614c5b94515d46b74328b47e98f138ff7dc6e6362452833d5bdfdb3` |
| `logs/sealed.json`            | `8449ccfc819fcc2dd826a7383473cc16e5c89547dd06c049a9598e55425e065d` |
| `logs/microphone.chunks.log`  | `864f5ad241089bfbb68aa113a54849390d1c342c4abfbe2c9a21561445eed43e` |
| `logs/meeting.chunks.log`     | `7df020e890d4f706d36808799e39710c6e5050565622ebad8ad664cbf25fd6e3` |

Limits:

- The app was started by the test program, not from the Finder, so Scribe's own macOS permission prompts were not tested.
- The run used no pause and resume, device change or forced crash.
- The speakers were muted, so the microphone track heard only the room.
- The PR #802 fix has not been run in the installed app.

## 15. 8-hour Windows run in the installed Scribe 0.5.1 app, 2026-12-25: recording PASS, final transcript finished but not saved in pieces

Owner approval (chat, 2026-12-25): build 0.5.1, install it and run 8 hours with the speakers muted. BCH-W10, source commit `672ab508` (main `f07175d4` plus the version number), Balanced setting. **The build predates PR #803.** The installed app recorded and transcribed live on a throwaway profile and library, driven by `scripts/long-run/app-run.mjs`, 02:45 to 10:45 PT. The source was public AMI meeting speech; system volume was 100% with the output muted, and was put back to 18% afterwards. The microphone recorded the room. The installer's SHA-256 is `748361034eef76157311feb3091e952c886863b2b9e35b55c0ebf79b32c438fb`, the installed `Scribe.exe` is `17865018aa89f2b3fa5de891ec541732d1a6dca52ad847e582cb978203118650`.

**The checker's report ends `RESULT: FAIL`. That line is wrong about the app.** It says the final transcript was still running after 1526.5 minutes. The app had saved the meeting as `ready` at 00:34 PT on 2026-12-26, and answered `ready` when asked again. The test program had stopped getting answers from the app and kept its last status; it does not record such errors. A connection broken by the first sleep is the likely cause, not proven.

| Measure                                          | Result                                             |
| ------------------------------------------------ | -------------------------------------------------- |
| Chunk continuity, no stalled minute              | PASS: 5761 chunks per track                        |
| Lost audio, each track                           | PASS: 0.000 s of gaps, 0 marked                    |
| Drift in any 4 h (limit 50 ms)                   | PASS: 0.20 ms                                      |
| Recorder CPU (limit 10% of one core)             | PASS: 6.57% average, 10.05% highest sample         |
| Whole-app memory while recording (limit 6144 MB) | PASS: 1385 MB average, 1712 MB peak                |
| Whole-app CPU while recording                    | 232% of one core average, 325% peak                |
| Live text delay, one reading a minute            | Median 3.2 s, 95th percentile 5.7 s, at most 6.7 s |
| Final transcript                                 | Ready (see below)                                  |
| Saving the final transcript in pieces (PR #799)  | **FAIL**: no piece was saved                       |

The live counters, from the app's own log: 3,476 microphone and 4,404 meeting frames lost of about 285,000 sent on each track, 0 rejected, 0 overflowed, and 201 s and 246 s of bridged gaps. The saved recording has no gaps.

**Final transcript time.** 13 h 48 min from Stop to ready, of which the PC slept 3 h 44 min: **10 h 04 min awake**, on two cores.

| Stage                                | Time awake | Memory, average / peak | CPU, average / peak (% of a core) |
| ------------------------------------ | ---------- | ---------------------- | --------------------------------- |
| Preparing audio and the silent track | 8 min      | 1772 / 3392 MB         | 121 / 330                         |
| Meeting track, speech to text        | 6 h 34 min | 3814 / **7005 MB**     | 200 / 335                         |
| Speaker labelling                    | 3 h 21 min | 1754 / 5707 MB         | 180 / 196                         |
| All of it                            | 10 h 04    | 3099 / 7005 MB         | 192 / 335                         |

The memory figures are working-set totals over all Scribe processes. Windows trimmed the working set for part of the speech-to-text stage, which pulls that average down; the transcription process still held 6.9 GB of private memory. The 6 GB budget is written for recording, so this is reported, not a failed check.

**Why nothing was saved in pieces.** The installed app's final-transcript settings left out the speech detection tool, so detection failed at once and each track was transcribed whole. The same tool, run by hand on a copy of the meeting track, took 117 s and found 6,399 speech segments. PR #803 adds the missing entry; it has not been run for 8 hours.

**Sleep.** A program asked Windows to sleep at 17:54 PT, after the PC had been unlocked; it woke at 21:39. Speaker labelling resumed where it was and nothing was redone. No shutdown or restart occurred, so resuming from saved work was not tested. The PC also slept on idle from 03:46 to 12:11, after the transcript was ready.

**Coverage.** 2,259 segments, 29 speakers as the app counts them. The meeting track has 60,295 words, between 6,709 and 8,203 in each hour, with 29 stretches of 30 s or more without words, the longest 78 s. The microphone track has 2 words.

**Before the run.** A 15-minute smoke test at 18% volume failed: the speech was recorded about 29 dB too quiet and recorder CPU was 10.82% (limit 10%). A 150 s trial at 100% muted passed, with 5.12%. A local AI model server and several apps were closed with the owner's permission; some apps were open again during the final transcript.

**Evidence:** the checker's report is committed unedited: [win-8h-app-051-20261225-REPORT.txt](gate-8/win-8h-app-051-20261225-REPORT.txt). Audio, transcript, logs and the test library stay on the PC in `C:\Users\brand\scrb-long-run\gate8-app-win-20261225`. SHA-256:

| File                         | SHA-256                                                            |
| ---------------------------- | ------------------------------------------------------------------ |
| `REPORT.txt`                 | `0449bc19b493a30deb043f763669d976a03a0cab17e2da7eb5bf7488afe7181e` |
| `logs/sealed.json`           | `a09afd8cbe6ef00a2e244a53c3792aed416d278045eeae6e525b5b706363fd86` |
| `logs/microphone.chunks.log` | `1f1222dc7a2a6f7b46237bd47ae13c80d2bbdc130d7e3ff67374d4775802dec9` |
| `logs/meeting.chunks.log`    | `7b75209b8e89aa6b577f9194d6763fd9515e1dc37a34a91ea6059ee78d1f5188` |

Limits:

- The app was started by the test program, not from the Start menu.
- The recorded sound was not compared with its source, and the transcript's accuracy was not scored.
- The run used no pause and resume, device change or forced crash.
