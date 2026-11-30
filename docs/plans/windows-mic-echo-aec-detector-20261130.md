# Plan: remove speaker echo from the mic track on Windows (plan only, no code)

Status: draft for independent review and owner approval. **No code before both.** It touches audio processing and the installer, so it is a risky change under `AGENTS.md`. Builds on [the V-b plan](noise-filter-plan-20261125.md) and [V-b1 results](../research/noise-filter-vb1.md).

## Problem

The owner reports that recordings on Windows (installed 0.2.0 on the main PC) still contain a lot of mic input that is really the meeting audio from the speakers, so meeting speech is transcribed as "You".

## What the code does today (checked on main, 2026-11-30)

- **Capture:** `native/windows-capture` records the mic with plain WASAPI and the meeting audio with loopback. It does no echo handling, and the saved mic track keeps the echo. That is intended: originals stay untouched.
- **Setting:** `audio.echoCancellation` defaults to on and shows in Settings, but nothing on Windows reads it. On macOS only the opt-in `SCRB_VOICE_AEC=1` spike reads it, and that option was dropped (it ducks the meeting audio by about 9 dB). So the toggle is not true on Windows.
- **Transcript filters (merged 2026-11-12 to 2026-11-13, so already in the installed 0.2.0):** `dropRoomEcho` (final pass: runs of 2 or more mic words matching meeting words within 1 s, plus a loudness-pattern rule) and `LiveEchoFilter` (live copy of the same rule, holds mic segments up to 2 s). Both work on recognised words only. They miss echo when whisper hears different words on the two tracks, when the echo is only partly intelligible, or when a single word is echoed. The live filter does not retract a segment once shown.
- **Echo canceller (merged 2026-11-28, #543):** `native/apm-filter` (WebRTC AEC3) plus `filterMicCopy` and an optional `noiseFilter` option in `runFinalPass`. **Nothing in the app passes that option, and the helper is not packaged**, so it never runs. Synthetic result: leakage cut by a median of 49.7 dB on held-out clips, but near-end-only speech got slightly worse when recognised from the filtered copy (WER 14.3% to 18.2%; first and last words lost in 3 of 4 cases). That regression is why it was left off.

The install date does not explain the problem: every filter above was merged before the main-PC install. The cause is that the strongest tool (the canceller) is not connected, and the connected tools only see words.

## Proposal: use the canceller as a detector, not as the recogniser's input

The V-b1 regression comes from recognising the filtered audio. Avoid that: keep recognising the **original** mic track (so near-end WER stays as today) and use the canceller's output only to decide which recognised words are echo.

1. In the final pass, run `filterMicCopy` on a scratch copy (echo cancellation on, noise suppression off, gain off, 600 ms tail, as already built). The original tracks stay unchanged (existing hash check).
2. For each mic word, compute the mic energy over the word's span before and after cancelling. A word whose energy falls by at least `ECHO_REMOVED_DB` (starting value 10 dB, to be set from the evaluation, not guessed) is echo. Near-end speech survives AEC3 almost unchanged, so the user's own words show a small drop and stay.
3. Drop echo words with a run rule like the existing one (a chain of such words, or one beside a text-matched word), so one noisy word cannot remove a real word. Keep `dropRoomEcho` as it is.
4. Any failure (helper missing, no meeting track, silent output) falls back to today's behaviour, as `filterMicCopy` already does.
5. Honest setting: Echo cancellation off, or the Studio preset, skips step 1. Settings text says it removes speaker echo from the transcript, not from the saved audio.

Not in scope: the live transcript (echo there stays handled by `LiveEchoFilter`; a live canceller is V-b2), the saved audio, macOS, and the voice-processing path.

## Slices (each under about 700 lines, each independently reviewed)

1. **Detector and wiring (cloud-testable):** pure function over the two scratch WAVs and the word list, the run rule, the settings mapping in the final-pass runner, unit tests with synthetic arrays (no native helper), kill switch. Default behaviour unchanged until slice 3.
2. **Packaging (needs Regiurn):** build `scrb-apm-filter.exe`, add it to the Windows installer, notices and manifest entries (`third_party/`), and a packaged-build smoke check that the helper is found. The cloud cannot build it (the source host is blocked there and meson is missing).
3. **Evidence and switch-on (needs Regiurn):** run the V-b harness with the detector on AMI plus invented echoes, then one physical run (steps below), then turn it on by default.

## Pass rules (set before running, from the V-b plan)

- Echo words dropped: at least 90% on AMI clips mixed with invented 40 to 400 ms echoes at room gain.
- Near-end words wrongly dropped: 0 in near-end-only and at most 1% in double talk (denominators reported; no significance claimed on small counts).
- Recognition input is the original mic, so near-end WER is identical to unfiltered by construction; the harness still reports it.
- Originals byte-identical before and after. Extra final-pass time under 20% on a 1 hour recording. Any failure keeps the feature off.

## Owner check on the main PC (after slice 3, about 10 minutes, invented or AMI audio only)

1. Install the build from the slice 3 PR (or run it from the repo folder).
2. Play an AMI clip from the speakers at normal volume for 2 minutes while saying three fixed invented sentences at the mic.
3. Open the recording. Pass: the clip's words are not under "You", and your three sentences are.

## Risks

- AEC3 needs the reference aligned in time; the 600 ms tail covers the echo delays tested (40 to 400 ms), and a bad alignment shows up as no energy drop, which keeps words (safe direction).
- A user speaking exactly in step with the meeting audio is indistinguishable from echo; the run rule limits the loss.
- Bundling WebRTC audio code needs the licence audit already listed in V-b0 before it ships.
- If the detector fails the pass rules, the fallback is to leave things as they are and say the toggle is inert, rather than ship a worse transcript.
