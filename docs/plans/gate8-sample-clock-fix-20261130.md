# Gate 8: device sample clock, split and mark real skips (2026-11-30)

Step 2 and the start of step 3 of [the recording-integrity plan](recording-integrity-plan-20261128.md), built on [the clock diagnostics](gate8-clock-diagnostics-20261129.md). Needs the owner's approval of this plan before merge (audio capture is a risky area).

## Cause, as far as the evidence goes

The Nov 25 run's 10.64 ms step ([numbers](../research/gate8-minute19-boundary-evidence-20261129.md)) matches one 512-frame buffer (10.667 ms) to 0.001 ms, on the meeting track only. The helper could not tell a lost buffer from a host-clock re-anchor, because it kept no device sample number and only split on host gaps over 50 ms. So the step was neither split, marked nor explained. The roughly 5 ppm slope is a separate matter: both tracks share it and the 5 minute and 8 hour runs show 0 dropped frames, so it is a clock-rate difference, not lost sound.

## Change (Mac helper only; no change to samples, gate, encoder or contracts)

1. `rt_capture_stamped` copies the IO proc's sample time and rate scalar into each ring slot (`rt_capture` stays for sources without one, such as the voice mic). Three plain stores, no allocation, lock or I/O.
2. The writer compares each slot's device sample time with the previous slot's end. A difference of 2 ms or more (the capture plan's rule) closes the chunk as `discontinuity`. A forward skip marks the next chunk `missingCause` (`ringOverflow` if the drop counter moved, else `deviceSkip`) with `missingBeforeMs` and `missingFrames`. A backward jump splits but is not marked as lost sound.
3. Chunk log lines gain `devRate`, `sampleStart`, `sampleEnd`, `sampleSkips`, `skippedFrames` (skips under 2 ms inside a chunk), `hostStepMaxNs` (largest host step inside the chunk) and `rateScalar`. A host-only step with a continuous device clock is therefore recorded but not marked as lost sound.
4. `clock-report.mjs` prints marked skips, in-chunk skips and host-only chunks per track.

## What this does not do

- No limit changes. A marked 10.64 ms gap is matched by the verifier but still exceeds the 10 ms per gap limit, so it stays a FAIL (tested). A host-only step stays a visible unmarked timestamp gap until a run shows which case happens.
- The -5 ppm slope is not corrected. Whether to recalibrate or correct is the owner's open decision.
- Windows (`Session.cpp`) is not changed.

## How it could lose data, and the tests

Splitting on a false positive would add chunks, not lose audio; a missed split leaves today's behaviour. Tests (`native/macos-capture/tests/TrackFeedTests.swift`, run by `tests/run.sh` on a Mac): a 512-frame device skip splits and is marked with 10.667 ms; a host-only 10.667 ms step is not marked and shows in `hostStepMaxNs`; a 32-frame skip is counted without a split; a backward jump splits unmarked. Node tests cover the report and the verifier outcome. The native tests could not be compiled in the cloud container (no Swift toolchain); they need one Mac run of `native/macos-capture/tests/run.sh`, then a 3 to 5 minute helper smoke.
