# Final transcript in 10-minute pieces: accuracy and timing

**Question:** can the final pass transcribe a track in pieces of about 10 minutes, saving each, without losing accuracy? Today a stopped pass repeats the whole step it was in (PR #781).

**Result:** yes for accuracy. Word error rate was 19.16% whole and 19.19% in pieces. No app code changed.

## Method

- Three public AMI meetings (headset mix): ES2004b, IS1009b, TS3003b, about 110 minutes of audio.
- `transcribeWholeFile` from `packages/transcription/src/whisper.ts` at `7b24c9e`, so the same arguments and punctuation retry as the app. whisper.cpp `284029c`, `large-v3-turbo-q5_0`, Silero VAD 6.2.0, 4 CPU threads, cloud container.
- Cut rule: the middle of the longest pause found between 8 and 12 minutes after the previous cut, while more than 12 minutes remain. Pauses chosen ranged from 1.8 to 47 seconds.
- Scored with `scripts/eval/score_ami_wer.py`. "Near cuts" counts only the 30 seconds each side of a cut.

## Word errors

| Meeting                                      | Whole  | Pieces |
| -------------------------------------------- | ------ | ------ |
| ES2004b                                      | 21.05% | 19.98% |
| IS1009b                                      | 18.36% | 18.98% |
| TS3003b                                      | 17.45% | 18.32% |
| All three (16,788 reference words)           | 19.16% | 19.19% |
| All three, near cuts (1,214 reference words) | 25.45% | 23.15% |

## Time

| Meeting   | Whole (s) | Pieces (s) |
| --------- | --------- | ---------- |
| ES2004b   | 2178      | 2147       |
| IS1009b   | 1585      | 2071       |
| TS3003b   | 1883      | 2761       |
| All three | 5646      | 6979       |

Pieces took 24% longer in total. The likely reason is that the punctuation retry is decided per file, so single pieces get decoded twice; retries were not logged, so this is not confirmed. TS3003b had 103 sentence endings whole and 320 in pieces. The timings come from a shared cloud machine and say nothing about the owner's PCs.

## Limits

- One mixed track per meeting. The app transcribes the microphone and meeting tracks separately.
- Each variant ran once, on three meetings.
- Speaker detection was not run. It needs the whole meeting and would stay a single step.
- Stop and resume was not tested; there is no product code yet.
