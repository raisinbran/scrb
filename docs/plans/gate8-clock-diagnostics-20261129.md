# Gate 8 clock diagnostics: plan (2026-11-29)

Goal: let the next Gate 8 run say whether the roughly -5 ppm drift is a real clock difference, buffer rounding or dropped frames. Diagnostics only. No change to recorded audio, verifier limits, `packages/contracts/` or Electron settings.

## Findings first

The 8 h evidence folder's `events.jsonl` holds 0 `framesDropped` events (the driver stored every event except health, trackHealth and chunkClosed). So the ring never overflowed in that run. The 28 403 health events still were not stored, and they carry only levels, so the cheap fix is the new chunk metadata below.

## Changes

1. **Driver** (`scripts/long-run/overnight.mjs`): also write `health`, `trackHealth` and `framesDropped` events to a new `logs/helper-health.jsonl` (one line each, with run time). Nothing else changes.
2. **Real-time side** (`rt.h`, `rt_capture`): two relaxed atomic counters per ring, `accepted` (frames copied into a slot) and `droppedTotal` (cumulative, never reset), plus two fields in each slot (`droppedBefore`, `index`) written next to the existing `host` and `frames`. No allocation, lock or I/O is added; the sample copy loop, gate, clipping and ring logic are untouched, so the int16 samples written are bit-identical.
3. **Writer thread** (`Chunks.swift`, `main.swift` `Track.drain`): after the existing write of each slot, note per chunk: first slot host time (ns), device-rate frames delivered, cumulative dropped count at the first and last slot. `close` appends these as extra JSON keys (`hostStartNs`, `devFrames`, `droppedBefore`, `droppedAfter`) to the chunk log line. The `framesDropped` event also gains a cumulative `total`. Audio and the existing keys are untouched; recovery parses extra keys without complaint.
4. **Report** (`scripts/long-run/clock-report.mjs`, used by `verify` and runnable alone): per track, total dropped frames, frames delivered against the host clock over rollover-continuous chunks, implied ppm, and how much of the step total the dropped frames explain. Numbers only, no pass/fail, limits unchanged. Chunks without the new keys (old runs, Windows) are skipped and reported as "no clock evidence".

## Why audio cannot change

Only counters and log keys are added. Samples, slot ordering, gate, chunk boundaries and Opus encoding are not edited. Verified by the existing helper tests plus a smoke run.

## Windows

`Session.cpp` would need the same four chunk-log keys (host-clock start of the chunk in ns, device-rate frames delivered, dropped count before and after). Until then the report prints "no clock evidence" for Windows runs.
