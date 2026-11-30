# Gate 4 speaker accuracy: first scoring against the targets (2026-11-30)

**Verdict: the speaker-error target is met in this measurement (13.4% pooled, target 25% or less) and the wrong automatic voice-name matches (1 of 64, 1.6%, target under 2%) is provisionally met, but the sample is too small to be firm. The gate is not closed. Not owner-approved.** The other Gate 4 items (undo, banner on each new recording, imports leave profiles alone) were measured afterwards: see [gate-4-undo-banner-imports-20261130.md](gate-4-undo-banner-imports-20261130.md).

Numbers only. AMI public data only; no owner recordings. Run in the cloud, no local machine.

## Targets (Development Plan, quality targets)

| Measure                          | Target                            |
| -------------------------------- | --------------------------------- |
| Speaker diarization (final)      | error about 25% or less on AMI    |
| Wrong automatic voice-name match | under 2%; below the line, suggest |

## What was run

- **Data:** the 16 standard AMI test meetings (4 series of 4), 9.4 hours, headset mix, from the Hugging Face dataset `diarizers-community/ami` (`ihm`, test split, CC BY 4.0), with its reference speaker segments. The AMI site itself resets every cloud connection, so this mirror was used. The dataset carries no meeting names; the four series are told apart by speaker set, and meetings are numbered by length (m00 to m15).
- **Pipeline:** the shipped final-pass speaker code on the single mixed track: `ami_speaker_dump.mts` (sherpa pyannote segmentation 3.0 plus ERes2Net embeddings, threshold 1.0) then `decideSpeakers` with default relabel settings (`RELABEL_DEFAULTS`: merge line 0.70, short-speaker floor 10 s at 0.4). No tuning was done. Nothing was run on the owner's dev mixes or held-out set.
- **Scoring:** `scripts/eval/score_der.py` rules (10 ms frames, overlap counted, 0.25 s collar, best one-to-one speaker mapping), applied by `scripts/research/gate4/score_der_dir.py`.
- **Time:** 16 meetings, about 90 minutes of cloud time on 4 cores (owner approved the over-20-minute run on the decision card, 2026-11-30 01:32 UTC).

## Speaker error

Pooled over all scored time: **13.4%** (missed speech 7.5%, false alarm 2.4%, wrong speaker 3.5%). Mean of the 16 meetings: **13.2%**. Target 25% or less: met.

| Meeting | Scored speech (s) | Speakers found (of 4) | Error % | Missed % | False alarm % | Wrong speaker % |
| ------- | ----------------: | --------------------: | ------: | -------: | ------------: | --------------: |
| m00     |               514 |                     4 |    13.4 |      6.3 |           3.0 |             4.2 |
| m01     |               664 |                     4 |    15.4 |     10.6 |           2.2 |             2.5 |
| m02     |               854 |                     3 |    12.9 |      9.5 |           1.5 |             1.9 |
| m03     |              1420 |                     5 |    19.4 |     10.6 |           3.0 |             5.9 |
| m04     |              1354 |                     4 |     5.4 |      2.4 |           1.4 |             1.6 |
| m05     |              1306 |                     4 |    11.7 |      5.1 |           3.1 |             3.5 |
| m06     |              1585 |                     4 |     6.9 |      4.2 |           0.8 |             2.0 |
| m07     |              1733 |                     5 |    22.6 |     10.3 |           2.9 |             9.4 |
| m08     |              1531 |                     4 |     7.3 |      2.3 |           4.2 |             0.8 |
| m09     |              1899 |                     4 |    25.7 |     14.6 |           2.6 |             8.5 |
| m10     |              1451 |                     5 |    15.3 |      7.2 |           3.1 |             5.0 |
| m11     |              1621 |                     4 |     8.8 |      5.5 |           2.5 |             0.8 |
| m12     |              1772 |                     4 |     6.7 |      3.1 |           2.6 |             1.0 |
| m13     |              1776 |                     4 |     8.3 |      4.7 |           2.4 |             1.2 |
| m14     |              1522 |                     4 |    15.0 |      8.9 |           2.9 |             3.2 |
| m15     |              2624 |                     3 |    15.9 |     12.3 |           1.0 |             2.6 |

(m15 has only 3 reference speakers. "Scored speech" counts speech seconds outside the collars, summed per speaker, so it is shorter than the 9.4 hours of audio.) One meeting (m09) is over 25%, at 25.7%; two others sit between 19% and 23% (m03, m07). Missed speech is the largest part of the error (7.5 of 13.4 points), which matches the earlier finding that most misses are overlapped speech. Speaker count was exact in 12 of 16 meetings (m15 against its 3 reference speakers); three meetings (m03, m07, m10) had one extra speaker and one (m02) missed a speaker.

## Wrong automatic voice-name matches

`matchVoices` with the shipped policy (auto at 0.60 or more, profile needs 8 or more embedded segments and a name) on the saved voice vectors. Each of the 64 final speakers across the 16 meetings was matched against profiles built from every speaker of every other meeting, named by the true person. No new audio inference.

| Test                                                 | Voices | Auto-assigned | Wrong auto |
| ---------------------------------------------------- | -----: | ------------: | ---------: |
| Cross-session (same people appear in other meetings) |     64 |            64 |   1 (1.6%) |
| Same, only speakers whose cluster is 90%+ one person |     58 |            58 |          0 |
| Strangers (own series left out of the pool)          |     64 |             0 |          0 |

- The one wrong auto match is an **extra cluster** (m07, a split of one real speaker, 74% pure) assigned to a speaker in another meeting whose own cluster is only 70% one person. So it comes from a polluted cluster, not a clean voice pair.
- With strangers only, no voice reached the auto line (0 of 64). 32 were offered as suggestions, all of them wrong, which is allowed by the plan (suggest only, user confirms).
- **Weak points:** 64 voices, 16 real people, one wrong. 1.6% is under 2%, but the upper bound of a 95% interval is about 8%; this does not prove "under 2%". Profiles here are one meeting each, not grown over many meetings, and every meeting is clean headset audio.

## What this does not show

- **Reference labels differ** from the AMI manual annotations (version 1.6.2) that earlier Scribe notes used. Earlier IS1009a and TS3003a figures (15.3%, 23.4% on the first 18 minutes) are the same order but not directly comparable; m00 (806 s, the one 13-minute meeting) scores 13.4% here.
- **Embedding model file.** The first full run used the file served by the GitHub release (39,593,762 bytes, SHA-256 `f1ee61be...`), which differs from the pinned file (`scripts/model-digests.json`, `third_party/MANIFEST.md`: 39,593,761 bytes, `1a331345...`); upstream evidently re-exported it after the pin. The pinned file was found on a public Hugging Face mirror (`onemira/eres2net-base-3dspeaker-onnx`, hash and size match the pin exactly). Three meetings (m00, m07, m09; 5,156 s, about 14 minutes) were rerun on the pinned file: **speaker counts, segment counts and every error figure came out identical to the first run** (13.4%, 22.6%, 25.7%). Under the agreed rule the full 90-minute repeat was therefore not run. The segmentation archive matched its pin. The sidecar was built on Linux x64 against sherpa-onnx 2.0.1 (the Mac build uses a pinned commit), so a Mac check remains useful.
- **Overlap with earlier tuning:** four of these meetings were used to choose the short-speaker rule in `ami-short-speaker-sweep-20261114.md`. The dataset hides names, so they cannot be excluded; that rule moved mean error by under 1 point.
- **Clean headset mix, not real calls,** and the single mixed track only: no mic track, echo rules or loudness-split path. Real two-track Teams calls (Gate 8 B0 runs) are separate evidence.
- Meeting identity (series) is inferred from speaker names.

## Reproduce

```
python -I scripts/research/gate4/extract_hf_ami.py <parquet_dir> <work>
SCRB_BIN=... SCRB_MODELS=... npx tsx scripts/research/ami_speaker_dump.mts <work>/wav/mNN.wav 100000 <work>/dump/mNN.json <tmp>.wav
npx tsx scripts/research/gate4/decide.mts <work>/dump <work>/hyp
python -I scripts/research/gate4/score_der_dir.py <work>/ref <work>/hyp
python -I scripts/research/gate4/map_speakers.py <work>/ref <work>/hyp
npx tsx scripts/research/gate4/match.mts <work>/hyp
```

## Suggested next steps (owner decides)

1. Rerun m09 and m07 (the two worst) with the pinned embedding model to confirm the verdict does not hinge on the model file.
2. Gather more profile-match evidence (more people, profiles grown over several meetings) before calling the 2% target met.
3. Ask the owner to approve Gate 4 as PASS-with-evidence for the accuracy and wrong-match targets, or hold it for step 2; the undo, banner and import items are covered in the follow-up note above.
