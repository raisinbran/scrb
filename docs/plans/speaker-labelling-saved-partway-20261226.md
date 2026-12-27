# Speaker labelling saved partway: plan

**Status:** closed for V1. The accuracy test of option A failed (section 5), and the owner chose to leave the first step of speaker labelling as it is (2026-12-26). Nothing in sections 2 and 3 is built. An independent review of this document is still pending.

## 1. What an interruption costs

Speaker labelling has two steps:

1. **Who speaks when.** The speaker tool takes the whole meeting, makes a voice print for every short window, then groups all of them. It hands back nothing until it ends.
2. **Voice prints of the stretches found**, at most 200 for each voice.

|                       | Before    | Now (the PR that adds this plan) |
| --------------------- | --------- | -------------------------------- |
| Interrupted in step 1 | all of it | all of step 1                    |
| Interrupted in step 2 | all of it | step 2 only                      |

Both steps together took 3 h 21 min for an 8-hour meeting on BCH-W10 at 2 threads ([Gate 8, section 15](../gates/gate-8-drift-diagnosis-and-rerun-20261125.md)). The split was not timed there. On a 17.5-minute clip, step 1 was 326 s of 363 s, or 90% (research in PR #810). So an 8-hour meeting could still lose **about 3 hours** at 2 threads (estimate). The Balanced setting has used 4 threads since PR #811, which was 1.75 times as fast on that clip, so the loss is now **up to about 1 h 45 min** (estimate). Only step 1 is worth more work.

## 2. Ways to save step 1 partway

### A. Label the meeting in half-hour pieces, then join the voices (tested, failed)

Cut at detected pauses, as speech to text already does. Run the speaker tool on each piece and save each result. The app already joins voice groups that sound alike (`relabelClusters`), so the same person in different pieces should become one speaker again.

- **An interruption costs** about 13 minutes for an 8-hour meeting at the speed above (estimate: 201 minutes over 16 pieces).
- **Size:** about 200 to 300 changed lines with tests. No change to the speaker tool.
- **Side effect:** less memory. The grouping step stores one number for every pair of voice prints, so it grows with the square of the length (read in the sherpa-onnx source, not measured).
- **Risk:** labels can change. The rules for short speakers (10 s and 30 s of speech) look at each voice group. Someone who speaks 40 s in the whole meeting may have under 10 s in each piece and be given to somebody else. Similar voices may also join wrongly. This needs the accuracy test in section 3.

### B. Change the speaker tool to save its voice prints

The windows' voice prints do not depend on each other, so saved ones can be reused before grouping. Labels should be identical by design.

- **An interruption costs** a few minutes, plus repeating the search for speech, whose share is not measured.
- **Size:** large. The sherpa-onnx interface offers no such hook, so its source has to be changed. Windows today uses a ready-made, pinned sherpa-onnx download; it would need its own build, as the Mac already has. Estimate: 400 to 700 lines plus build and packaging work on both systems.
- **Risk:** results have moved between onnxruntime builds before (`relabelClusters` comment), so the new Windows build must be shown to give byte-identical labels.

### C. Leave it (chosen for V1)

An 8-hour meeting interrupted in step 1 repeats that step (section 1). The recording and the speech to text stay saved.

## 3. Accuracy test for A

Written before the test ran, and kept as it was.

- **Data:** the 16 public AMI test meetings used for [Gate 4](../gates/gate-4-speaker-scoring-20261130.md) (9.4 hours). Most are shorter than an hour, so the four meetings of each series, which have the same people, are also joined into four recordings of roughly 2 hours.
- **Compare:** the four long recordings labelled whole, against half-hour pieces. The 16 single meetings are also run with 10-minute pieces, to make short speakers a harder case.
- **Score:** the Gate 4 rules (`scripts/eval/score_der.py`).
- **Pass:** total error rises by at most 0.5 points, no recording gets more than 2 points worse, and the number of speakers found is wrong in no more recordings than before.
- **If short speakers are the only failure:** join voices across pieces before applying the 10 s and 30 s rules, and test once more. If that also fails, A is dropped and the choice is B or C.
- **Where:** in the cloud, with none of the owner's PCs or recordings. Gate 4 took about 90 minutes for one pass over these meetings, so expect about 6 hours for the four passes (estimate).

Not covered by this test: real 8-hour meetings, which have no reference labels, and more than four or five speakers.

## 4. Owner's decision

Leave it for V1 (C), 2026-12-26, after seeing the results below. B stays possible later. A needs a new test first, with quiet speakers in half-hour pieces.

## 5. Results of the test

**Failed.** One 32-minute meeting (m05) got 5.85 points worse in 10-minute pieces; the limit was 2. Its quietest person, with 118 s of scored speech, was given to other speakers in full. The follow-up, joining voices across pieces before the short-speaker rules, gave the same result there.

| Set                                 | Limit                                    | Whole   | Pieces    | Follow-up |
| ----------------------------------- | ---------------------------------------- | ------- | --------- | --------- |
| 4 long recordings, half-hour pieces | total error at most +0.5                 | 13.96%  | 13.77%    | 13.41%    |
|                                     | worst recording at most +2               |         | +1.04     | -0.20     |
|                                     | wrong speaker count, no more than before | 3 of 4  | 2 of 4    | 1 of 4    |
| 16 meetings, 10-minute pieces       | total error at most +0.5                 | 13.47%  | 13.38%    | 13.50%    |
|                                     | worst recording at most +2               |         | **+5.85** | **+5.85** |
|                                     | wrong speaker count, no more than before | 4 of 16 | 3 of 16   | 4 of 16   |

Half-hour pieces, the length the app would have used, met every limit. But everyone in the four long recordings has at least 8 minutes of scored speech, so those runs say nothing about a quiet person.

**How it was run.** `scripts/research/pieces/run.py` and `label.mts`, on GitHub's hosted Linux machines (runs 52049251091 and 52056596932): app code from main at `1ce79d0c`, 4 threads, sherpa-onnx 2.0.1 from PyPI, the pinned models, and recordings from `scripts/research/gate4/extract_hf_ami.py`. Pauses come from the app's detector; the half-hour cuts use the app's cut rule with its 8 to 12 minutes stretched to 24 to 36. The follow-up was written before any score was seen. Each variant ran once.

**Checks on the test.** The 16 whole-meeting scores total 13.47%, against 13.4% at Gate 4. The speaker tool's peak memory on the longest recording (2.5 hours) was 4034 MB whole and 1451 MB in pieces. Labelling time was about the same.

**Not covered:** 8-hour meetings, more than four people, Windows and Mac.

Error in percent for each recording. L0 to L3 are the four series joined end to end.

| Recording | Minutes | Pieces | Whole | In pieces | Follow-up | Speakers found (whole / pieces / follow-up) |
| --------- | ------- | ------ | ----- | --------- | --------- | ------------------------------------------- |
| L0        | 110.9   | 4      | 10.05 | 8.54      | 8.90      | 6 / 5 / 6 of 4                              |
| L1        | 132.5   | 5      | 10.88 | 10.15     | 10.15     | 5 / 4 / 4 of 4                              |
| L2        | 148.4   | 5      | 10.70 | 10.50     | 10.50     | 4 / 4 / 4 of 4                              |
| L3        | 151.9   | 6      | 21.00 | 22.04     | 20.69     | 5 / 6 / 4 of 4                              |
| m00       | 14.0    | 2      | 13.39 | 13.29     | 13.29     | 4 / 4 / 4 of 4                              |
| m01       | 17.5    | 2      | 15.41 | 16.13     | 16.13     | 4 / 4 / 4 of 4                              |
| m02       | 25.1    | 3      | 14.02 | 13.03     | 13.08     | 2 / 3 / 3 of 4                              |
| m03       | 29.8    | 3      | 19.44 | 18.29     | 18.29     | 5 / 4 / 4 of 4                              |
| m04       | 30.3    | 3      | 5.40  | 6.17      | 6.17      | 4 / 5 / 5 of 4                              |
| m05       | 32.4    | 4      | 11.66 | 17.51     | 17.51     | 4 / 3 / 3 of 4                              |
| m06       | 34.2    | 4      | 6.91  | 6.52      | 8.31      | 4 / 4 / 5 of 4                              |
| m07       | 35.7    | 4      | 22.57 | 19.85     | 19.85     | 5 / 4 / 4 of 4                              |
| m08       | 36.8    | 4      | 7.16  | 7.31      | 7.31      | 4 / 4 / 4 of 4                              |
| m09       | 36.8    | 4      | 25.73 | 25.10     | 25.14     | 4 / 4 / 4 of 4                              |
| m10       | 37.0    | 4      | 15.33 | 13.56     | 13.56     | 5 / 4 / 4 of 4                              |
| m11       | 42.8    | 4      | 8.81  | 8.88      | 8.88      | 4 / 4 / 4 of 4                              |
| m12       | 38.9    | 4      | 6.68  | 6.94      | 6.94      | 4 / 4 / 4 of 4                              |
| m13       | 39.1    | 5      | 8.26  | 8.88      | 8.88      | 4 / 4 / 4 of 4                              |
| m14       | 43.6    | 5      | 16.01 | 16.40     | 16.40     | 4 / 4 / 4 of 4                              |
| m15       | 49.5    | 5      | 15.88 | 15.07     | 15.07     | 3 / 3 / 3 of 3                              |
