# Gate 8: numeric read of the Nov 25 run's minute-19.1 boundary (2026-11-29)

Read-only step 1 of [the recording-integrity plan](../plans/recording-integrity-plan-20261128.md). Source: the retained local folder of the 72-minute run described in [the Nov 25 report](../gates/gate-8-drift-diagnosis-and-rerun-20261125.md) (`logs/*.chunks.log`, `logs/sealed.json`, `logs/events.jsonl`, `run.log`, `REPORT.txt`). Numbers only: no audio, no transcripts, nothing copied into Git, nothing rerun, no code or limit changed. All values were computed from the raw chunk logs.

## What the metadata holds

- 864 chunks per track, all 48 000 Hz, no rate change, open reasons start/rollover, close reasons rollover (862) plus one stop. Every full chunk has 240 128 frames (469 x 512, 5.002667 s); the last chunk has 152 576 (mic) and 151 040 (meeting).
- Raw chunk log vs sealed manifest: start times identical, end times 1 ns apart on every chunk of both tracks. The sealed file adds only `preSkip` 312 and state `complete`; no gap, `missingCause` or `missingBeforeMs` entries (`gaps` empty on both tracks). It is not an independent second source: the logged end is start + frames / rate (difference from that formula is -0.0000007 ms on every chunk), so frame counts and ends are nominal, not measured.
- Helper events: 30 762 meter and 4 261 health events were counted, but only the meter events were stored. The health contents (framesDropped) were not retained. No stall, no damaged or leftover files, clean stop.
- Meter events (about every 137 ms, level only) show a steady level through minute 19.1 (no dip, no silence) on the meeting track. Too coarse to see 10 ms.

## The boundary (meeting seq 228 -> 229, start of chunk 229 at 1145.636 s = minute 19.09)

Step = next chunk start minus this chunk end (ms, negative = overlap).

| Step           | Mic        | Meeting     |
| -------------- | ---------- | ----------- |
| 225 -> 226     | -0.026     | -0.025      |
| 226 -> 227     | -0.025     | -0.025      |
| 227 -> 228     | -0.026     | -0.026      |
| **228 -> 229** | **-0.026** | **+10.640** |
| 229 -> 230     | -0.025     | -0.025      |
| 230 -> 231     | -0.026     | -0.026      |

Chunk 228 and 229 on the meeting track both have 240 128 frames, open/close reason rollover, 48 000 Hz. The mic track shows nothing at the same index, so it is not a shared host stall. Outside this one step all other 1 725 steps on both tracks lie between -0.032 and -0.015 ms.

## Answers

**(1) Missing buffer, timestamp-only jump, or undecidable?** Undecidable from this metadata, with a lean. Corrected for the usual -0.026 ms per step, the jump is 10.640 + 0.026 = **10.666 ms against 512 / 48 000 = 10.667 ms** (within 0.001 ms). That is a strong numeric match to exactly one missing 512-frame buffer. It does not prove one, because: (a) the chunk frame counts are the same 240 128 either way (rollover counts accepted frames; a lost buffer would just delay the next host stamp), so frame counts cannot separate a lost buffer from a host-clock re-anchor; (b) a host timestamp that jumps by one buffer period would give the same step; (c) the step is visible only at chunk start, so the position inside chunk 228 is unknown; (d) the drop counter (health framesDropped) was not saved; (e) no sample index exists. The plan's "plausible missing buffer" is supported on size; "timestamp-only" is not excluded.

**(2) Slopes.** Cumulative step sum against time, fitted separately: microphone steps 0-228 **-5.244 ppm**, steps 229-862 **-5.210 ppm**, whole run -5.188 ppm (mean step -0.02606 ms per 5.0027 s = -5.21 ppm). Meeting, same stretches (the gap excluded from the slope): -5.244 and -5.210 ppm, equal to the mic to three decimals. Totals: mic -22.488 ms; meeting -11.822 ms, or -22.462 ms without the 10.640 ms step (0.026 ms from the mic, one step). So the common-mode slope of about -5.2 ppm holds on both tracks before and after the boundary, with no change in slope across it. The split is by the single event only; there were no device or rate epochs in this run.

**(3) Eight-hour accumulation.** 5.21 ppm x 28 800 s = **about 150 ms per track** (18.8 ms per hour; the report's worst hour was 18.6 ms). Against the provisional limits: 10 ms per hour is exceeded from the first hour (already failing at 72 minutes); the 100 ms per run net limit would be crossed at about 19 200 s (5.3 h) and exceeded by 50 ms at 8 h. Differential between tracks (mic minus meeting) stays about 0.03 ms per 72 minutes. One 10.67 ms event per run is under the 100 ms run limit but over the 10 ms per-gap limit. This is a clock-rate difference, not measured lost audio: audio length vs timeline differed by -0.015 s (mic) and +0.017 s (meeting).

**(4) Missing, and what plan step 2 would add.** Missing from this run: hardware sample index or sample time per packet; per-callback host times and flags; accepted-frame and dropped-frame counters (framesDropped was emitted 4 261 times but not stored); ring-overflow and empty-buffer counts; which buffer inside chunk 228 the step falls in; any decoded marker sequence (needs an audio run, not allowed here). Step 2 (sample-index, accepted/dropped counters in Capture.swift, rt.h, Track.drain) would settle (1): continuous sample indices with zero drops mean timestamp-only; an index skip of 512 or a counter increment means a real lost buffer. It would also let the slope be measured against hardware sample count rather than inferred from host stamps. Storing the health events in the run folder is a cheap prerequisite.

## Not established

Cause of the step; whether any frame was lost; whether the 5.2 ppm is the device clock or host-clock behaviour (both tracks share the same host clock); behaviour across device or rate changes; anything about 8 h from a 72-minute run beyond arithmetic extrapolation. Gate 8 stays open; the lost-audio FAIL stands. Metadata is insufficient to go further, so no rerun is proposed here.
