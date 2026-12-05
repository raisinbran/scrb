# Echo removal in the real final pass: where it plugs in (2026-12-04)

Builds on [the detector plan](windows-mic-echo-aec-detector-20261130.md). That plan's slices 1 and 2 are merged: the detector (`echoRemoved.ts`), its wiring in `runFinalPass`, and the packaged `scrb-apm-filter.exe`. Until now the wiring was reachable only with the environment variable `SCRB_ECHO_REMOVAL=1`, so no user's recording ever used it. This note covers how it is wired to the setting. It stays opt-in (off by default) until a real-machine test shows the user's own speech survives.

## Where it plugs in

Final pass only, per meeting, after both tracks are assembled and transcribed:

1. `runFinalPass` assembles the saved mic and meeting (loopback) tracks to 16 kHz mono scratch WAVs and transcribes the **original** mic track.
2. `withCancelledMic` runs `scrb-apm-filter.exe --aec on --ns off --agc off` with the mic as input and the meeting track as the far-end reference, writing a scratch copy. The saved tracks are hashed before and after and are never changed.
3. `dropRoomEcho` compares the loudness of each mic word before and after cancelling. A word whose loudness fell by at least `ECHO_REMOVED_DB` is an echo candidate, and chains of candidates are dropped (rules in `echoRemoved.ts`). The cancelled audio is never transcribed.

The live transcript is not touched (`LiveEchoFilter` keeps handling it by text). Saved audio is not touched.

## What controls it

Removal runs only when all of these hold: the platform is Windows, the environment variable `SCRB_ECHO_REMOVAL=1` is set (opt-in, off by default), `audio.echoCancellation` is on, and `bypassSystemInputProcessing` (Studio) is off. `echoRemovalWanted()` in `packages/app-core/src/final-pass.ts` decides. It stays opt-in because speech preservation is not yet proven on a real machine. Settings text calls the echo paths experimental and off unless switched on for testing. The macOS voice-processing capture path (`SCRB_VOICE_AEC=1`) is separate and also reads the setting.

`noiseSuppression` (Off/Standard/Strong) stays unwired and the Settings page still says so. The passing echo test used noise suppression off, the detector never recognises the cleaned copy, and V-b1 measured a recognition regression from filtered audio.

No contract change, so no `APPROVALS.md` row.

## When there is no loopback reference

The reference is the meeting track. Cases, all falling back to today's transcript (text-based `dropRoomEcho` only), never to a failure:

| Case                                                                                                     | Result                                                                                                   |
| -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| No meeting track in the meeting (mic-only, or the meeting track failed to open)                          | `echoAudio` is undefined; the canceller is not run                                                       |
| Helper missing from the config or the disk                                                               | `bypassReason: helper-missing`, logged as `echo-removal`                                                 |
| Helper failed, timed out, wrote the wrong length, wrote silence, or its output cannot be read or removed | `helper-failed`, `invalid-output` or `silent-output`; I/O errors on the output never fail the final pass |
| Mic or meeting track missing or unusable                                                                 | `no-reference` or `invalid-input`                                                                        |
| Meeting track silent for the whole meeting (nothing playing)                                             | Nothing to cancel; no word drops by the energy rule                                                      |
| Headset (no leak)                                                                                        | Little energy change at any word, so nothing is dropped                                                  |

Outcome only is reported and logged (applied, or the reason), with no audio, text or paths.
