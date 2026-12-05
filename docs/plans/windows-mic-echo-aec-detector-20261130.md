# Plan: remove speaker echo from the mic track on Windows (plan only, no code)

Status: draft for independent review and owner approval. **No code before both.** It touches audio processing and the installer, so it is a risky change under `AGENTS.md`. Builds on [the V-b plan](noise-filter-plan-20261125.md) and [V-b1 results](../research/noise-filter-vb1.md).

## Problem

The owner reports that recordings on Windows (installed 0.2.0 on the main PC) still contain a lot of mic input that is really the meeting audio from the speakers, so meeting speech is transcribed as "You".

## What the code does today (checked on main, 2026-11-30)

- **Capture:** `native/windows-capture` records the mic with plain WASAPI and the meeting audio with loopback. It does no echo handling, and the saved mic track keeps the echo. That is intended: originals stay untouched.
- **Setting:** `audio.echoCancellation` defaults to on and shows in Settings, but nothing on Windows reads it. On macOS only the opt-in `SCRB_VOICE_AEC=1` spike reads it, and that option was dropped (it ducks the meeting audio by about 9 dB). So the toggle is not true on Windows.
- **Transcript filters (merged 2026-11-12 to 2026-11-13, so already in the installed 0.2.0):** `dropRoomEcho` (final pass: runs of 2 or more mic words matching meeting words within 1 s, plus a loudness-pattern rule) and `LiveEchoFilter` (live copy of the same rule, holds mic segments up to 2 s). Both work on recognised words only. They miss echo when whisper hears different words on the two tracks, when the echo is only partly intelligible, or when a single word is echoed. The live filter does not retract a segment once shown.
- **Echo canceller (merged 2026-11-28, #543):** `native/apm-filter` (WebRTC AEC3) plus `filterMicCopy` and an optional `noiseFilter` option in `runFinalPass`. **Nothing in the app passes that option, and the helper is not packaged**, so it never runs. Synthetic result: leakage cut by a median of 49.7 dB on held-out clips, but near-end-only speech got slightly worse when recognised from the filtered copy (WER 14.3% to 18.2%; first and last local words not all found in 3 of 4 cases). That regression is why it was left off.

The install date does not explain the problem: every filter above was merged before the main-PC install. The cause is that the strongest tool (the canceller) is not connected, and the connected tools only see words.

## Proposal: use the canceller as a detector, not as the recogniser's input

The V-b1 regression comes from recognising the filtered audio. Avoid that: keep recognising the **original** mic track (so near-end WER stays as today) and use the canceller's output only to decide which recognised words are echo.

1. In the final pass, run `filterMicCopy` on a scratch copy (echo cancellation on, noise suppression off, gain off, 600 ms tail, as already built). The original tracks stay unchanged (existing hash check).
2. **Measurement.** For each mic word, take its span padded by 150 ms each side (whisper word times are often 100 to 300 ms off). Require at least 50 ms of audio in the padded span and a mic energy above the noise floor measured from the recording's quietest 10% of 20 ms frames; otherwise the word is "not measurable" and stays. Compute the energy drop between the original and cancelled mic over that span. A word is an "echo candidate" when the drop is at least `ECHO_REMOVED_DB`. The value is set from the evaluation, not guessed; the V-b1 data shows a 10 dB bar would miss the weak 400 ms condition (6.7 dB), so the evaluation reports which delays fail and the plan accepts those as known misses.
3. **Run rule (exact).** Words are dropped only in a chain of at least 3 consecutive echo candidates with gaps of at most 700 ms (the existing turn gap), or a chain of at least 2 candidates where at least one also matches a meeting word by the existing text rule. A lone candidate is kept. `dropRoomEcho` stays as is and runs first.
4. **Checks and fallback.** The two tracks must have the same sample rate and the helper output the same sample count (`filterMicCopy` already checks the latter); any mismatch, helper failure, missing meeting track or silent output falls back to today's behaviour and is reported in the diagnostics (outcome only).
5. **Known limits, stated openly.** AEC3 needs seconds to converge, so echo in the first 5 to 20 s of a recording shows a small energy drop and stays; the evaluation measures this, and a warm-up (running the canceller over the first 20 s twice) is tried only if the miss rate there is high. A delay change mid-meeting (device switch, Bluetooth) makes the filter reconverge and misses echo for a while. Four-hour clock drift between the tracks is not verified and is left to a separate owner-approved long test. Windows or driver processing before capture (gain, noise handling) changes the energy ratio, so thresholds tuned on AMI are re-checked on the physical run before switch-on.
6. **Double talk.** V-b1 shows the canceller can damage near-end speech when it is the recogniser's input, so "the user's words survive" is a hypothesis to test, not a fact. A real word overlapping echo may show a large drop. The run rule limits the damage, and the pass rules below measure it.
7. Honest setting: Echo cancellation off, or the Studio preset, skips step 1. Settings text says it removes speaker echo from the transcript, not from the saved audio.

Not in scope: the live transcript (echo there stays handled by `LiveEchoFilter`; a live canceller is V-b2), the saved audio, macOS, and the voice-processing path.

## Slices (each under about 700 lines, each independently reviewed)

1. **Detector and wiring (cloud-testable):** pure function over the two scratch WAVs and the word list, the run rule, the settings mapping in the final-pass runner, unit tests with synthetic arrays (no native helper), kill switch. Default behaviour unchanged until slice 3.
2. **Packaging (needs Regiurn):** build `scrb-apm-filter.exe`, add it to the Windows installer, notices and manifest entries (`third_party/`), and a packaged-build smoke check that the helper is found. The cloud cannot build it (the source host is blocked there and meson is missing).
3. **Evidence and switch-on (needs Regiurn):** run the V-b harness with the detector on AMI plus invented echoes, then one physical run (steps below), then turn it on by default.

## Pass rules (set before running, from the V-b plan)

- **Clips and denominators:** at least 3 AMI clips, with invented echoes at 40, 120, 250 and 400 ms (so the weak 400 ms condition is included) and at 2 room gains, at least 300 reference echo words per delay in total, and at least 300 near-end words per near-end condition. Counts are reported with every rate.
- **Baseline:** the same clips scored with `dropRoomEcho` alone, so the gain is measured; the detector must add at least 15 points of echo words dropped over that baseline at the delays that pass, and each delay that misses is listed.
- **Near-end words wrongly dropped:** at most 1 word in the near-end-only set; in double talk, at most 5% of near-end words, a bar that is deliberately loose because the V-b1 data cannot show a tighter one is reachable. Failing either keeps the feature off.
- Recognition input is the original mic, so near-end WER is identical to unfiltered by construction; the harness still reports it.
- Originals byte-identical before and after. Final-pass time added by the helper, measured in slice 3 on Windows with a 10 minute recording (so no test exceeds 20 minutes), is reported and extrapolated; a 1 hour timing run needs the owner's approval first. Any failure keeps the feature off.

## Owner check on the main PC (after slice 3, about 10 minutes, invented or AMI audio only)

1. Install the build from the slice 3 PR (or run it from the repo folder).
2. Set the speaker volume to a fixed level (say 50%) and the mic and speakers to the usual desk positions. Play an AMI clip for 3 minutes while saying six fixed invented sentences at the mic, three while the clip is quiet and three over its speech.
3. Repeat the whole run once more with the same settings.
4. Open both recordings. Pass: in both, the clip's words are not under "You" and your six sentences are (at most one sentence partly lost, written down).

## Risks

- AEC3 needs the reference aligned in time; the 600 ms tail covers the echo delays tested (40 to 400 ms), and a bad alignment shows up as no energy drop, which keeps words (safe direction).
- A user speaking exactly in step with the meeting audio is indistinguishable from echo; the run rule limits the loss.
- Bundling WebRTC audio code needs the licence audit already listed in V-b0. That audit blocks slice 2: no installer change before it is done.
- Scope of the setting: the Echo cancellation toggle's new meaning applies to Windows only; macOS keeps today's behaviour until it gets its own plan, and the Settings text says which platform it applies to.
- No test in this plan is expected to exceed 20 minutes.
- If the detector fails the pass rules, the fallback is to leave things as they are and say the toggle is inert, rather than ship a worse transcript.
