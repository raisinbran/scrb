# Scribe self-throttling: findings and plan (2026-12-08)

Status: DRAFT v2 (owner answers 2026-12-08 applied) from a cloud read of the code at main 1128605. Nothing was run or installed. Needs one independent review round before owner approval. No contracts change is needed for slices 1-2; no new setting: owner chose to fold this into the existing Performance setting (Fast / Balanced / Accurate, TranscriptionQuality), so no contract change is expected.

## What the code does today

- Every native helper started through WorkerProcess (packages/transcription/src/worker.ts) is set to nice 10 right after spawn (Windows "below normal"). Good, but it only lowers CPU priority. It does nothing for GPU load or memory.
- Final pass (whisper.cpp, large-v3-turbo) uses the GPU by default (no `-ng`) and runs one meeting at a time. Thread counts come from the first-run benchmark (performance-check.ts), which picks the FASTEST setting (ties within 5% go to fewer threads). Quality "Accurate" uses cores-2 threads. So on Regiurn the benchmark rewards using everything.
- Speaker tool (sherpa) runs on CPU with its own thread count, in the same window as whisper.
- Live text (whisper-server, kept loaded for the whole meeting) plus the live audio worker run during recording; GPU on by default.
- Summary / title / (future agenda) use llama-server (packages/summary/src/worker.ts). It is spawned with plain `spawn`: NO priority change, `-ngl 99` (all layers on the GPU), 24k context with q8 KV cache, about 8 GB model. It is a prime suspect for GPU at 100%, loud fans, and memory pressure (8 GB weights plus KV, on top of the whisper model if still resident).
- No memory ceiling anywhere, no check of system load, no pause, no user setting for any of it.

## Likely causes on Regiurn (ranked, unmeasured)

1. Summary/title llama-server: full GPU offload and no priority, plus about 8-10 GB RAM/VRAM.
2. Final pass whisper on GPU with benchmark-chosen max threads, followed by sherpa on many CPU threads.
3. Live whisper-server running the whole meeting at full GPU.
4. Echo removal and silence check: probably minor (short CPU bursts); confirm by measurement.
   Fans at max are mostly sustained GPU/CPU load; stutter is mostly memory pressure plus GPU contention with the desktop (GPU priority cannot be lowered by nice).

## Early measurements (Regiurn, 2026-12-08, owner's normal apps open)

- Final transcription alone: CPU about 20% avg, 43% peak. With live transcription at the same time: about 35% avg, 59% peak, free RAM down to 5.0 GB (seen twice).
- Final pass took about 39 min transcription plus 16 min speaker identification; both use 4 threads at below-normal priority.
- GPU fan 0%, peak 38 C during Scribe's own runs: the final pass did not stress the GPU. CPU temperature and case fans could not be read.
- The big model that froze the PC at 10:28 PT was the separate agenda-notes test, not Scribe. The "summary model is the top suspect" ranking above is therefore UNMEASURED; the summary run is still being tested.
- Memory (5 GB free with live plus final pass) is the likelier cause of stutter than load.

## Options

A. Priority parity (small): give llama-server the same below-normal priority as other workers; on Windows use an idle-class for sherpa. Cheap, CPU-only benefit.
B. Throttled defaults (small/medium): add a "background-friendly" mode, default ON for final pass and summary: threads capped to about a third of cores (min 2), llama `-ngl` partial (or CPU) and smaller context, `-b/-ub` smaller batches, whisper threads halved. Slower jobs, quieter PC. Benchmark gets a "friendly" target (e.g. RTF below a ceiling, fewest threads) instead of fastest.
C. Memory guard (medium): before starting a model, check free RAM/VRAM (os.freemem; nvidia-smi query on Windows where present); if short, use fewer GPU layers or wait. Unload whisper-server and llama-server as soon as their job ends (summary already does; verify the others).
D. Pause under pressure (medium/large): poll system load while a background job runs; if the user is busy (high CPU/GPU from other apps, or low free memory), suspend or delay the job and resume after. Needs suspend support per worker; riskier.
E. (Replaces a separate toggle, per owner) Fold into the existing Performance setting. Each level gets a resource budget for background work (final pass, speaker step, summary): Fast = lightest (about 1/4 cores, summary on CPU or few GPU layers, lowest priority), Balanced = quiet default (about 1/3 cores, partial GPU offload), Accurate = uses most of the PC. The first-run benchmark picks a level that keeps the PC responsive instead of the fastest numbers. Help text for each level says how loud and slow it is.

## Scenario: recording starts while a final pass runs (from code, 2026-12-08)

- Summaries and auto-titles yield: they refuse to start during a recording and stop themselves if one begins (summary.ts lines 249, 314-323; auto-title.ts 139-142). Imports are refused with "Recording took priority" (imports.ts 143).
- The final pass does NOT yield. Starting a recording never pauses, slows or aborts it (recording.ts only enqueues passes; nothing in final-pass.ts or live-feed.ts checks for a recording). The queue runs one meeting at a time at below-normal CPU priority, but with full GPU use and benchmark-chosen threads, while live whisper and capture start up beside it.
- Risk: live text can fall behind and the PC can stutter; capture runs in its own process, so recordings should survive, but this is unmeasured.
- Fix: see "Preemption design" below (revised after independent review of 2e527a39).

### Preemption design (recording always wins)

- Capture is never delayed for a background worker. Pausing only between stages is not enough (a long transcription would keep competing), and suspending a helper keeps its RAM/VRAM, so neither is used.
- Per-job cooperative deferral: each queued job gets its own AbortController linked to the queue-wide shutdown signal, with a distinct reason `deferred-for-recording`. When a recording starts, the current job's helper (whisper or sherpa) is killed. `process()` in `final-pass.ts` (around lines 509-590) must treat that reason as a deferral, not a failure: no transcription-failed status, no partial transcript or speaker data published, the job's work directory is cleaned of partials, the meeting stays `finalPassRunning`, progress reports `queued`, and the job is put back at the front of the queue.
- The queue does not start any job while a recording is active; it resumes on Stop (and after the recording's own sealing finishes). Shutdown keeps its existing queue-wide abort. A bounded retry counter prevents a job from restarting forever; at the limit it waits for the next idle period instead of failing.
- Cost of killing: partial work is lost and the pass restarts, which is acceptable because it only happens when the user starts a new recording; a later slice may add stage checkpoints if measurement shows long losses.
- Tests required: recording starts during transcription; during diarization; between stages; repeated start/stop cycles; shutdown during a deferral; no partial publication and no leftover files; capture unaffected (timing of frames); a normal failure is still reported as a failure.

## Priority order when work competes (proposed)

1. Recording capture (never dropped, never delayed).
2. Live transcript text.
3. UI responsiveness and the user's other apps (the Performance level sets how much of the PC Scribe may take).
4. Final pass of the just-finished meeting (the user is usually waiting on it, but it pauses or runs at minimum budget during a recording).
5. Summary, auto-title, speaker-profile matching, imports (already refuse or stop during a recording; keep).
6. Model downloads and benchmarks (only when idle).
   While a recording is active, levels 4-6 wait or drop to a minimal budget. Without a recording, they run at the Performance level's budget.

## Recommendation (revised)

Keep the quieter Performance-preset approach; no new setting. Order slices around the measured contention (live transcription and the final pass on the CPU), not the unmeasured summary model.

1. Slice 1: recording-priority preemption of the final pass (design above), with its tests. This changes no defaults.
2. Slice 2: quiet Performance budgets: shorter live audio context and fewer final-pass threads (2 or 3) at the quiet default, mapped onto Fast / Balanced / Accurate; benchmark targets a quiet level, not the fastest. Behind the acceptance criteria below.
3. Slice 3: free-memory guard before starting a model; summary llama-server priority, partial GPU offload and batch settings (unmeasured, lowest priority). A smaller summary context must never silently truncate the transcript input: if the input does not fit, chunk it or keep the current context.
4. Slice 4: Performance help text and screenshots for the owner (UI text only, no contract change expected).
   Trade-off: background jobs take about 1.5-2.5x longer at the quiet default.

## Acceptance and rollback criteria for changing any default

- Comparable conditions: same public audio, same machine, Chrome open as in typical use, a 2-minute idle warm-up and a cool-down back to idle temperature between runs, runs in randomized order, at least 3 repeats per setting (the earlier numbers are single runs and the 2-thread run followed the 4-thread run by one minute).
- Targets (proposed, owner may adjust): CPU peak below 90 C and average below 80 C; CPU fan at full speed less than 25% of the time; CPU package power average below 100 W; free RAM stays above 4 GB; live text delay under 3 s with no dropped audio; word error rate no worse than the current setting by more than 2 points on the same set; final-pass transcript identical in quality bars already used by the repo; recording integrity checks pass.
- Known gap: 2 threads still averaged an 88% fan setting, and the shorter live window has no thermal measurement yet. Slice 2 must measure these on Regiurn (owner approval and a monitoring tool each time) before any default changes.
- Stop and rollback: any target missed, any recording-integrity or accuracy regression, or a user-visible latency regression means the budget is rejected; the defaults stay as they are today and the previous values stay selectable. Because a default is only a mapping in Performance settings, rollback is a one-line mapping revert.

## Decisions made (owner, 2026-12-08)

- Measurement on Regiurn: yes, with normal apps open, after the agenda-notes test.
- Default: quieter and slower.
- Setting: merge into Performance, no separate toggle.
  Still needed: one independent plan review before owner approval of implementation.

## Final measurement results (Regiurn, 2026-12-08)

| Case             | Total CPU avg / peak | Lowest free RAM |
| ---------------- | -------------------- | --------------- |
| Final pass alone | 19-21% / 43%         | 5.2 GB          |
| Live alone       | 21% / 32%            | 8.2 GB          |
| Both             | 35-36% / 59%         | 4.8 GB          |

- GPU fan 0% throughout. Installed Scribe has no summary engine, so summary load is unmeasured. Live text during a final pass was barely slower (10 s clip: 1.94 s alone, 2.06 s with a final pass).
- The 10:28 freeze was the separate agenda-notes test (large model during a recording), not Scribe.
- Likeliest Scribe noise source: the long CPU final pass (about 55 min: 39 transcribing, 16 speakers); unproven since CPU temp and fans were unreadable.
- Not tested: recording integrity during a final pass. Raw report sits in Regiurn's %LOCALAPPDATA%\Temp\scrb-throttle-measure\ (not in the repo).
- Plan impact: slice 1 should target the final pass (fewer threads, pause during recording) and a memory guard; the summary llama-server items stay but are unmeasured and lower priority.

## Owner input (2026-12-08 evening)

- Fans reach full speed during BOTH live recording and final-pass processing. Typical use has Google Chrome and other apps open, so budgets must assume a busy PC.
- Follow-up measurement requested: longer live-only run, CPU temperature/clock/fan readings without installs, and 2 vs 4 whisper threads on a short fixture. The 27B agenda model test is separate.
- Plan impact: live transcription needs a budget too (thread cap, live off at Fast), not only the final pass.

## Follow-up measurement (Regiurn 14:42-14:57 PT, public meeting audio, Chrome open)

| Case                     | CPU | CPU package power |
| ------------------------ | --- | ----------------- |
| Idle Scribe              | 8%  | 23 W              |
| Live, one side talking   | 12% | 73 W              |
| Live, both sides talking | 17% | 138 W             |
| Live, silence            | 7%  | 20 W              |
| Final pass, 4 threads    | 18% | 145 W             |
| Final pass, 2 threads    | 12% | 86 W              |

- CPU % understates the heat: power is the better signal. Fans most likely follow the 130-145 W draws (live with both sides talking, final pass at 4 threads). CPU temperature and fan RPM were unreadable without installs.
- Live driver: whisper-server transcribes pieces of up to 4 s; each costs roughly 30 s of audio time. With both sides speaking it never rests, and text lagged about 5.5 s (2.7 s one side).
- Final pass at 2 threads: about 40% less power, about 1.8x longer (one run each).
- Live: fewer threads probably only delays text. Better lead: the shorter audio window the code already supports (audioContext option, whisper.ts) but this setup does not use; speed/power/accuracy unmeasured. GPU unused by installed engines; fan off.
- Plan impact: slice 1 sets final pass to 2-3 threads at the quiet default and tests a shorter live audio context; both tied to the Performance level. Report: Regiurn %TEMP%\scrb-throttle-measure\REPORT-2026-12-08-followup.md.

## Shorter live window and thread trade-off (Regiurn, public meeting audio, 4 min, both sides talking, one run each)

| Live setting          | Text delay (slow cases) | CPU package power | Word error |
| --------------------- | ----------------------- | ----------------- | ---------- |
| Current               | 5.3 s (11.9 s)          | 135 W             | 29.3%      |
| Shorter audio context | 1.7 s (2.3 s)           | 90 W              | 27.5%      |

- Current setting dropped about 14 s of audio from live text (fell behind); shorter window dropped none. Error gap may be chance; longer accuracy check needed before default.
- Final pass, 3-min clip: 4 threads 37 s at 145 W; 3 threads 48 s at 117 W; 2 threads 69 s at 86 W.
- Plan impact: quiet default = shorter live audio context + 2-3 final-pass threads; confirm accuracy on a longer set in slice 1. CPU temperature/fan measurement (LibreHardwareMonitor, owner-approved) in progress.

## Measured temperatures and the CPU model (2026-12-09)

Measured on Regiurn (LibreHardwareMonitor, live transcription 4 min, Chrome open, air cooler per owner): CPU 33 C before; 84 C avg, 100 C peak; package power 133 W avg, 188 W peak; CPU fan 534 -> 1,458 RPM (100% setting); case fan 807 -> 1,628 RPM; GPU fan off. Passed 90 C after 24 s; CPU fan full at 38 s.
CPU: i7-14700K (repo docs/plans/outline-local-model-test.md; not re-read from the machine).

- Sourced (TechPowerUp i7-14700K review, techpowerup.com/review/intel-core-i7-14700k/27.html): stock power limits PL1 = PL2 = 253 W; the chip hits 100 C very quickly and often throttles on most air coolers; default limit 100 C. Intel's own forum has many threads of 14700K owners reporting 100 C under load, so this is a known trait of the chip, not proof of a fault. I could not confirm a specific normal temperature at 133 W from these pages.
- Inference: because the chip is built to boost to about 253 W and sit at its 100 C limit, the 100 C peak at 188 W is likely normal for this CPU on an air cooler, not necessarily a bad cooler. Dust or a worn mount would still add to it, so a cooler check is optional, not the first fix.
- Plan impact: this strengthens the quiet default. Scribe should keep its own work well under the chip's boost (the 2-thread final pass drew 86 W and the shorter live window 90 W in the earlier power tests). Optionally the owner can lower the BIOS power limit (PL1/PL2) as a system-wide fix; that is the owner's choice and outside Scribe.

### Cooler correction (owner, 2026-12-09)

Cooler is a Noctua NH-D15S with an NF-A15 PWM 140 mm fan: already high-end air.

- Sourced: TechPowerUp's 14900K review tested a Noctua NH-D15 for this class of chip and raised the BIOS temperature limit from 100 C to 115 C so throttling would not skew results, with the chip at its 253 W limit (techpowerup.com/review/intel-core-i9-14900k/24.html). That suggests even a strong air cooler is near the limit at full power. The chart numbers were not readable, and I found no sourced NH-D15S figure at 130-190 W for the 14700K.
- Inference: 100 C at a 188 W peak with a high-end cooler is plausible for this chip, but a mount or paste problem is somewhat more plausible than on a typical cooler; the 84 C average at 133 W is the number to judge. Not proven either way.
- Cheap check for the owner (optional): re-seat the cooler with fresh paste, or compare against a long all-core test (e.g. Cinebench) outside Scribe. Scribe's quiet default is the fix that does not depend on the answer.

## Temperatures per workload (Regiurn, 5 min each, public meeting audio, Chrome open)

|                             | Live recording | Final, 4 threads | Final, 2 threads |
| --------------------------- | -------------- | ---------------- | ---------------- |
| CPU temperature, avg / peak | 84 / 100 C     | 91 / 100 C       | 75 / 88 C        |
| CPU package power, avg      | 133 W          | 158 W            | 99 W             |
| CPU fan setting, avg        | 91%            | 97%              | 88%              |
| CPU fan speed, avg          | 1,335 RPM      | 1,406 RPM        | 1,317 RPM        |
| Time at full fan            | about 60%      | about 90%        | about 10%        |

- 2 threads stops the overheating but the fan stays near full speed even at 75 C, so thread count alone does not make the PC quiet. The 2-thread run started one minute after the 4-thread run, so leftover heat may count against it. GPU fan off throughout.
- Temperatures with the shorter live window are not yet measured. Next measurement: shorter window plus 2 threads, and a 1-thread / lower-power option, to find the budget where the fan stays below full.

## Where the raw data is

Raw sensor logs and the four Regiurn reports are not in the repo. They sit on Regiurn at `C:\Users\brand\AppData\Local\Temp\scrb-throttle-measure\` (`REPORT-2026-12-08.md`, `-followup.md`, `-window.md`, `-thermal.md`), with 19 LibreHardwareMonitor CSV logs in its `sensor-logs\` subfolder. The temporary monitor tool and its PawnIO driver were removed and verified gone on 2026-12-08. A cooler fault is unproven: the earlier "likeliest cause" wording was an overclaim (incident A-1563).

## Slice 2 as built (2026-12-23)

Measured on Regiurn on 2026-12-23 (below). One target was missed, and the owner accepted the 95 C peaks on 2026-12-24. No model picker in V1: the Performance setting and the computer check cover it.

| Level                         | Live text                                    | Final transcript and speaker step                                 |
| ----------------------------- | -------------------------------------------- | ----------------------------------------------------------------- |
| Light (was Fast)              | Off                                          | 2 threads, or the check's quiet count                             |
| Balanced (default)            | 15 s model window; the check's quiet threads | 2 threads, or the check's quiet count                             |
| Full power (was Best quality) | Full 30 s window, as before                  | Fastest measured threads, or cores minus 2 (at most 8), as before |

- **Computer check.** It also times 2 threads. For the quiet levels it picks the fewest threads that finish an hour of audio in about half an hour. For live text it picks 2 threads only if that keeps the delay under the target; otherwise it keeps the thread count it already used. Both limits were set from the Regiurn run; the first guesses would have picked 4 final and 2 live threads there, the wrong way round.
- **Fix found on the way.** In the installed app the check timed live text with the large final-pass model, not the small one live text uses, so it could wrongly report that live text cannot keep up.
- **Repeat checks.** Not on a timer. The check runs again by itself only when the saved result no longer fits (other speech tools or models, processor, core count or memory, or a new check version). It waits for five idle minutes on mains power with nothing recording or processing, and stops when the user returns. Graphics drivers are not detected yet. It never changes the chosen level.
- **Rollback.** The quiet values are the two `QUIET_` constants in `packages/app-core/src/performance.ts`.

### Accuracy of the shorter live window (cloud, 2026-12-23)

Pinned whisper.cpp, the live model (small.en-q5_1), CPU, the first 3 minutes of speech in three public AMI meetings (mixed headset audio), cut at gaps into pieces of at most 4 s. The same 131 pieces went through both settings.

| Meeting | Words | Full window, word error | 15 s window, word error |
| ------- | ----- | ----------------------- | ----------------------- |
| ES2004a | 307   | 23.1%                   | 24.4%                   |
| IS1009a | 363   | 25.3%                   | 25.9%                   |
| TS3003a | 362   | 32.9%                   | 34.5%                   |
| All     | 1,032 | 27.3%                   | 28.5%                   |

The shorter window is 1.2 points worse, inside the 2-point limit but worse in all three meetings. The final transcript does not use it. Timing on the bundled check clip through the check's own code: 0.31 of real time against 0.72 for the full window, on a shared cloud machine, so only the ratio means anything. Heat, power, delay and dropped audio are not measured here.

### Regiurn measurement (2026-12-23, 11:00 PM to 12:10 AM PT)

The installed engines and models, run from a separate harness, not from Scribe. Public AMI audio, Chrome open, no sound, random order, each run started within 5 C of idle. Mean of 3 runs.

| Setting                                       | CPU avg / peak | Package power | Time at full fan | Text delay, median / 95th | Dropped | Word error |
| --------------------------------------------- | -------------- | ------------- | ---------------- | ------------------------- | ------- | ---------- |
| Live, before: 4 threads, 30 s window          | 81 / 98 C      | 121 W         | 64%              | 4.8 / 10.3 s              | 1.6 s   | 27.5%      |
| Live, Balanced: 4 threads, 15 s window        | 56 / 95 C      | 68 W          | 0%               | 1.2 / 2.0 s               | 0       | 27.4%      |
| Live, 2 threads, 15 s window                  | 62 / 84 C      | 68 W          | 0%               | 3.2 / 7.6 s               | 0       | 27.1%      |
| Final, before: 4 threads (0.205 of real time) | 86 / 98 C      | 134 W         | 79%              | n/a                       | n/a     | n/a        |
| Final, Balanced: 2 threads (0.39)             | 67 / 79 C      | 77 W          | 0%               | n/a                       | n/a     | n/a        |

- **Targets.** The final transcript at 2 threads meets every target measured. Live text at Balanced meets all but one: its peak is 95 C (93 to 98) against a limit of 90 C, for 4 to 7% of the time. Live text at 2 threads misses the 3 s delay target. By the rule above, a missed target means the setting is rejected unless the owner accepts it. The owner accepted it on 2026-12-24.
- **Speaker step**, 15 minutes of audio, one run each: 58 s and 105 W at 4 threads, 90 s and 67 W at 2.
- **Check clip**, one timing each: large model 0.613 (2 threads), 0.323 (4), 0.180 (8); live model, 2 threads, 15 s window, two copies 0.121.
- **Not measured.** Scribe itself, which also runs speech detection during a recording, so it will be somewhat heavier; recording integrity; the final transcript's quality bars; 3 live threads; any Mac.
- Lowest free RAM was 7.5 GB. Do not compare these numbers with the December 8 runs: the harness was rebuilt.
- Logs: `%LOCALAPPDATA%\Temp\scrb-throttle-measure\2026-12-23\` on Regiurn. LibreHardwareMonitor is deleted. PawnIO's uninstaller left a stopped service entry and its driver package (A-1600).
