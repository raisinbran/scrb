# First-run computer benchmark (plan, no code)

Status: **Draft. Needs the owner's approval and one independent review round before any code.** Slice B touches `packages/contracts/`, so it also needs a row in `packages/contracts/APPROVALS.md`.

## In short

The owner planned for V1: Scribe times the computer on first install, and again on request in Settings, then picks CPU threads, GPU use and model choices from the result. The idea is written down and a first half is built. The timed part is not built, and nothing was ever scheduled for it. On the owner's Windows PC (i7-14700K, RTX 3080) a 2 h 21 min two-track meeting took over 3 hours because the installed build used 4 CPU threads and no GPU. This plan builds the missing part in three small slices.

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
- GPU use is "on if the tool supports it". The final pass passes no GPU choice, so the tools' own default applies. The Windows tools staged for the installer must be checked: the repo lists a CUDA whisper prebuilt, but the packaged build's actual `whisper-cli.exe` and `scrb-sherpa.exe` GPU support is unverified in this plan. Slice A starts by checking this on the Windows PC (read-only, a few commands).

A guess from core and RAM numbers cannot know what a PC can really do. Timing it can.

## 4. Design

**What the benchmark does.** It transcribes a short clip (about 30 s) with the real tools and models, trying a small, fixed set of candidates, and keeps the fastest that is safe:

1. CPU, with a few thread counts (for example 4, half the cores, cores minus 2).
2. GPU (CUDA or Metal), only if a GPU test run succeeds. A failed or missing GPU run just means "no GPU path", never an error.
3. Whisper and the speaker tool (sherpa) are timed separately, so each gets its own best setting.

It measures RTF and peak memory, runs at below-normal priority, has a Cancel, and has a hard cap (90 s total; a timeout means "this PC is slow"). It refuses to run while recording, processing or importing. Results vary, so the slower of two runs counts, and a borderline result takes the lower setting.

**What it decides.** Live whisper threads and GPU on/off; final whisper threads and GPU on/off; sherpa threads; whether live text is on; the recommended Performance preset; and, later, which model tier fits.

**Where the result lives.** Slice A keeps it in a small file next to the settings (`performance-check.json`, versioned, ignored if damaged) so no contract change is needed. Slice B exposes it to the UI. Old results are ignored when the tools or models change (a fingerprint of tool and model versions is stored with the result).

**Precedence.** The developer override (`SCRB_LIVE_MODEL`, `whisperOverride`) still wins. Then a saved benchmark result. Then today's fixed rule, which stays as the fallback when no result exists. A user's explicit Performance choice keeps its meaning (Fast, Balanced, Best) and scales from the measured result instead of fixed numbers.

**When it runs.**
- First launch: after the model download finishes (it needs the models), as a visible step on the first-launch screen, with a Skip. Skipping uses today's fixed rule.
- On demand: "Re-run computer benchmark" in Settings, with the tooltip the owner wrote.

## 5. Slices (stacked, each under about 700 lines)

Stack: primary branch `feature/first-run-benchmark`; each slice is reviewed against it; the primary merges to main last.

- **A. Benchmark engine and resolver (backend only, no contract change).** Candidate runner with injectable tools and clock, decision function, result file, resolver reads the result, GPU and thread options passed to whisper and sherpa for live and final. Unit tests with stub tools and fixed RTF numbers (borderline, timeout, GPU failure, damaged file, recording-starts-mid-run). Starts with the read-only GPU check above.
- **B. Contract, handler and Settings UI.** `performanceCheck` on `AppSettings` (read-only), `runPerformanceCheck`, `cancelPerformanceCheck`, preload and main allowlists, mock backend with a fast and a slow fake PC in the developer menu, Settings button, last-result line, "(Recommended for this PC)" mark. Needs owner contract approval and **owner screenshot approval** before merge.
- **C. First-launch step and real-hardware calibration.** Benchmark step on the first-launch screen (screenshots for the owner). Calibrate thresholds on the Windows PC (RTX 3080) and the Mac. Windows evidence needs the owner's machine, so this part cannot run in the cloud; each run is expected under 20 minutes and none starts without the owner saying so.
- **D. Model choice (only if the owner wants it).** Needs a second model per role to ship, which today it does not. Out of this plan until decided.

## 6. Risks

| Risk | Handling |
| --- | --- |
| Benchmark disturbs a recording | Refuse while busy; starting a recording cancels it |
| Heat and battery | Under 90 s total; warn on battery; never auto-run after first launch |
| Bad result picks a worse setting | Recommend-only unless the user is on the default; show the numbers; one-click re-run; fixed rule as fallback |
| GPU path crashes a real run | The GPU is used only after a passing test run; a failed real run retries once on CPU and logs it |
| Clip licence | Needs owner choice (below). Never the owner's recordings |
| Stale result after an update | Result carries a tool and model fingerprint; mismatch means re-check |

## 7. Owner decisions

1. Approve this plan and the slice order. Slice B's contract fields get their own `APPROVALS.md` row.
2. Benchmark clip: a short AMI excerpt with credit (recommended: real speech, so timings are representative), or a synthetic clip.
3. Run the first-launch benchmark automatically after the model download (recommended, with Skip), or only on request.
4. Whether model choice (slice D) belongs in V1.
