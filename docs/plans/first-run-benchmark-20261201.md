# First-run computer benchmark (plan, no code)

Status: **Draft. Needs the owner's approval and one independent review round before any code.** Slice B touches `packages/contracts/`, so it also needs a row in `packages/contracts/APPROVALS.md`.

## In short

The owner planned for V1: Scribe times the computer on first install, and again on request in Settings, then picks CPU threads, GPU use and model choices from the result. The idea is written down and a first half is built. The timed part is not built, and nothing was ever scheduled for it. On the owner's Windows PC (i7-14700K, RTX 3080) a 2 h 21 min two-track meeting took over 3 hours. The installed build used 4 CPU threads; whether the GPU was used is not yet established (section 3). This plan builds the missing part in small slices.

## 1. What the repo says

- `docs/plans/performance-settings.md` (PR 159, still marked Draft) section 2.3 specifies a "Check this PC" benchmark: 30 s clip, live and final model, real-time factor (RTF = processing time ÷ audio time), 90 s cap, saved as `AppSettings.performanceCheck`, calls `runPerformanceCheck` and `cancelPerformanceCheck`. Section 4 put it "after M1 and after installer resources ship". Nobody picked it up afterwards.
- `docs/handoffs/settings-model-picker-and-benchmark.md` (PR 280, 2026-11-15) repeats the owner's request: a "Re-run computer benchmark" button, tooltip "Picks optimal models based on your computer", a model dropdown with "(Recommended)" and a hardware warning. It lists the contract changes and asks for approval. No approval is recorded.
- `docs/plans/outline-local-model-test.md` says the app "may later choose a stronger model on stronger hardware after a first-run benchmark", and gates the Tier 2 summary model on it.
- The Development Plan has only Phase 0 model benchmarks (done by hand). The UI Specification's First launch row lists model download, state of residence and permission prompts, but no benchmark.

## 2. What exists

Built (PR 200): `packages/app-core/src/performance.ts` turns the Performance preset and two numbers (cores, RAM) into live on/off and thread counts. A fixed rule picks the default preset for a new install. Nothing is timed.

Not built: any timing, the saved result, the Settings button, the first-launch step, GPU choice, model choice.

## 3. Why the Windows PC ran 4 threads on the CPU

- `resolvePerformance` gives the default preset (Balanced) a fixed `finalThreads: 4`, whatever the core count. Only Best quality scales with cores. Sherpa uses the same count.
- GPU use is not established. The repo lists only a CUDA whisper prebuilt for Windows and no CPU-only build, so the installed binary may have used CUDA or fallen back to CPU. The final pass reads GPU use only from the config's `whisper.useGpu`, with no default in code. Step **A0 (owner-run on the Windows PC, read-only)** must answer: which `whisper-cli.exe` and `scrb-sherpa.exe` shipped, whether they used CUDA in a real run, and what `whisper.useGpu` was in the config. Slice A does not wait for it.

A guess from core and RAM numbers cannot know what a PC can really do. Timing it can.

## 4. Design

**What the benchmark does.** It transcribes a short clip (about 30 s) with the real tools and models, trying a small, fixed set of candidates, and keeps the fastest that is safe:

1. CPU, with a few thread counts (for example 4, half the cores, cores minus 2).
2. GPU (CUDA or Metal), only if a GPU test run succeeds. A failed or missing GPU run just means "no GPU path", never an error.
3. Whisper and the speaker tool (sherpa) are timed separately, so each gets its own best setting.

It measures RTF and peak memory, runs at below-normal priority (set per OS: a priority class on Windows, `nice` on Mac), has a Cancel, and refuses to run while recording, processing or importing.

**Time budget (staged, 90 s total).** Stage 1 (about 15 s): one quick probe of whisper with the default threads, CPU and, if present, GPU. Stage 2 (about 45 s): refine only around the best of stage 1 (at most 3 more runs, run twice only when the margin is under 10%). Stage 3 (about 20 s): the speaker tool (sherpa) at the chosen thread count and one neighbour. Model load time is excluded: each run starts with a warm-up pass, so a cold disk cache on first install does not inflate results. A partial result still decides: whatever stages finished are used, and unfinished ones keep today's fixed rule. "Timeout means slow" applies only when stage 1 itself does not finish.

**Real load, not one track.** A meeting runs two live tracks, sherpa and sometimes a final pass together. The clip is run as two simultaneous streams for the live check, and thread counts are chosen as a budget: live tracks plus sherpa plus capture and UI headroom must fit inside the core count, and the final pass (which runs after Stop, alone) may use more. Borderline results take the lower setting.

**What it decides.** Live whisper threads and GPU on/off; final whisper threads and GPU on/off; sherpa threads; whether live text is on; the recommended Performance preset; and, later, which model tier fits.

**Where the result lives.** Slice A keeps it in a small file next to the settings (`performance-check.json`, versioned, ignored if damaged) so no contract change is needed. Slice B exposes it to the UI. Old results are ignored when anything in the fingerprint changes: tool and model versions, CPU model and core count, RAM, and GPU name and driver version. A profile copied to another PC or a driver update forces a re-check.

**Precedence.** The developer override (`SCRB_LIVE_MODEL`, `whisperOverride`) still wins. An explicit `whisper.useGpu` in the config also wins over the benchmark's GPU choice for that run. Then a saved benchmark result. Then today's fixed rule, which stays as the fallback when no result exists. A user's explicit Performance choice keeps its meaning (Fast, Balanced, Best) and scales from the measured result instead of fixed numbers.

**When it runs.**
- First launch: after the model download finishes (it needs the models), as a visible step on the first-launch screen, with a Skip. Skipping uses today's fixed rule.
- On demand: "Re-run computer benchmark" in Settings, with the tooltip the owner wrote.

## 5. Slices (stacked, each under about 700 lines)

Stack: primary branch `feature/first-run-benchmark`; each slice is reviewed against it; the primary merges to main last. Each slice stays on one side of the UI/backend line.

- **A0. GPU facts (owner-run, read-only).** Section 3. Not a blocker for A1 or A2.
- **A1. Decision logic (backend, no contract change).** Pure decision function from RTF numbers, fingerprint, result file (versioned, ignored if damaged), resolver reads the result. Unit tests: borderline, partial result, damaged file, fingerprint change, precedence.
- **A2. Runner and tool plumbing (backend, no contract change).** Staged runner with injectable tools and clock, thread and GPU options passed to whisper and sherpa for live and final, per-OS priority, cancel and recording-starts-mid-run, one CPU retry when a GPU run fails.
- **B1. Contract and handler (backend).** `performanceCheck` on `AppSettings` (read-only), `runPerformanceCheck`, `cancelPerformanceCheck`, preload and main allowlists, handler, first-launch trigger in main. The `APPROVALS.md` row is in this PR. Needs the owner's contract approval.
- **B2. Mock and Settings UI.** Mock backend (fast and slow fake PC in the developer menu), Settings button and tooltip, last-result line, "(Recommended for this PC)". Owner screenshot approval before merge.
- **C. First-launch benchmark step (UI) and spec update.** Step on the first-launch screen with Skip; update the UI Specification First launch row; owner screenshots.
- **D. Calibration on the Windows PC and the Mac (optional, owner-chosen).** Not required evidence under the relaxed gates. Each run expected under 20 minutes and none starts without the owner's say-so.
- **E. Full model picker (after V1 unless the owner decides otherwise).** Contract fields from the handoff, a second model per role to ship, per-model calibration. See section 8.

`docs/gates/` is untouched, so STATUS.md needs no change.

## 6. Risks

| Risk | Handling |
| --- | --- |
| Benchmark disturbs a recording | Refuse while busy; starting a recording cancels it |
| Heat and battery | Under 90 s total; warn on battery; never auto-run after first launch |
| Bad result picks a worse setting | Recommend-only unless the user is on the default; show the numbers; one-click re-run; fixed rule as fallback |
| GPU path crashes a real run | The GPU is used only after a passing test run; a failed real run retries once on CPU and logs it |
| Antivirus or SmartScreen slows or blocks a child process | Treat a blocked or failed run as "no result" and fall back to the fixed rule; never elevate priority |
| Benchmark and `LargeModelGate` compete for memory | The benchmark takes the same gate as other heavy jobs and waits or skips (fixed rule) when it is held |
| Clip licence | Needs owner choice (below). Never the owner's recordings |
| Stale result after an update | Result carries a tool and model fingerprint; mismatch means re-check |

## 7. Owner decisions

Answered by the owner on 2026-12-01:

1. Plan and slice order: pending the owner's approval of this PR. Slice B1's contract fields get their own `APPROVALS.md` row.
2. Benchmark clip: a 30-second synthetic clip generated locally from built-in Windows speech voices during Windows packaging; generated audio stays out of Git. **Decided by owner on 2026-12-02.**
3. First launch: benchmark automatically after the model download, with a Skip button. **Decided.**
4. Model choice: the owner asked whether bigger models help and how hard switching is. Section 8 answers it; the plan's recommendation is below and still needs the owner's yes.

## 8. Model choice

**History.** The owner's request (a Settings model dropdown with "(Recommended)", a hardware warning, and a "Re-run computer benchmark" button) was written up on 15 Nov in `docs/handoffs/settings-model-picker-and-benchmark.md` (PR 280). That PR shipped only a Help paragraph. The contract changes it needed were never approved or scheduled, and issue 335 records that the Settings model controls are not wired. So the request was recorded and then stalled at the approval step; nothing built it. No merged PR changes models.

**Do bigger models help?** Today's final model is already `large-v3-turbo` (q5_0), which is close to the best Whisper accuracy; the full `large-v3` is a small gain at about twice the run time and several times the download. Live text uses the smaller `small.en`, so the real upgrade is using `large-v3-turbo` for live too on a PC with a strong GPU. That file is already downloaded for the final pass, so it costs no extra download. No bigger speaker or voice-activity model is planned (not evaluated here). The place where a bigger model can matter is summaries (a 9B model today, a 14B tier on the strongest PCs), which is gated on the separate summary-model test (`outline-local-model-test.md`) and not on speech.

**What switching costs.** The code change is small, because the resolver already picks model paths and the benchmark would feed it. The cost is elsewhere: each model needs its own timing thresholds and an accuracy check on AMI data before we trust it; a second model per role must ship or be downloadable (not true today beyond the live/final pair); and the dropdown needs the contract fields in the handoff (`choices`, `selectedId`, `selectModel`), the allowlists and screenshots for the owner.

**Recommendation for V1.** The benchmark picks threads, GPU use, live text on or off, and the live model between the two files already installed (`small.en` or `large-v3-turbo`). It does not download or offer new models. The Settings dropdown (the handoff's items 1 and 3) is built in slice B2 as a read-only "Recommended for this PC" line plus the "Re-run computer benchmark" button, with the full picker (slice E) after V1 unless the owner decides otherwise.
