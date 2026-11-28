# Separate voices on the microphone track (plan, draft)

Status: revised 2026-11-28 after independent review and owner answers (slice 1 approved, conditional on an APPROVED independent review of the final plan head and green CI). Docs only; no code in this PR. Needs a fresh independent re-review before slice 1 starts.

**Goal.** When two or more people talk into the same microphone, the transcript shows "You" plus "Speaker 2", "Speaker 3" and so on, instead of labelling every word "You". A recording with only the owner must come out exactly as it does today.

## What the code does today (verified on `main` at 96a91f7e)

- **Final pass** (`packages/transcription/src/finalPass.ts`): both tracks are transcribed; only the meeting track is diarized (`diarizeTrack`, called with the meeting WAV only; `decideSpeakers` then relabels). `assemble()` gives every kept mic word `speakerId: YOU_ID` and adds one `You` speaker with `embeddingSegments: 0` (no voice). Mic words that echo the meeting track are dropped first (`dropRoomEcho`).
- **Live pass, current engine** (`livePcmEngine.ts:402`, `liveAudioWorker.ts:660`): mic output is hard-coded `you`/`You`. `MeetingDiarizer` (`meetingDiarizer.ts`) accepts only `frame.track === 'meeting'`; it keeps a 10 s ring, runs a diarize hop every 5 s (dropped, not queued, when busy), embeds each span of 1.5 s or more, clusters with `LiveClusterer`, and `attribute()` labels live segments.
- **Live pass, older path** (`livePass.ts:370`): same, `kind === 'mic'` returns `you`.
- **Elsewhere `you` is special-cased:** `voices.ts` and `profile-matching.ts` skip it for `voices.json` and profile matching; `main/meetings.ts:350` sets `kind: 'you'` only for id `you`; `storage/corrections.ts` (`YOU_SPEAKER`) uses it in live-to-final speaker mapping. Voice-profile growth (`docs/plans/voice-profile-growth.md`, slices #516 #517 #525) never creates a "You" profile; "You" and `Speaker N` default labels are ignored by the learning rule.
- **Known diarizer limits** (`docs/handoffs/2026-11-14-speaker-and-followalong-diagnosis.md`): the final pass uses `RELABEL_DEFAULTS` (`speakers.ts:188-201`): `minSpeakerMs` 30 s, `shortSpeakerMs` 10 s, `shortMergeLine` 0.4, `mergeLine` 0.70, on a sherpa clustering threshold of 1.0 (`OVERSPLIT_THRESHOLD`, `finalPass.ts:39`). A cluster under 10 s is always absorbed; one of 10 to 30 s survives only if its cosine to the nearest bigger voice is below 0.4; 0.4 gave no false extra speakers on AMI and 0.5 and above did. A cluster pair at cosine 0.91 cannot be split; different real voices usually score 0.2 to 0.5. (Older handoffs quote 13 s and 0.65; those are superseded.) Boundary-attribution errors are a separate known problem (`docs/research/boundary-attribution-diagnosis-20261125.md`) and will also show on the mic track.

## Measurements on the owner's two 2026-11-28 recordings (numbers only; audio decoded in the session scratchpad and deleted; nothing copied or quoted)

|                                                   | Rec A                                                                               | Rec B     |
| ------------------------------------------------- | ----------------------------------------------------------------------------------- | --------- |
| Mic duration                                      | 66.3 s                                                                              | 31.2 s    |
| Words stored, all labelled You                    | 90                                                                                  | 27        |
| Diarizer clusters at the production threshold 1.0 | 4                                                                                   | 2         |
| Speech per cluster (s)                            | 32.4, 3.3, 1.5, 1.3                                                                 | 8.0, 1.0  |
| Clusters with a segment of 1 s or more            | 2: 30.1 s and 1.0 s                                                                 | 1: 7.0 s  |
| Cosine of the small cluster to the big one        | 0.07                                                                                | n/a       |
| Diarize wall time                                 | 5.2 s for 66 s of audio at 2 threads (about 185% CPU, roughly 0.08 times real time) | not timed |

Reading: the diarizer already sees one dominant voice and, in Rec A, one different voice (cosine 0.07), but that voice has about 1 to 6 s of speech in total. Rec B shows one voice. So these two recordings hold very little second-person speech: **by these numbers they cannot score a split, and the current rules (always absorb under 10 s) would fold the second voice back into "You" anyway.** The owner should confirm who spoke and for how long; a proper acceptance recording is proposed in section 5.

## 1. How the mic track is diarized

**Final pass.** Run the existing `diarizeTrack` on the mic WAV after the meeting track (same worker class, same models, sequential, not parallel, so peak load does not rise). Then a mic-specific `decideSpeakers` call with its own options (section 2). Words are assigned with the existing `assignSpeakers` (`assemble`). Echo handling:

- Echo-dropped words are removed before attribution, as today.
- Cluster speech time counts only time covered by kept (non-echo) mic words, so remote voices leaking into the mic cannot create a "Speaker 2" on the mic track. A cluster with under 50% of its time covered by kept words is discarded.
- Ids for extra mic voices are `mic-1`, `mic-2` (no clash with the meeting track's `speaker-N`); labels continue the visible numbering ("Speaker N") after the meeting speakers, and in a mic-only meeting start at "Speaker 2" (You is 1). Names given to a mic voice do not carry over when a live transcript is replaced by the final pass or when a pass is re-run, because `transferSpeakers` counts meeting segments only; accepted for slices 1 to 3 (a name given after the final pass is kept), revisit with slice 4. `You` keeps id `you`.
- If mic diarization fails or is cancelled, fall back to today's result (all `you`). Never fail the pass for it.
- Short mic-only meetings (no meeting track) work the same way.

**Live pass.** Second instance of `MeetingDiarizer` (generalised with a `track` argument and its own `LiveClusterer`) fed mic frames. It runs only while the mic VAD reports speech, at the same 5 s hop, dropped when busy, and shares the existing 5 s timeout and "disable on failure" behaviour. Live labelling is deliberately conservative: a live mic segment is "You" unless the mic clusterer has at least 2 clusters, the second has at least 5 s of evidence, and the segment overlaps it by 70% or more; otherwise "You". The final pass is the authority and replaces live labels, as it already does for the meeting track. Live is slice 3 so the final pass can ship and be judged first.

## 2. How "You" is decided, and not splitting one person

Rules, in order:

1. **Split only on strong evidence, using the existing rules.** Reuse `relabelClusters` with mic options instead of a parallel rule. Starting values: `minSpeakerMs` 30 s and `shortSpeakerMs` 10 s as today (a second voice under 10 s is absorbed), `shortMergeLine` and the split line `micSplitLine` at **0.40** (the AMI-validated value; AMI tuning may loosen it, never start at 0.50), `mergeLine` 0.70. Clusters between 0.40 and 0.70 cosine to a bigger voice and of 30 s or more stay separate; shorter ones in that band merge, as in the meeting track. A second voice is **established** (this is the evidence gate, not the whole story; short turns are recovered by rule 1b) when it has 30 s or more, or a combined total of 10 s or more across at least two separate stretches of 1.5 s or more with cosine below `micSplitLine` to You. Anything else merges into the nearest voice, so the output equals today's all-`you` result. **Bleed rule:** `dropRoomEcho` is not an echo canceller, so a mic cluster whose centroid cosine to any meeting-track speaker embedding is at or above `micSplitLine` is merged into You (discarded) before counting speech time. A hidden constant kill switch `MIC_SEPARATION = false` restores today's behaviour.
   **1b. Short interjections (owner requirement 2026-11-28: a one- or two-word agreement or commitment can be very important, so a flat minimum cannot be the only rule).** Once a second voice is established, every mic turn of about 0.4 to 1.5 s that was folded away or never clustered is re-examined: embed it (padded to the 1.0 s the sidecar needs, `scrb-sherpa.cpp:154`; the padding can include a neighbour, so the margin below sends contaminated cases to uncertain), then compare with the You and second-voice centroids. It goes to the second voice if its cosine to that centroid is at least `micRecoverLine` (start 0.40) and beats the You centroid by at least `micMargin` (start 0.15); to You under the mirror rule; **otherwise it is labelled uncertain, never silently You**. Uncertain uses existing contract fields only: a speaker with id `mic-unsure`, label `Speaker ?` (the string the meeting track already uses), `kind: 'unknown'`, no profile; the owner can fix a word with the existing speaker reassign. It exists only in meetings where a second voice was established, so single-speaker recordings never gain "Speaker ?" labels. Cost: the owner's own short words in a multi-voice meeting will sometimes be "Speaker ?" instead of You; that is the deliberate trade (a visible "not sure" over a wrong "You"), measured in test 6. If padding proves too weak, the follow-up is lowering the sidecar's 1 s embedding floor (a native change on both platforms); slice 2 decides from numbers.
2. **Which voice is "You":**
   - **Slice 1:** the cluster with the most kept speech time. Simple and testable; wrong when a guest talks more than the owner (accepted for slice 1; the owner can already rename/merge/reassign speakers after the fact, and merging is the escape hatch).
   - **Slice 4 (owner voice):** a stored "self" voice learned from the owner's own single-speaker mic recordings. A mic cluster with cosine at or above the profile gate (start 0.60, same family as the 0.55 silent-grow and 0.60 auto lines) to the self voice is "You". If a self voice exists and no cluster matches, the dominant-voice rule is not used: nothing is relabelled except clusters clearly different from the self voice. With no self voice, the dominant-voice rule stays. The self voice needs a storage change (a flag on one `voice_profiles` row, or a separate row in the profile store; no contract change) and its own plan; it is not a prerequisite for slices 1 to 3.
3. **Interaction with voice-profile slices.** Extra mic voices carry embeddings and go into `voices.json` and profile matching exactly like meeting voices (a guest who is known can be auto-named, or renamed by the owner, and teaches a profile). `You` stays excluded from `voices.json` and matching (`voices.ts`, `profile-matching.ts`) until slice 4 decides otherwise. `kind` is already derived from the id (`you` vs named vs unknown), so extra mic voices appear as "unknown" speakers.
4. **Single-speaker recordings** are protected three ways: rule 1, the kill switch, and the acceptance target below (zero change in words or labels on single-speaker audio; false-split rate under 2%).

## 3. Contract and storage changes

- **`packages/contracts/`: none needed for slices 1 to 3.** `Speaker.kind` already has `unknown`, speaker labels are free text (`Speaker ?`), segments carry a speaker id and a track, so an extra mic voice and the uncertain mark are representable. **Later setting (slice 5; owner approved in principle 2026-11-28, field needs the owner's explicit approval):** exactly one new optional field, `micSpeakerSeparation: boolean` on `AppSettings` (default true; `SettingsPatch` already derives from `AppSettings`, so no other contract type changes), one row in `packages/contracts/APPROVALS.md`, the same field in the mock backend, and a switch in the Settings screen (UI folder). Until then only the hidden constant `MIC_SEPARATION` exists. Slice 1 touches no contract.
- **Verify before slice 1 (not assumed):** that no UI, export or storage code assumes mic segments are always `you`. Known suspects to check in the code: `storage/corrections.ts` live-to-final mapping, `corrections.ts` `speechBins` and `transferSpeakers` (meeting segments only; see section 1), and speaker merge/undo handling when a mic speaker is merged into `you`. Any hard-coded assumption found is fixed in the same slice, on the backend side; a UI-side assumption becomes a handoff note. Export was checked by search and has no `you` special case, so it is dropped as a suspect. Slice 3 live places: `main/live-transcript.ts` (lines 163 and 195), `ui/shell/MiniRecording.tsx` (names per track), `packages/transcription/scripts/eval-live-echo.ts`.
- **Transcript file:** speaker entries and word `speakerId` values are already free-form; `FinalTranscript.version` stays 1 (extra ids on mic words are an addition readers already handle for meeting speakers). Old transcripts are unchanged; no migration. Re-running a final pass on an old meeting would produce the new labels.
- **Final-pass diagnostics:** add a second flat log line for the mic track (clusters before and after, seconds per cluster, closest pair), in the same format as the meeting one, so the owner's next recording can be judged without opening transcripts.

## 4. Cost

- Measured above: about 0.08 times real time at 2 threads, so a 72-minute meeting adds about 6 minutes of mic diarization at 2 threads (about 12 core-minutes), after about the same for the meeting track. The final pass already runs the meeting diarization; the mic pass is the same size, so the diarize stage roughly doubles. Whisper transcription is the dominant cost and does not change.
- Mac overheating: keep the mic pass sequential with the meeting pass (no extra parallel load), use the existing thread count (no more than 4), and skip the mic diarization when the mic track has under 20 s of kept speech; a second voice in a mic with less than 20 s of speech in total is then not separated (accepted, since it cannot meet the 10 s evidence gate beside the owner's own speech). Timing is logged in `timing.diarizeMs`; add the mic share to the log line.
- Windows: same worker and models; Regiurn and W10 differ in cores, so measure the mic stage once on Regiurn with the 72-minute-class AMI concatenation (a planned test under 20 minutes) before enabling by default on Windows.
- Live: one more diarize hop per 5 s of mic speech. The current live engine drops a hop when busy, never queues, and has a 5 s timeout, so worst case is no extra labels, not lag. Measure the live CPU delta (percentage points of one core) on the Mac over a 10-minute two-voice replay (`apps/desktop/scripts/live-diarization-replay.ts` is the base); acceptance: under 15 points of one core average, no dropped audio frames, ASR latency unchanged within noise.

## 5. Test plan (numeric targets)

All fixtures are AMI public data or synthetic mixes. No owner recording is committed or quoted.

1. **Unit (no audio):** `decideSpeakers`-style pure tests with invented embeddings: split only above both gates; short or close clusters merge; echo coverage rule; `You` choice by dominant time; kill switch gives byte-identical output to today.
2. **Single-speaker false-split (the regression guard).** A smoke gate first: 50 AMI headset-channel files of 5 to 10 minutes, one speaker each; every file must keep today's all-`you` output (0 of 50 splits). That cannot prove a rate, so the acceptance gate is at least 300 single-speaker segments (cut 5-minute pieces from the whole AMI headset set) with a false-split rate **below 2%**; in any false split the extra voice holds under 5% of speech. Zero change in word text, timing or count on any file.
3. **Two-voice synthetic mixes.** 30 mixes of 5 minutes: two distinct AMI speakers (different gender and same-gender pairs), turn-taking only, then 10% overlap, with second-voice share of 10%, 25% and 50%. Targets: second voice detected in at least 90% of mixes where it has 20 s or more of speech; word-level speaker error (words given the wrong voice, "You" included, overlap excluded) at most 10% overall and at most 15% at the 10% share; correct "You" choice at least 95% when the owner voice is the dominant one, and the cases where a guest dominates are reported, not hidden. Room-acoustics playback (test 5) is the primary realism check; these synthetic mixes give controlled, repeatable numbers.
4. **Echo.** Mix a meeting-track voice into the mic at room gain (20 to 12 dB below the mic voice) on single-speaker files: no extra mic speaker in any file (0 of 20). Add a unit test and run the bleed rule here: a mic cluster at or above the split line to a meeting speaker embedding is discarded.
5. **Real recordings, numbers only.**
   - **Primary method (the owner cannot guarantee two live people each time): recorded multi-person meetings played from a nearby device into the Mac mic.** Use two or three AMI meetings (10 to 15 minutes each, CC BY 4.0, fixtures kept out of git, only their ids listed in the test report) played on a phone or laptop placed near the Mac, with the app recording normally (a planned test well under 20 minutes). Ground truth is the AMI annotation (speaker and time). Because device playback adds room acoustics and the meeting track stays empty in this setup, the echo rules must not discard these voices: with no meeting-track speech, `dropRoomEcho` has nothing to match and the bleed rule has no meeting embeddings, so neither fires; a unit test pins this (empty meeting track, no voice discarded). In this setup every AMI voice is a mic voice and "You" is simply the dominant one, so score cluster-level speaker error with the best mapping of clusters to AMI speakers, plus the interjection metrics of test 6.
   - **Measurement without content:** run the harness on the saved recording (installed app's `scrb-sherpa` and models, scratch copies in the session scratchpad, deleted afterwards) and report only numbers: duration, kept-speech seconds per cluster, closest cosine between clusters, words per voice, decision. The owner's own recordings and transcripts are never committed or quoted.
   - The two 2026-11-28 recordings are too short for pass/fail; they serve as the "does not over-split" check (target: today's output).
   - **Optional:** one 2-minute two-person live recording (each speaker at least 20 s) when the owner has two people available.
6. **Short interjections (the owner's important case).** From the AMI annotations take second-voice turns of 0.4 to 1.5 s (words like agreement or commitment) in test 3 mixes and test 5 playback, and the same-length turns of the dominant voice. Provisional targets, to be confirmed from slice 2 numbers and owner-adjustable: of second-voice short turns, **at least 60% correctly attributed, at most 10% wrongly given to You, the rest uncertain ("Speaker ?")**; of dominant-voice short turns, at least 80% correctly You, at most 5% wrongly given to the second voice, the rest uncertain. Tradeoff stated plainly: below about 1 s the voice evidence is weak, so some second-voice interjections will be marked uncertain and some of the owner's own short words will too; the plan accepts that in exchange for a low share of silently wrong "You" labels (the hard targets are the 10% and 5% wrong-attribution ceilings, not the 60% recall). Metrics report correct, wrong and uncertain, never recall alone. Meetings with no established second voice are covered by test 2 and gain no uncertain marks.
7. Standard gates: `npm run check`, the UI mock path unaffected, the Windows run on Regiurn before the Windows default.

## 6. Slices and risks

**Slice order**

1. **Final pass, mic diarization behind the constant, default on for the Mac only after tests 1 to 4 and 6 pass.** Smallest first slice: pure `decideSpeakers` mic wrapper and `assemble()` change, diagnostics line, fixtures and tests 1 to 4. No contract change. Includes the audit of `you` assumptions (section 3). Includes rule 1b (short-turn recovery and the uncertain mark).
2. **Harness and threshold tuning** from AMI (`micMinSpeakerMs`, `micSplitLine`), the owner's acceptance recording, and the Windows measurement on Regiurn.
3. **Live pass:** second `MeetingDiarizer`, conservative live labels, CPU measurement.
4. **Owner self voice** (its own plan) and optional UI affordance; also revisits whether "You" can learn.
5. **Settings switch** `micSpeakerSeparation` (contract field approval and `APPROVALS.md` row first; UI Settings switch, mock backend). Not part of slice 1.

**Risks**

- **One person split in two (the main risk).** Mitigated by rule 1, the kill switch, test 2; cost of a miss is a visible wrong "Speaker 2" the owner can merge into You.
- **A quiet or short second voice is missed or marked uncertain.** A voice with under 10 s in total is never established, so its interjections stay You (accepted; a one-off guest 'yes' in an otherwise solo recording is not recoverable). Once established, short turns are recovered or marked 'Speaker ?' by rule 1b; limits and numbers are in test 6.
- **Dominant-voice "You" is wrong** when a guest talks more: slice 1 accepts it; slice 4 fixes it. Merge/reassign exist as the escape.
- **Room echo and speaker bleed** create phantom voices: covered by the kept-word coverage rule and test 4.
- **Boundary errors** (words near turn changes given the wrong voice) will also appear on the mic track and are not solved here.
- **Hidden `you` assumptions** in storage/UI: audited first in slice 1.
- **Mac heat / Windows cost:** sequential, thread-capped, skipped on trivial mics, measured before default.

## Owner decisions recorded 2026-11-28

1. Slice 1 (final pass only, Mac first) approved, conditional on an APPROVED independent review of the final plan head and green CI.
2. "You" is the dominant voice for now: accepted.
3. A visible setting is acceptable in principle; the contract field needs explicit approval (section 3), later slice.
4. Real-world acceptance is recorded multi-person meetings played into the mic; the live two-person test is optional.
5. Short interjections must not be silently labelled You (rule 1b, test 6).

## Still open

- Confirm the provisional test 6 targets (60% recall, 10% and 5% wrong-attribution ceilings), or say which error you mind more.
- Whether the sidecar's 1 s embedding floor may be lowered (native change, both platforms) if padding proves too weak; decided from slice 2 numbers.
