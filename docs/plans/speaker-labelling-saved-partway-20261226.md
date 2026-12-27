# Speaker labelling saved partway: plan

**Status:** waiting for the owner's choice (section 4). Nothing in sections 2 and 3 is built. An independent review of this plan is still pending.

## 1. What an interruption costs

Speaker labelling has two steps:

1. **Who speaks when.** The speaker tool takes the whole meeting, makes a voice print for every short window, then groups all of them. It hands back nothing until it ends.
2. **Voice prints of the stretches found**, at most 200 for each voice.

|                       | Before    | Now (the PR that adds this plan) |
| --------------------- | --------- | -------------------------------- |
| Interrupted in step 1 | all of it | all of step 1                    |
| Interrupted in step 2 | all of it | step 2 only                      |

Both steps together took 3 h 21 min for an 8-hour meeting on BCH-W10 at 2 threads ([Gate 8, section 15](../gates/gate-8-drift-diagnosis-and-rerun-20261125.md)). The split was not timed there. On a 17.5-minute clip, step 1 was 326 s of 363 s, or 90% (research in PR #810). So an 8-hour meeting can still lose **about 3 hours** (estimate). Only step 1 is worth more work.

## 2. Ways to save step 1 partway

### A. Label the meeting in half-hour pieces, then join the voices (recommended to test)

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

### C. Leave it

An interrupted 8-hour meeting may repeat about 3 hours of speaker labelling. Speech to text stays saved. More threads (PR #811) would shorten the repeat.

## 3. Accuracy test for A

- **Data:** the 16 public AMI test meetings used for [Gate 4](../gates/gate-4-speaker-scoring-20261130.md) (9.4 hours). Most are shorter than an hour, so the four meetings of each series, which have the same people, are also joined into four recordings of roughly 2 hours.
- **Compare:** the four long recordings labelled whole, against half-hour pieces. The 16 single meetings are also run with 10-minute pieces, to make short speakers a harder case.
- **Score:** the Gate 4 rules (`scripts/eval/score_der.py`).
- **Pass:** total error rises by at most 0.5 points, no recording gets more than 2 points worse, and the number of speakers found is wrong in no more recordings than before.
- **If short speakers are the only failure:** join voices across pieces before applying the 10 s and 30 s rules, and test once more. If that also fails, A is dropped and the choice is B or C.
- **Where:** in the cloud, with none of the owner's PCs or recordings. Gate 4 took about 90 minutes for one pass over these meetings, so expect about 6 hours for the four passes (estimate).

Not covered by this test: real 8-hour meetings, which have no reference labels, and more than four or five speakers.

## 4. Decision for the owner

Run the test in section 3? A pass leads to a separate PR for A, with the results in it. No app code is written before that.
