# Gate 8: chunk timeline follows the device clock (2026-11-30)

Corrects the roughly 5 ppm slope described in [the minute-19 evidence](../research/gate8-minute19-boundary-evidence-20261129.md) and left open in [the sample-clock plan](gate8-sample-clock-fix-20261130.md). The owner chose a code fix over loosening limits. Mac helper only; needs the owner's approval before merge (audio capture is a risky area) and one Mac build, native test run and short smoke before merge.

## Cause

A chunk's logged `startNs` came from the host clock at its first slot, and its `endNs` is `startNs` plus frames over the nominal rate. The device delivers frames at a rate that differs from the host clock by about 5.2 ppm (both tracks equally, 0 dropped frames, no skips). Every rollover boundary therefore shows a 25 to 30 microsecond step. Each is under the 2 ms tolerance, so the steps are netted, and they add up to about 18.8 ms per hour and 150 ms over 8 hours. No audio is lost; the timeline and the sample count disagree.

## Change

`ChunkClock` (in `Chunks.swift`, used by `Track.drain`) places a rollover chunk at `anchor + (sampleTime - anchorSample) / rate`, where the anchor is the host-derived start of the first chunk after any other kind of opening. A split with a forward or no device skip (a marked skip or a host-only step) also follows the device clock, so its marked span is the true skipped time and not inflated by accumulated drift. Start, pause, resume, device change, permission changes and a backward device jump anchor on the host clock, as before, and clear any older anchor. The device sample clock is already tracked per slot (PR 571), so no new realtime work is added.

Properties:
- Audio the device delivered without a skip leaves no step between chunks (to within a nanosecond).
- A skip of 2 ms or more still splits and is marked as before. A skip under 2 ms stays in the sample count, so it shows as a real gap between chunks and is not hidden.
- The anchor is dropped, and the host stamp used again, if the device-derived start is more than 1 s from the host-derived start, so a wrong device clock cannot walk away from real time unnoticed.
- Samples, order, chunk size, encoder, contracts and verifier limits are unchanged.

## Cost

Within one unbroken stretch the logged timeline now follows the device clock, so it moves away from the host (wall) clock by the same 5.2 ppm: about 150 ms after 8 hours. It resets at every pause, resume, device change or discontinuity. `hostStartNs` and the clock report still show the host-side numbers. Mic and meeting tracks share the offset in the evidence (differential 0.03 ms per 72 minutes), so alignment between tracks is unchanged. If the two tracks ever sat on devices with different clocks, the timeline would show their true difference, which the 50 ms per 4 hours differential check then measures.

Known limit: at a host re-anchor after a long stretch (device change, backward jump, permission, pause), the step between the old device-derived end and the new host-derived start includes the accumulated drift (about 19 ms per hour). A pause or resume gap is expected there; a device change or backward jump could show it as an unmarked gap or overlap, which the unchanged verifier would flag. The 300 s smoke cannot show this. Independent review also asked that recovery's pause matching (`recovery.ts` `pausedSpans`, host times) be checked against device-derived `START_NS`; that tolerance is not yet confirmed.

## Windows

The same drift does not show on Windows in the evidence we have. The Regiurn 8-hour run ([numbers](../handoffs/2026-11-14-regiurn-jitter-numbers.md)) has a mean boundary difference of 0.0008 ms, a worst clock-hour net of 0.594 ms on the microphone and 0.000 ms on the meeting track, and a whole-run net of 4.4 ms and 0 ms, against 10 ms per hour and 100 ms per run. WASAPI's capture timestamps follow the device position, so there is no steady slope to correct. No Windows change is made. The BCHEN-W10 run is not used.

## Tests

- Swift (`native/macos-capture/tests/TrackFeedTests.swift`): a 400-packet run with the host clock 5 ppm fast has every rollover boundary within 1 microsecond while `hostStartNs` still shows the real 5 ppm difference; a 32-frame skip inside a chunk stays a visible 0.667 ms gap.
- Node (`scripts/long-run-guards.test.mjs`): 8 hours of invented 5 s chunks. With host-stamped starts at -5.2 ppm the unchanged limits fail (hour net over 10 ms, run net over 100 ms); with device-clock starts both nets are under a microsecond.

## Mac steps before merge

```bash
cd ~/Documents/GitHub/scrb/native/macos-capture
./build.sh
tests/run.sh          # expect the new line: PASS device-clock timeline: 5 ppm leaves no step, small skip still visible
```
Then one 300 s helper smoke as for PR 571 (`scripts/long-run/overnight.mjs --seconds 300` with an isolated evidence folder outside the repo). Expect both tracks PASS, 0 drops, 0 marked skips and a worst-hour net near zero, with the clock report still showing about 5 ppm host difference. No 4 or 8 hour run.
