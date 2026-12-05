# Agenda notes: rules-only note finder (Stage A, step 1)

Dev-only code in `packages/outline/eval/model-test/agenda-rules.ts`. No model was run, no app or contract change, no real transcript used.

## What it does

Splits each transcript line into sentences and labels a sentence as decision, action, date, caveat or open question using fixed cue patterns. Hedged, questioning and "not yet decided" sentences are never decisions. Every candidate is a verbatim sentence from one cited line, so its evidence exists by construction. Candidates are filed under the agenda item whose words best match the nearest lines. Not handled: a later decision replacing an earlier one, decisions spread over several lines, and anything phrased without a cue.

## Numbers (invented meetings, seeds 101 to 130, 215 lines each)

Line-based check: a reference fact counts as found when one unused candidate of its kind sits on its line and holds its value. This is not semantic recall.

| Kind     | Reference |         Found |
| -------- | --------: | ------------: |
| decision |        90 |            90 |
| action   |        60 |            60 |
| caveat   |        60 |            60 |
| question |        30 |            30 |
| date     |        60 |            30 |
| info     |        60 | not attempted |

Candidates matching no reference: 197, all labelled actions. They come from filler lines in the generator that state a vague first-person follow-up, so they are not clearly wrong, but they would be noise in real notes.

## How far to trust this

Very little. The generator and the cue patterns use the same everyday phrasing, so the 90 of 90 is largely circular and says nothing about real speech. The honest checks are the 21 hand-written sentences in the unit test (hedges, negations, suggestions, "not yet decided", conversational questions), which were written separately from the generator and all pass. Real conversation, speech-recognition errors and implicit decisions are untested. The public AMI set is needed for that and only Regiurn has its annotations.

## Next

Run the same candidates through the small local model as a selector and a separate verifier (step 2 of the plan), on invented meetings first.
