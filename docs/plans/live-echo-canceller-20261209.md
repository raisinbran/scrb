# Live echo canceller: plan for an opt-in first slice (2026-12-09)

Status: DRAFT for one independent review round, then owner approval. No code before both. This touches the live audio path, so it is a risky change under `AGENTS.md`. No contract change for the experiment (see "Setting"), so no `APPROVALS.md` row until a user setting is proposed.

## Problem

Remote voices play through the speakers and the mic re-captures them. The live transcript then shows them a second time as "You". `LiveEchoFilter` (text matching, holds mic lines 2 s) removes about 72% of echo words on the AMI replay (`packages/transcription/scripts/eval-live-echo.ts`, hold 2 s); the offline text rule reaches 83%; hold 3 s reaches 79% at 3 s extra delay. More needs audio, because the late meeting line that would prove an echo often arrives after the mic line is already shown, and a shown line cannot be taken back.

## Evidence that a live canceller is feasible (measured on Regiurn, 2026-12-09, numbers only)

- The WebRTC canceller in `native/apm-filter` (the helper the final pass already uses with `--aec on --ns off --agc off`) cost 0.5 to 0.8% of one core and about 5 MB at real-time feed. Chunked output equalled offline output at every chunk size down to 10 ms. Its own delay is 8 ms.
- AMI audio with an artificial echo: remote-only leaks 41 to 0 and 32 to 0; the user alone 58 of 58 kept; both talking 38 of 43 kept (43 of 43 without it). Earlier real meeting, offline: leaked words 33 to 1, final words 4 to 4.
- Works when the echo trails the meeting audio by 12 to 292 ms (this setup: 42 ms); mostly fails if the meeting audio arrives late or more than about 0.5 s early. Drift up to 500 ppm cost under 4 dB.
- Real meeting (Regiurn, one named task the owner authorised in the thread, copies only, numbers only, copies removed afterwards; not to be repeated, see "Private recording policy"): chunked output at 0.5 s and 2 s was bit-identical to the whole-file run. CPU 0.8 to 0.9% of one core, 5.4 MB peak. Remote-only window 30 raw words to 11 cleaned (the 11 are one repeated word, none from the remote side; with speech detection first, 0). Owner's last words 4 to 4. Overlap window 13 to 9; the 4 dropped also occur on the meeting track, so likely echo, but 5 of the 9 kept also match the meeting track, so some echo may survive or the user said similar words.
- Echo delay between the tracks: 53.7 ms at the start, 54.6 ms mid-call, 60.1 ms at the end; 52 to 60 ms across 19 one-per-minute windows, no steady drift. (The earlier 42 ms figure ignored the tracks' different start times.)
- Not tested: a real room beyond this one, device switches, full app under load.

## Design

One new pre-stage in front of the live engine, for the mic track only.

1. `LivePcmEngine.push(frame)` already receives frames with `track`, `startNs` and Int16 samples. A new `LiveMicCanceller` sits before it in `apps/desktop/src/main/live-feed.ts`. Meeting frames pass through unchanged and are also copied into a short ring (about 2 s) keyed by `startNs`.
2. A mic frame waits until the ring covers its time span plus the maximum expected echo delay, then is run through the canceller with the aligned meeting samples as the far-end reference, and the cleaned copy goes to the engine. Saved audio is never touched: the saved recording is written elsewhere and does not see this copy.
3. The canceller is the existing `scrb-apm-filter` logic, run as a streaming process: raw frames in, cleaned frames out (10 ms blocks), launched with the same below-normal priority as the other helpers. This needs a new `--stream` mode in `native/apm-filter` (today it reads whole files). Needs no new dependency.
4. `LiveEchoFilter` stays on as a second line after the engine. It only sees what the canceller left.
5. Bounded and ordered. Echo normally follows the meeting audio, so a mic frame needs reference only up to its own end (plus a small tolerance for the measured offset, about 100 ms), not later. A mic frame never waits longer than `LIVE_CANCEL_MAX_WAIT_MS` (proposed 250 ms, well inside the 2 s the text filter already holds lines) and at most 32 frames are pending. Past either limit, or when the helper stalls (no output for 1 s while input flows), frames go to the engine raw, in arrival order, each exactly once; a cleaned frame that arrives after its raw fallback was sent is discarded. On device change, pause, resume, stop and worker restart the stage drains pending frames raw, clears the ring and resets the helper, so no audio from before the event is mixed with audio after it.
6. Fall back to the raw mic frames, with a logged outcome code, when: the helper is missing or dies, there is no meeting track, the clocks cannot be aligned, frames arrive out of order, or the canceller output is silent while the input is not. Live text must never stop because of this stage.

## Setting

Opt-in, off by default, Windows only at first. The final-pass guard (`SCRB_ECHO_REMOVAL`, `echoRemovalWanted()` in `packages/app-core/src/final-pass.ts`) already switches on final-pass processing, so it cannot also gate the live stage: a live experiment needs its own switch. The experiment uses a separate environment variable, `SCRB_LIVE_ECHO_CANCEL=1`, which changes nothing else, and a test proves the final-pass behaviour is the same with it on and off. A user-facing setting would be a contract change and needs owner approval and an `APPROVALS.md` row; that decision waits until slice 4 shows the stage is worth enabling. Studio (`bypassSystemInputProcessing`) keeps it off. Turning it on by default needs a separate owner decision after real-call overlap checks.

## Private recording policy

`AGENTS.md` bars agents from using the owner's real recordings. On 2026-12-09 02:29 UTC the owner typed "yes, use the recording" in the thread for one named task: a read-only, numbers-only measurement on copies of one call, copies removed afterwards. That exception is used and finished, and is not repeated here. Everything else in this plan uses public or invented paired audio (AMI with a simulated echo). Real-call overlap checks are done by the owner.

## Gates before the live stage is enabled by default (proposed; the owner may tighten them)

- Echo removal: at least 90% of remote-only leaked words gone on paired test audio.
- Speech preservation: at least 95% of the user's words kept when both sides talk (today 38 of 43 = 88%, so this gate is not met yet), and 100% when the user talks alone.
- Latency: added delay at most 300 ms at the 95th percentile and never more than 1 s, measured end to end from mic frame to the engine.
- CPU: under 3% of one core, measured with live whisper running.
- Owner's own overlap call judged acceptable.

## Risks and checks

- Overlapping speech: both-talking kept 38 of 43. In the live view a dropped word is not recoverable, but the final pass still transcribes the saved mic track, so the saved transcript is unaffected by this stage. Acceptance: on a real call with overlap, the live transcript loses no more of the user's words than the current filter does, judged by the owner on a meeting they remember.
- Alignment: the meeting track is a loopback and the mic track a device clock. The final pass already measures echo delay; the live stage needs a rolling estimate (cross-correlation over the last few seconds) and an "unaligned" fallback. Needs a test with drift and with a device switch.
- CPU/memory: measured tiny; still log CPU and ring size per minute in `live-progress`, and re-measure with live whisper running (see the throttling plan).
- Speech model quality on cleaned audio: the earlier V-b1 test saw a recognition regression from filtered audio; the passing echo tests had noise suppression off. This slice keeps noise suppression and gain off.
- macOS: no live canceller (voice processing ducks other apps, owner-rejected). Text filter only.

## Slices (each reviewed against main, about 300 to 500 lines)

1. `--stream` mode in `native/apm-filter` plus tests that chunked output equals whole-file output (native, Windows build).
2. `LiveMicCanceller`: ring, alignment, fallback, unit tests on synthetic and AMI-simulated audio. Not wired.
3. Wire into `live-feed.ts` behind `SCRB_LIVE_ECHO_CANCEL`; tests for the bounded wait, stalled helper, late helper output, device change, pause/stop, ordering and exactly-once, capture isolation (saved audio byte-identical), and final-pass behaviour unchanged; diagnostics; end-to-end test with the mock helper.
4. Real-machine check on Regiurn: CPU under live whisper, and the owner's own overlap call. Decide on default.

## What this plan does not do

No saved-audio change, no final-pass change, no macOS change, no retraction of lines already shown, no noise suppression (the Settings control is hidden by PR 713 until it is wired in).
