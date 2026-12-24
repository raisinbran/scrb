# Meeting Scribe — Development Plan (v2.0)

Oct 28, 2026

Author: BJC

## Summary

Build the app in nine gated phases, proving audio capture on both machines before anything else. This plan implements V1 Requirements v1.2 and replaces Development Plan v1.3. How the work is done (Planner, skill-lessons, comment review, AI subagents) lives in the separate Development Process document.

**Amendment, Oct 29, 2026 (owner approved):** audio file import added to V1 (Requirements item 15). It adds work to Phases 3, 4 and 7 and no new phase.

**Amendment, Dec 22, 2026 (owner approved):** using learned words in later meetings is removed from V1 (Requirements amendment of the same date). Gate 5 now covers only the persistence of corrections.

**Authorization:** Phase 0 throwaway spikes are authorized now, in a separate scratch repository, exempt from Planner and comment review. Phase 1 starts the real repository after Gate 0 passes.

**Team:** one developer (you), assisted by AI coding agents. Every gate is approved by you.

**Main changes from v1.3**

- Sentiment, .doc export and the Python diarization runtime are removed.
- The AI stack is native only: whisper.cpp, sherpa-onnx and llama.cpp. No bundled Python.
- Meeting folders are the true copy of each meeting; the small index holds no transcript text.
- Final-pass conflicts freeze corrected words. Summaries show "May be outdated" after edits rather than tracking per-item dependencies.
- Live multi-speaker diarization is in scope, with renumbering allowed in the final pass.
- The eight team roles, three-person gate approvals and the process sections moved out or collapsed.

## Architecture

```
                    +-----------------------------+
                    |          Interface          |
                    | Live, Recordings, Speakers, |
                    | Vocabulary, Settings (React)|
                    +-----------------------------+
                                  ^
                                  | narrow IPC
                                  v
+-------------------+  control  +-----------------------------+  jobs   +----------------------+
|   Audio worker    | <-------- |          App core           | <-----> |      AI workers      |
| Meeting app + mic |           | Sessions, jobs, index,      |         | Speech: whisper.cpp  |
| Original chunks   |           | export (Tauri or Electron)  |         | Speakers: sherpa-onnx|
| Never waits on AI |           +-----------------------------+         | Summary: llama.cpp   |
+-------------------+                         |                         +----------------------+
          | writes chunks                     | transcript, summary, index        ^ reads chunks
          v                                   v                                   |
+-------------------------------------------------------------------------------------------+
|                                     Local storage                                         |
|  Meeting folders: audio chunks, transcript.json, summary.json, exports                    |
|  index.sqlite (no transcript text), models, logs                                          |
+-------------------------------------------------------------------------------------------+
```

The audio worker writes straight to disk, so a stalled or crashed AI worker can never interrupt a recording.

## Technology choices

Each choice follows common practice for local desktop AI apps. Phase 0 benchmarks confirm the model sizes.

| Area | Choice | Reason |
| --- | --- | --- |
| UI | React + TypeScript | Same in either desktop shell; largest ecosystem for AI-assisted coding |
| Desktop shell | Tauri (if the Meetily fork passes) or Electron | Decided at Gate 0 by the rule below |
| Windows capture | WASAPI process loopback for the meeting app, plus the mic; full loopback as fallback | Per-app capture is built into Windows 11 |
| macOS capture | Core Audio process taps, plus the mic | Apple's supported per-app capture API (macOS 14.2+) |
| Recording format | Opus, one file chunk every few seconds per track, original and unprocessed | About 30–60 MB per hour per track; crash-safe |
| Echo cancellation | WebRTC audio processing module | The standard open-source echo canceller, used by browsers |
| Noise suppression | RNNoise or DeepFilterNet | Free equivalents of Krisp |
| Speech recognition | whisper.cpp, quantized; a small fast model live, large-v3-turbo class for the final pass | Native, uses Apple and Windows GPUs, no Python |
| Speaker separation | sherpa-onnx segmentation and speaker-embedding models, with incremental clustering for live use | Native and offline; pyannote is used only as a quality yardstick in testing |
| Summary model | llama.cpp running a 7–9B instruct model, 4-bit quantized | Fits in about 5–6 GB; JSON-schema output keeps action tables structured |
| Index database | SQLite | Standard local database; no server |
| DOCX export | A DOCX-writing library in the shell's language | Produces true Word files |
| PDF export | The shell's built-in web engine prints the same layout | No extra converter to install |
| Installer | Tauri or Electron's own bundler: MSI/NSIS on Windows, DMG on Mac | One installer, nothing system-wide |

**Memory rule:** only one large model is loaded at a time after Stop. During recording, at most the live speech model and the live speaker model are loaded.

## Framework decision rule

Fork Meetily and move to Tauri only if every test below passes on both machines; otherwise use Electron and borrow selectively.

**Meetily (Tauri) must:**

1. Record the mic and one meeting app as separate, synced tracks on Windows 11 and on the Mac.
2. Keep recording while its transcription worker is deliberately crashed.
3. Build and install from source on both machines in under a day of effort.
4. Allow its cloud providers and analytics to be removed cleanly.
5. Show that its audio, settings, model-download and meeting-list code covers most of Phases 1–3. Judge this by requirements met, not by file count.

Pin the tested Meetily commit and record its license (MIT) in a third-party notices file.

**If it fails:** build on Electron with project-owned code, and borrow ideas or MIT-licensed files from:

- **Meeting Transcriber (pasrom):** its macOS capture package and tests.
- **Anarlog:** transcript display and word-selection components. Exclude its `enterprise/` folder.
- **Buzz:** export and model-handling approaches, as reference only.

The Windows capture adapter is written fresh in either case unless a borrowed one passes the device tests.

Recheck v1.3's notes on these projects when the spike starts, since open-source code changes quickly.

## Data and storage rules

The meeting folder is the source of truth; the index can always be rebuilt from the folders.

- Every meeting, track, chunk, segment, word, speaker and action item has a permanent ID.
- `transcript.json` stores model text and user corrections as separate layers. Display rule: a user correction always wins.
- Final-pass rule: words inside a corrected span are frozen. The final pass may realign timing around them but never replaces their text.
- Summary rule: after any transcript or speaker edit, the summary is flagged "May be outdated." Regenerating keeps user-edited summary items.
- Files are written to a temporary name, then renamed, so a crash never leaves a half-written file.
- Every file format and the index carry a version number, with a tested upgrade step for each change.
- Voice profiles store speaker embeddings (number lists), never audio clips.
- Delete removes the folder, the index entry and any cached files, then checks that nothing remains.
- Logs record events and errors only: no transcript text, no audio. Kept 14 days.

## Phases and gates

Nine phases, each ending in a gate you approve. A gate passes only with test evidence on both machines, except Gate 3, which is recorded per platform (see Gate 3 status below). From Phase 1 on, each phase starts by freezing the contract changes it needs; Claude Code then builds the UI against the mock backend while Codex builds the backend, and the two are merged before the gate (a user-specified split; see the Development Process and UI Specification documents).

### Phase 0: Feasibility spikes (throwaway code)

- Probe per-app capture plus mic on Windows 11 and the Mac: sync drift, device changes, sleep/wake, Bluetooth headsets, permission prompts.
- Run the Meetily fork test against the framework decision rule.
- Benchmark whisper.cpp models for live delay and final accuracy, and measure memory use.
- Prototype live diarization with sherpa-onnx on 3–6 speaker recordings and measure how often live labels are wrong or renumbered.
- Measure how much a vocabulary hint improves recognition of 20 custom terms.
- Benchmark two or three 7–9B summary models on an AMI meeting for action-item recall and memory.
- Measure Opus storage per hour and CPU load during a long recording.

**Gate 0:** synced dual-track capture works on both machines; recording survives a crashed AI worker; models fit the 6 GB budget; live diarization is usable (or the fallback below is accepted); the framework is chosen.

### Phase 1: Foundation

Create the real repository, the desktop shell, the sidebar and screens as empty shells, Light/Dark/System themes, settings storage, the index database with versioned upgrades, logging rules and an automated build on both platforms. Also set up the UI/backend agent split: the contract folder, `AGENTS.md` and `CLAUDE.md`, the branch boundary check, the mock backend framework and the `docs/handoffs/` folder.

**Gate 1:** clean install, launch, restart and settings survive; the security checklist passes (Electron: context isolation, sandbox, narrow IPC; Tauri: restricted command permissions).

### Phase 2: Recording core

Capture adapters behind one shared interface, the app picker and fallback, the mic picker, meters, start/pause/resume/stop, crash-safe chunks, crash recovery, low-disk and silent-mic warnings, synced playback, the recording indicator, and the audio settings.

**Gate 2:** a 4-hour recording with pauses, a device change and a forced crash loses no saved audio and stays within the drift target. On both operating systems: a real Teams or Zoom call has its start offset and drift measured from a shared sound in both tracks; a stopped stream, including an audio-service restart, is detected and either recovers or warns the user, with the missing span marked; and mic audio lost under representative load is measured against a stated limit, reported apart from sync.

**Owner clarification, 2026-11-16:** Gate 2 stays **approved and closed**. Audio-settings functionality in the original Phase 2 scope that was not demonstrated by the recording-integrity gate must be completed for V1 before Gate 8; see the V1 closure workstream below. This is not a retroactive Gate 2 failure.

### Phase 3: Live and final transcription

The live speech worker reading saved chunks through a bounded queue, provisional text labeled "You" or "Meeting," the final pass after Stop, word timing, click-to-play, the lag indicator, and a transcript view that stays fast at 8 hours. Also the audio file import pipeline: decode and convert a supported file into a meeting's `audio/meeting/` folder and run the final pass on it, with progress, cancel and clean failure. Check the decoder's license before choosing it, and keep a recording in progress ahead of any import work.

**Gate 3:** live delay and memory meet targets; the final pass is measurably more accurate, against the 15% word-error target, compared with the actual live output on the same clips; killing the worker during audible capture never affects recording on either operating system; each supported format imports to a final transcript that meets the final-pass targets, and a cancelled or failed import leaves nothing behind.

**Gate 3 status by platform (2026-11-10):**

- **macOS:** Gate 3 passed earlier (owner-approved; recorded in `docs/handoffs/SRCB_Project_Handover_2026-11-08.md`).
- **Windows, live-latency criterion (median 3 s or less, 95% within 6 s, per track): ACCEPTED BY OWNER DECISION on 2026-11-10**, per the signed record `docs/gates/gate-3-windows-latency-owner-decision-record-20261110.md`. This is a risk-acceptance decision, not a measured protocol pass. It does not reverse the 2026-11-07 result (73 of 77), covers no other Gate 3 criterion, and does not mean the live path is fixed. The record's reopen conditions apply.
- **Windows, Wave 1 playback and capture evidence: loopback substitute and relaxed Test 4 ACCEPTED BY OWNER on 2026-11-12**, per `docs/gates/gate-3-windows-wave1-evidence-owner-decision-20261112.md`. This covers those two substitutions only.
- Gate 3 is recorded per platform, and V1 still needs both platforms recorded. The remaining Windows Gate 3 criteria are not changed by this note.

**Follow-ups from Windows Gate 3** (none blocks the decision above unless a reopen condition occurs):

1. Update the post-run runbook: first-launch location dialog, launching the orchestrator from Windows PowerShell 5.1, a pre-seed settings option, and the manual steps the runbook omits.
2. The occurrence matcher and the unidentified classifier reject hyphenated published words; a documented filter was used. Fix the tools.
3. Investigate the extra-sample capture event at about 106 s in two microphone recordings (uninvestigated).
4. Low priority: a capture-only check on the second Windows PC.
5. PR #67 diagnostics are unmerged.
6. Committed `__pycache__` files on `main`.
7. Level meters read 0 during capture (unexplained).
8. After review, a deletion pass for the old Windows Gate 3 branches.

### Phase 4: Speakers

Live multi-speaker diarization on the meeting track, speaker relabeling in the final pass, silently built voice profiles, confidence-gated name assignment, the Speakers screen with rename/merge/split/delete, and the location-based privacy banner. Imported files get final-pass diarization, and build profiles only when the user chooses it for that file.

**Phase 4 task (owner decision 2026-11-11):** before Gate 4, find where overlapped speech is lost between the pyannote segmentation 3.0 output and the final labels (sherpa sidecar output versus our clustering). About 61–65% of missed speech on ES2004a is overlap (`docs/research/overlap-aware-diarization-note.md`). Silent offline measurement first; any change needs a plan with independent review and owner approval. A new model (e.g. DiariZen) is deferred to V1 or V1.1.

**Gate 4:** speaker accuracy and wrong-match rate meet targets; every assignment can be undone; the banner reappears on each new recording where the rule applies; an imported file changes no profile unless the user turned that on for it.

### Phase 5: Corrections and vocabulary

Word and phrase selection during recording, the inline editor, undo/redo, separate correction layer, frozen corrected spans in the final pass, the Vocabulary screen, and vocabulary hints in later meetings (hints are not in V1, amendment Dec 22, 2026).

**Gate 5:** 100% of corrections survive restarts and final passes.

### Phase 6: Summaries

Structured extraction of actions, decisions, impacts and open questions; the coverage-check pass; Brief and Full narratives with the appended tables; timestamp links; section-by-section handling for long meetings; editing; the "May be outdated" flag.

**Gate 6:** on the evaluation set, action-item and decision recall and precision meet targets, and every item links to valid source text.

### Phase 7: Library, export and cleanup

The Recordings list and search, the Import audio file action, meeting detail tabs, open-folder buttons, DOCX and PDF export for transcript, summary or both, manual delete with verification, and auto-delete.

**Gate 7:** a file can be imported from the Recordings screen; a meeting can be found, reviewed, exported in both formats with matching content, and fully deleted; auto-delete removes exactly the chosen data.

### Phase 8: Packaging and hardening

Installers, the first-launch model download with checksums, offline operation, upgrade from an older build, repeated long-session tests, accessibility checks, the About screen, the finished User Manual with screenshots, and a final security and privacy review. Manual sections are drafted at the end of each earlier phase, so Phase 8 only finishes and checks them.

**V1 input-settings completion (owner decision, 2026-11-16):** Treat all promised microphone/Input Profile controls as an explicit **V1** workstream, not an M1 blocker or an already-completed Phase 2 deliverable. This includes functional Voice Isolation, Studio and Custom behavior; noise suppression, echo cancellation, gain control, bypass system processing; recognition input sensitivity and advanced voice activity; no-audio warnings and device suggestions. Assign Mac native feasibility and verification to **MacBook Air M5** and Windows feasibility and verification to **Regiurn (Windows 11)**, with BCHEN-W10 as a secondary Windows compatibility device when available. Evaluate safe native OS effects first, with an independently reviewed local-processing fallback where needed. The workstream, safeguards and cross-platform slices are in [the V1 Input Profile closure plan](../docs/plans/v1-input-settings-closure.md) (tracked by [issue #335](https://github.com/raisinbran/scrb/issues/335)); implementation and tests still require the normal approvals. **Update, 2026-12-22:** the Voice Isolation, Studio and Custom profiles are removed from V1 (owner decision; see the V1 Requirements amendment).

Before Gate 8, test real speech recording with a USB microphone at 44.1 kHz on macOS. This is a Phase 8 compatibility test, not a Gate 2 requirement; the USB microphone is used primarily on Windows.

**Gate 8:** every V1 completion criterion passes on installed builds on both machines, with no open recording, data-loss or privacy bugs. All enabled microphone/Input Profile controls require **measured functional behavior**, preserved unprocessed originals, no output ducking, and Mac/Windows verification against [Gate 8 input-settings acceptance](../docs/gates/gate-8-input-settings-acceptance.md). A UI-only Settings save, simulated response, or unavailable native effect does not satisfy the criterion.

## Quality targets

These are the release thresholds. The owner may change a target at a gate when measurements show it cannot be met, and the change and its reason are written down here. The Gate 0 changes below were made this way.

| Measure | Target |
| --- | --- |
| Lost audio | None; any gap is shown and marked |
| Mic-to-meeting sync drift | Under 50 ms over 4 hours, the same rate as the original 100 ms over 8 hours; measured over 8 hours at Gate 8 |
| Crash recovery | All saved chunks recovered; the end point marked |
| Live transcript delay | Median 3 s or less; 95% of segments within 6 s |
| Memory during recording + live transcription | About 6 GB or less for the whole app |
| CPU during recording only (no transcription) | Under 10% average |
| Final-pass accuracy | At least 15% fewer word errors than the live pass |
| Final-pass time | No longer than the meeting itself, on a GPU-capable machine |
| Corrections preserved | 100% |
| Vocabulary false replacements | Under 1 per hour of audio |
| Speaker diarization (final) | Diarization error rate about 25% or less on AMI test meetings; 20% is a stretch goal (changed at Gate 0: best measured 21–28%, mainly missed overlapped speech) |
| Wrong automatic voice-name match | Under 2%; below the confidence line, suggest instead |
| Action-item and decision recall | About 80% or more on the evaluation set; 90% is a stretch goal (changed at Gate 0: best measured 76–84%) |
| Invented action items or decisions | Under 5% of items; none accepted at release review |
| Evidence links | 100% of summary items link to valid source text |
| UI responsiveness | Record, pause and stop respond within 200 ms under full AI load |
| Deletion | Nothing remains after delete or auto-delete, or the failure is reported |

## Testing and evaluation data

Every phase adds automated tests; gates also need hands-on runs on both machines.

**Test layers**

- **Unit:** correction precedence, frozen spans, vocabulary rules, the summary schema, file-format upgrades.
- **Integration:** chunk writing and recovery, queue behavior, index-versus-folder consistency, delete and auto-delete.
- **Fault injection:** worker crash, app kill, disk full, permission revoked, device unplugged, sleep/wake, pause during a device change.
- **Long run:** a 4-hour recording on each machine before Gates 2 and 3, and one 8-hour recording on each machine before Gate 8 (owner decision, 2026-10-30).
- **Hardware:** built-in mic, USB headset, Bluetooth headset, docking station; Teams, Zoom and a browser meeting on each OS.

**Evaluation data**

- The [AMI Meeting Corpus](https://groups.inf.ed.ac.uk/ami/corpus/) (CC BY 4.0) supplies real meetings with speaker and word labels.
- Add 3–5 of your own meetings where every participant agreed to be recorded for testing.
- You mark the true action items and decisions in those meetings once; this takes a few hours.
- Keep evaluation recordings in a separate test folder, never mixed with normal meetings.
- The test harness uses the same import pipeline as the user feature, so evaluation recordings stay in the test folder and never build profiles.

## Risks and fallbacks

Live multi-speaker diarization and per-app capture are the two risks most likely to change the plan.

| Risk | Likelihood | Fallback |
| --- | --- | --- |
| Live diarization is too inaccurate or too slow | High | Live labels show "You" and "Meeting"; full speaker separation runs every 30–60 s on recent audio or only in the final pass |
| Per-app capture misses audio for some apps or devices | Medium | Whole-computer audio capture, which is already in scope |
| Models exceed the 6 GB budget on 16 GB machines | Medium | Smaller live model; diarization runs only in the final pass; summary deferred to a "run later" button |
| Recording lost through an AI or UI fault | Low after Phase 2 | Separate processes, crash-safe chunks and fault-injection tests block release |
| Corrections overwritten | Low | Frozen spans plus 100%-preservation tests |
| Summary misses or invents action items | Medium | Structured extraction, coverage pass, timestamp links, user review |
| Vocabulary hints help less than hoped | Medium | Rely more on post-recognition fixes for learned terms, still context-checked |
| Meetily fork becomes hard to maintain | Medium | Electron path with selective borrowing |
| macOS or Windows update breaks capture | Medium | Pin tested OS versions in the notes; recheck capture after each major OS update |
| Voice profiles conflict with local privacy laws | Low (personal use) | Location-based banner; profile delete button |
| Index and folders fall out of sync | Low | Rebuild the index from folders on startup when they disagree |

## Open items settled by Phase 0 measurements

No decisions remain for you before Phase 0. These items are settled by measurement and recorded at Gate 0.

- [x] Desktop shell: Electron.
- [x] Whisper models: GPU, large-v3-turbo-q5_0 live and final, per VAD segment; CPU-only, small.en-q5_1 live, turbo final.
- [x] Live diarization: incremental clustering with the "Speaker ?" rule; no fallback needed.
- [x] Summary model: Qwen3.5-9B Q4_K_M.
- [x] Audio: 5 s Opus chunks, mono 32 kbps per track.
- [x] Voice-match confidence line: 0.55–0.60 cosine.
- [x] DOCX library: `docx`.
- [x] Quality targets changed: final DER and summary recall (see Quality targets); RAM guidance 16 GB minimum, 32 GB recommended.
