# Enrolled owner voice for the microphone track (plan, draft; slice 4)

Status: draft for owner decision, 2026-11-29. Docs only. Needs at least one independent review round before owner approval (AGENTS.md). Follows [mic-track-speaker-separation-20261128.md](mic-track-speaker-separation-20261128.md) (slices 1 to 3) and the slice 2 evidence in [PR 563](https://github.com/raisinbran/scrb/pull/563). `MIC_SEPARATION` stays off until its own acceptance passes; this plan does not change that.

**Goal.** "You" on the microphone track means _the owner's enrolled voice_, not "whichever voice talks most". A guest who talks more than the owner must not become "You", and a guest whose voice sounds somewhat like the owner's must not be quietly absorbed into "You" because it was never separated into a cluster of its own.

## 1. What slice 2 measured (numbers only, AMI public data)

Held-out, 30 two-voice mixes of 5 minutes (150 audio minutes), default thresholds, dominant-voice rule:

- Second voice detected in 20 of 30 mixes (target 90% where the guest has 20 s or more). Word error 17.4% (target 10%): 10.3% at a 10% guest share, 17.1% at 25%, 23.4% at 50%.
- "You" scored as the owner in only 19 of 30 mixes. In the other 11, the voice that got "You" (the dominant cluster, or all words when no second voice was found) held more of the guest's speech than of the owner's. The mixes were not built to be guest-dominant (guest share 10%, 25%, 50%); the owner's busiest 5 minutes were often sparse, so a 50% guest share could still dominate.
- Short turns of the owner (74 turns): 73% correct, 12% wrongly given to the second voice (provisional ceiling 5%), 15% uncertain.

Why the 10 undetected mixes were missed (offline analysis of cached runs, in the PR 563 description):

| Cause (10 misses)                                                                                                                            | Count | Does an enrolled owner voice help?                                                                                                                                                                                                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Guest cluster scored 0.41 to 0.82 cosine to the dominant cluster (split line 0.40); in 2 of the 7 the diarizer had already fused both voices | 7     | **Partly.** The pairwise cluster test is replaced by "does this segment match the owner". That fixes the 5 where the guest has its own cluster; it cannot fix the 2 fused clusters unless segments inside a cluster are re-scored one by one (section 4, candidate B). |
| Guest held the dominant cluster; the owner's own cluster was 22 to 26 s, under the evidence gate, so "You" went to the guest                 | 2     | **Yes.** This is the failure the self voice exists for.                                                                                                                                                                                                                |
| Guest speech spread over several small clusters (24 s, 17 s, 8 s), none reaching the gate                                                    | 1     | **Partly.** Segments that clearly do not match the owner can be grouped as "not You" without each cluster reaching the gate (candidate B).                                                                                                                             |

Loosening the split line to 0.5 raised dev detection from 9/12 to 11/12 but fused a single-speaker file (extra voice holding 47% of the speech, ceiling 5%); a lower mic-pass diarization threshold of 0.8 was worse (8/12). So pairwise cluster distance cannot be tuned further on its own: a reference voice is the evidence still missing.

**Honest expectation.** An enrolled voice removes the "dominant is You" error and gives the owner's words a stable anchor. It does **not** make two similar voices separable, and it does not undo a diarizer cluster that holds both voices. The targets in section 6 are set so that a pass means the first of these is fixed, and report the other two instead of hiding them.

## 2. Decision rule with an enrolled voice

Inputs: the mic track's diarization clusters and their embeddings (as in slice 1), plus the stored self voice `S` (a unit vector from the same embedding model).

1. **Which cluster is You.** For each cluster of 10 s or more, `cos(cluster centroid, S)`. A cluster is You when it is at or above `selfLine` (to be calibrated on development data; a first guess of 0.60 follows the profile auto-match family but is **not** assumed). Several clusters may be You; all merge into `you`.
2. **No match.** If no cluster reaches `selfLine`, nothing is labelled You by dominance. Every non-bleed cluster becomes an extra mic voice (with the slice 1 evidence gate and uncertain rules); words in clusters too small to establish stay `Speaker ?` instead of silently "You". This is the guest-only microphone case and the owner-not-speaking case. It can also be the owner's voice drifting, so the diagnostics line reports the best cosine to `S`.
3. **Segment re-scoring (candidate B, tested separately).** Inside a You cluster, spans of 1.5 s or more are embedded and compared with `S` one by one; a span whose cosine is below `selfRejectLine` (below `selfLine` by a margin set on dev data) is split out as "not You". This is the only mechanism that can recover a guest fused into the owner's cluster. It costs one embedding per span (the final pass already embeds every span of 1.5 s or more, so the data exists; no extra sidecar calls). Candidate B stays off unless it improves the fused-cluster mixes **and** the single-speaker false-split guard holds.
4. **Short turns (rule 1b of the parent plan).** The owner's centroid becomes `S` blended with the cluster centroid (weights set on dev data); the margin and recover-line rules are otherwise unchanged. Meetings with no second voice established still never gain `Speaker ?`.
5. **No self voice stored.** Behaviour is exactly slice 1: dominant voice is You. Nothing changes until the owner enrolls.
6. **Echo and bleed rules** (time-aligned, parent plan section 1) are unchanged and run first.

## 3. Enrollment, on the device

Options, with a recommendation:

- **A. Guided enrollment (recommended).** The owner reads or speaks freely for about 45 s into the app's own microphone path (the one the app already records through), in a quiet room, once. The app drops the first second, runs the existing voice-activity pass, keeps speech of at least 30 s, embeds spans of 1.5 s or more with the same model the transcription package uses, averages them into one unit vector, and **deletes the enrollment audio immediately**. If less than 30 s of speech survives, it asks the owner to continue. Re-enrolment replaces the old vector. Enrolment happens on the owner's machine; nothing leaves it.
- **B. Learn from a meeting.** After a meeting the owner confirms "that was me" on one speaker. Cheap, but it needs the owner's attention each time, and a wrong confirmation poisons the self voice. Allowed only as a _refinement_ of A (never the first enrolment), if at all.
- **C. Learn silently from single-speaker mic tracks.** Rejected: it assumes the one voice is the owner (a shared machine breaks it) and it biases the owner voice toward whichever room it was heard in.

Mic differences are a real risk: the enrolled embedding comes from one microphone and room, and meetings may use another (headset, laptop, speakerphone). The test design (section 5) includes cross-session enrolment, and the plan allows re-enrolment per microphone (up to 3 vectors, best match used) if one vector proves too narrow. Whether that is needed is decided from the numbers, not assumed.

## 4. Profile storage and privacy

- **What is stored:** one embedding (a few hundred floats), the embedding model id, creation time, the number of seconds of speech it came from, and a version. Nothing else; no audio, no transcript text, no name.
- **Where:** a **separate table** in the library's SQLite database (`self_voice`, at most one row; the exact schema migration number is set at implementation, after checking the store then), written and read only by a new `SelfVoiceStore`. It is deliberately **not** a row in `voice_profiles` and not in `voices.json`: `voices.json` is a per-meeting file, and `VoiceProfileStore` is the profile store behind listing, matching, merge, rename and export, so a separate table means none of that code can list, merge, rename, match or export the owner vector, and no existing query can return it. It is never matched against meeting-track speakers (a meeting-track voice cannot be auto-named "You"), and the profile-growth learning rule keeps ignoring "You".
- **Privacy:**
  - An enrolled voice is a biometric identifier of the owner. Enrolment is opt-in, behind a plain consent line (what is stored, where, and that it is never uploaded). Whether biometric privacy laws affect a personal local tool is for the owner to judge; this plan is not legal advice.
  - Local only, but the protection is weaker than first written (checked in code, 2026-11-29): the library database file is set to mode 0600 and the library folders to 0700 on macOS and Linux (`db/database.ts`, `library.ts`); on Windows the app sets no ACL and relies on the default per-user profile permissions, and `assessRootPrivacy` (`library.ts`) reports a Windows root as possibly shared whenever it cannot verify access (Node has no ACL query), plus for UNC, mapped-drive, redirected and Public paths. **Nothing in the code detects a synced folder** (OneDrive, iCloud, Dropbox): a library placed inside one would sync the database, and the owner vector with it. So enrolment must show the existing "may be shared" assessment and warn before storing, and the consent line says the vector is stored in the library folder and is only as private as that folder; the owner keeps the library outside synced folders. Excluded from export, backup, logs and the diagnostics line (which reports cosines, never vectors).
  - **Deletion.** The owner voice is global, not per meeting, so deleting one meeting's audio (manual or automatic) does **not** remove it. Only the explicit "Delete my voice" control, or "delete everything", removes it; either returns to slice 1 behaviour. Re-enrolment replaces it.
  - **Enrolment audio.** The enrolment recording is held only until the vector is computed. An enrolment that is cancelled, or that crashes or is killed midway, deletes its audio (a leftover file is removed at the next start) and stores no vector.
  - Guests' voices are never enrolled or stored (the parent plan's rule that mic-derived voices stay out of profiles continues; this plan adds the owner only).
  - A model change invalidates the vector (stored model id mismatch skips it and falls back to slice 1, and tells the owner to re-enrol).
- **Failure modes:** a corrupt or missing row falls back to slice 1; a wrong owner (another person enrolled by mistake) is fixed by re-enrolment, and the self voice is clearly visible and removable. The existing "Speakers" merge and reassign remain the escape for every mislabel.

## 5. Contract and app changes (needs owner approval before implementation)

`packages/contracts/` has no self-voice concept today. Proposed, **each needing the owner's explicit approval and one row in `packages/contracts/APPROVALS.md` in the same PR**:

1. **Backend methods** (names are proposals): `getSelfVoiceStatus()` returning enrolled or not, model match, speech seconds and date (no vector); `enrollSelfVoice(...)` taking the recording-to-use (the app's existing short-capture path) and returning progress and the enrolled result; `deleteSelfVoice()`. If the owner prefers fewer methods, enrolment can reuse the existing settings/capture events, but that is a larger change to the capture contract and is not recommended.
2. **Optional settings field** `selfVoiceMatching: boolean` (default true when enrolled), or fold into the parent plan's `micSpeakerSeparation` switch so the owner sees one setting.
3. **UI** (UI folder only; separate change): an enrolment screen under Settings with consent text, a level meter, a progress bar to 30 s of speech, and delete. The mock backend must match the contract exactly. UI work follows `docs/design/scribe-design-guide.md`.

No contract change is needed for the decision rule itself or for slices 1 to 3 of the parent plan. If the owner declines the contract change, the self voice cannot be enrolled by the app and this slice does not ship; the decision rule can still be evaluated offline (section 6), which keeps the evidence usable.

## 6. Test design and targets

All audio is AMI public data (CC BY 4.0) or invented; fixtures stay out of git, preserved outside git per `docs/gates/evidence-retention-policy.md`. No owner recording, library or transcript is used. Numbers only.

**Speakers and splits.** Use AMI headset channels. Each AMI meeting series has the same four speakers, so a split by **series** keeps speakers disjoint. Needed: at least 12 development speakers (3 series) and at least 12 held-out speakers (3 series) that appear in no dev meeting, plus guests drawn from other series within the same split. Held-out series are fixed in the PR before any held-out run and are not used for diagnosis (the 30 held-out mixes of slice 2 already were, so they are retired for judging; a fresh set is required). Thresholds (`selfLine`, `selfRejectLine`, blend weights) are tuned on the dev split only and frozen in the PR; held-out is evaluated once.

**Enrolment audio.** For each speaker, a 45 s speech sample cut from a _different meeting_ than any test audio (the cross-session case; AMI headsets are the same unit, so this understates room and mic change; reported, not claimed as solved). Variants: 30 s, 45 s and 90 s; a deliberately noisy enrolment (guest or bleed in the sample) to see how much damage a bad enrolment does.

**Tests.**

1. **Identification (owner).** For each enrolled speaker on audio from at least 2 other meetings: share of the owner's speech (words) labelled You. Also segment-level false reject (owner span of 1.5 s or more below `selfLine`).
2. **Guest rejection.** For 2-voice mixes built as in slice 2 (turn-taking and 10% overlap, guest shares of 10%, 25%, 50%, plus **guest-dominant** mixes with the guest at 60% and 80%): share of the guest's speech labelled You (silent wrong You) and segment-level false accept.
3. **Single-speaker guard.** The parent plan's test 2 with the enrolled voice: 50-file smoke then at least 300 five-minute segments; a segment where the owner's own speech gets a second voice is a false split. Add the owner-absent case: single-speaker audio of a _different_ person with the owner enrolled; nothing may be labelled You (measured separately from the split rule below), and, as in the first test, a false split (one person given two voices) is counted with its extra-voice share.
4. **Close-voice pairs.** The 7 pair types that failed on slice 2 (guest cosine 0.41 to 0.82 to the dominant cluster): rebuild comparable pairs on the fresh data (same-gender, similar-score pairs found by scoring, not by listening) and report detection and silent wrong You separately.
5. **Fused-cluster case (candidate B).** Mixes where the diarizer puts both voices in one cluster: recovery of the guest with and without segment re-scoring.
6. **Short turns.** As in the parent plan's test 6, with the self voice.
7. **Echo and bleed** (parent test 4) re-run unchanged to confirm no regression.
8. **Cost.** Enrolment: wall time and CPU per 45 s on Windows and Mac; matching adds only dot products. Final-pass diarization cost does not change.

**Numeric targets (provisional, owner-adjustable; each reports its denominator).** To be confirmed from dev numbers before held-out runs:

| Measure                                                                 | Target                                                                  |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Owner's speech labelled You (test 1, held-out)                          | at least 95% of words, and at least 90% of speakers individually        |
| Guest speech silently labelled You, all mix shares (test 2)             | at most 10% of guest words overall, at most 15% at the 10% share        |
| "You" is the owner, all mixes including guest-dominant (test 2)         | at least 95% of mixes (slice 2 dominant rule: 19 of 30 = 63%)           |
| Word-level speaker error, overlap excluded (test 2)                     | at most 10% overall (parent plan target; slice 2 reached 17.4%)         |
| Single-speaker false split (test 3, 300 segments)                       | below 2% of segments, extra voice under 5% of speech in any false split |
| Owner-absent single-speaker files with any word labelled You (test 3)   | 0 of 20 files (lower bound reported)                                    |
| Owner-absent single-speaker files split into two voices (test 3)        | below 2% of files, extra voice under 5% of speech in any split          |
| Close-voice pairs: second voice detected (test 4)                       | at least 80%, else reported as unsolved                                 |
| Short turns, owner: correct / wrong to second voice (test 6)            | at least 80% / at most 5%                                               |
| Short turns, guest: correct / wrong to You (test 6, established guests) | at least 60% / at most 10% (parent plan targets)                        |

Candidate B ships only if it raises fused-cluster recovery without breaking the single-speaker guard; otherwise the self voice ships without it and the fused-cluster case is listed as unsolved. A pass on every row is the condition for enabling the self voice; a miss on any row is reported with its number, never averaged away.

**Data and duration.** Needs more AMI headset channels than the 35 files on hand (3 dev and 3 held-out series, each with enrolment and at least 2 test meetings, up to 4 channels per meeting). Estimated about 30 to 40 channel files, 1.5 to 2 GB, from the official AMI mirror, which has returned intermittent 403 errors; downloads are retried no more than once an hour, and a second source needs the owner's explicit yes. Runs are bounded batches on Regiurn (measured about 9 s of wall time per audio minute at 2 threads for diarization, 12.9 s on a four-person mix); each batch over 20 minutes needs the owner's approval with audio minutes and expected wall time stated first. A rough budget (to be restated per batch): 30-mix dev tuning about 25 minutes, one held-out 30-mix about 25 minutes, 300-segment guard about 3.7 hours.

## 7. What stays unsolved

- **Fused clusters** where the diarizer puts two voices in one cluster are only recoverable by candidate B, which may not pass the guard.
- **Voices close in embedding space** (slice 2: cosine 0.41 to 0.82 to the owner) remain close even with an enrolled owner. A guest who sounds like the owner can still be "You"; that error is silent. The plan counts and reports it; a better embedding model is a separate, larger change that also touches the meeting track.
- **Microphone, room or health change** can move the owner's voice away from the enrolled vector, which would show as extra voices or unmatched owner speech. Re-enrolment is the remedy, not automatic.
- **Shared machines and several owners.** One self voice per profile of the app; a second person using the same account is a guest.
- **Guest identity.** Guests on the mic track stay unnamed (`Speaker N`, `Speaker ?`); voice profiles for guests remain off per the parent plan.
- **Boundary errors, live pass, overlapped speech** are unchanged and not addressed here.
- **Mac heat** is not affected by matching, but enrolment and the re-scoring candidate add small bursts that are not yet measured on the Mac.

## 8. Slices

1. **Offline evaluation** of section 2 on cached embeddings: no app code. Uses the existing harness and the fresh data. This gates everything below.
2. **Contract approval** (owner), then `APPROVALS.md` row, then backend self-voice store and handlers behind a disabled flag, enrolment API, mock backend parity.
3. **Decision rule** in the final pass behind `MIC_SEPARATION` and a self-voice flag.
4. **Settings UI** enrolment screen.
5. **Live pass** uses the self voice only when slice 3 of the parent plan has shipped.

Slice 1 is the only part that needs no owner approval beyond this plan; slices 2 to 5 need the contract approval (slice 5, the live pass, also depends on slice 2 and on the parent plan's slice 3), and none enable anything by default without the owner's decision on the numbers.

## Decisions needed from the owner

1. Is enrolment (option A) acceptable as the way to establish "You", including the consent line and the local-only vector?
2. Approve the contract additions in section 5 in principle (names are proposals), or prefer folding them into one setting.
3. Are the section 6 targets right, in particular the 95% "You is the owner" and the 10% silent wrong-You ceilings, and is a silent wrong "You" for a very similar guest voice acceptable as a known limit?
4. Download approval for the additional AMI headset channels (about 1.5 to 2 GB, official mirror, retried at most hourly), and the duration approvals per batch as described.
