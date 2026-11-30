# Gate 6 fresh-set recall reference: drafted (2026-11-30)

**Draft, not yet owner-checked. No model was run.** Numbers only; no transcript or reference text. This is step 1 of the [recall plan](../plans/gate6-recall-next-approach-20261130.md) (option 1b): a hand-judged recall reference for 8 AMI meetings never used for tuning.

## Meetings

Four final-design (d-series) meetings and four earlier ones, all from the AMI public corpus. None of IS1004d, ES2015c, TS3005b, ES2016b, ES2008b or IS1009d is included, and ES2012c was not reused.

| Meeting | Series | Items | Decisions | Actions | Firm |
| ------- | ------ | ----: | --------: | ------: | ---: |
| ES2013d | final  |    13 |         9 |       4 |    8 |
| ES2014d | final  |    13 |        11 |       2 |    7 |
| IS1003d | final  |    12 |        10 |       2 |    6 |
| IS1007d | final  |    10 |         8 |       2 |    3 |
| ES2006c | middle |    16 |        11 |       5 |   11 |
| ES2009c | middle |    14 |         9 |       5 |    9 |
| TS3007c | middle |    15 |        11 |       4 |   10 |
| TS3011c | middle |    15 |         9 |       6 |    8 |
| Total   |        |   108 |        81 |      27 |   69 |

## Method

1. Fixtures were built with `scripts/eval/prepare_ami_summary.py` from the local AMI annotations, then rewritten with LF line endings. Each transcript was checked to be non-empty (917 to 2,125 lines each, none with a carriage return).
2. For each meeting, the drafting agent read the transcript and wrote the decisions the group settled and the actions someone took on, each with a timestamp and a short paraphrase. Transcripts were read in full for ES2013d, ES2014d and the first 17 minutes of IS1003d. For the other meetings only lines over 40 characters were read, which drops overlapped fragments; this can miss a short agreement.
3. Each item is marked **firm** (clearly settled or assigned) or not firm (leaning, or agreed only by implication). Open points that were discussed and left undecided are listed separately and are not counted.
4. The AMI abstractive annotations were not used as the reference. They hold 1 to 10 decisions per meeting and were ignored while judging, so this set measures recall against what the meeting actually settled rather than against the annotators' summaries.

## Caveats

- The reference is one reader's judgement, drafted in one pass. An owner spot-check of a few items is the only validation so far.
- IS1003d and IS1007d are the two least reliable: both have heavy overlapped speech and non-native phrasing, so timestamps are approximate.
- Speaker roles are ambiguous in several transcripts, so some actions name a role rather than a person.
- Item counts are close to the plan's target of about 100 reference items in all (108 in the first draft, 100 after the fixes).

## Where the files are

Fixtures and the per-meeting reference files (`<meeting>.recall-ref.json`) are outside git in a local folder on the Regiurn machine.

## Later correction (same day)

The tables above are the first draft: 108 items, 69 firm. Five owner-approved fixes then cut it to **100 items, 62 firm** (ES2013d 13 to 12, ES2014d 13 to 10, IS1003d 12 to 11, TS3007c 15 to 12; other meetings unchanged). The later notes use 100 and 62. The per-meeting rows above are not updated.
