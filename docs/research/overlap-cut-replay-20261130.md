# AMI overlap-cut replay and export check — 2026-11-30

## Method

Used the public AMI manual 1.6.2 word annotations fetched by `scripts/dev-assets.sh ami`, from the `ann/words` directory. No audio was read and no speech or language model ran. One participant's words were assigned to the mic track and the other three to the meeting track. The replay imports the production `buildTurns` and `cutTurns` functions; it does not copy the cut implementation. The eight meetings are the tuning and held-out set listed in `ami-short-speaker-sweep-20261114.md`. For EN2002d and ES2003c, the replay also ran with participant B on the mic track instead of A.

Rows show base turns before cutting and final rows after interjection and length-cap cutting. Interjection cuts are matched to boundaries in the production output. A candidate with a timed word boundary in the 3 s window but no matching output cut is counted as a piece-size skip. A candidate with no boundary in that window is a window skip. Other-track turns over 10 s are counted separately. Track-integrity cells show **lost / duplicated / reordered word counts** in meeting-track and mic-track order, respectively.

## Replay results

| Meeting / mic participant | Rows before | Rows after | Longest before (s) | Longest after (s) | Interjection cuts | Skipped: piece size | Skipped: >10 s | Skipped: window | Meeting lost/dup/reordered | Mic lost/dup/reordered |
| ------------------------- | ----------: | ---------: | -----------------: | ----------------: | ----------------: | ------------------: | -------------: | --------------: | -------------------------- | ---------------------- |
| EN2002d (A)               |       1,730 |      1,798 |               24.1 |              24.1 |                68 |                 160 |             12 |             100 | 0/0/17                     | 0/0/0                  |
| EN2002d (B)               |       1,346 |      1,464 |               49.1 |              24.3 |               118 |                 178 |             25 |             159 | 0/0/15                     | 0/0/0                  |
| ES2003c (A)               |         402 |        437 |              136.6 |              59.7 |                31 |                  17 |             12 |              19 | 0/0/0                      | 0/0/0                  |
| ES2003c (B)               |         357 |        414 |               81.2 |              59.7 |                53 |                  23 |             14 |              20 | 0/0/0                      | 0/0/0                  |
| ES2004a (A)               |         463 |        478 |               50.2 |              50.2 |                15 |                  29 |              2 |              17 | 0/0/0                      | 0/0/0                  |
| IS1009a (A)               |         237 |        289 |               31.5 |              25.9 |                52 |                  59 |              5 |              22 | 0/0/3                      | 0/0/0                  |
| ES2014b (A)               |         589 |        675 |              122.8 |              58.8 |                83 |                  53 |             15 |              43 | 0/0/0                      | 0/0/0                  |
| ES2015c (A)               |         691 |        775 |               99.7 |              58.7 |                83 |                 101 |             16 |              89 | 0/0/6                      | 0/0/0                  |
| ES2016c (A)               |         308 |        341 |              197.2 |              59.9 |                27 |                  19 |              4 |              12 | 0/0/0                      | 0/0/0                  |
| TS3003a (A)               |         228 |        274 |              132.1 |              59.3 |                44 |                  23 |              0 |              15 | 0/0/0                      | 0/0/0                  |

With participant A on the mic track, the eight meetings went from 4,648 base rows to 5,067 final rows. The 403 interjection cuts account for 403 added rows; the remaining 16 added rows came from the 60 s length cap. The longest final paragraph was at most 59.9 s. No word was lost or duplicated. The meeting-track output reordered 26 words across EN2002d, IS1009a and ES2015c; the mic-track order was preserved in all eight meetings.

The effect persisted with either tested mic participant: row count increased in both alternate runs. The counts changed with the track assignment: interjection cuts were 68 versus 118 in EN2002d and 31 versus 53 in ES2003c. This replay therefore shows the rule works with either choice, while its measured volume depends on which participant is assigned to the mic track.

## Export check

Used the ES2003c replay with participant A on the mic track. The export layout contained 437 utterance rows, including 57 adjacent same-speaker row pairs. HTML rendered all 437 utterance rows. DOCX rendered from that same layout. The PDF renderer passed the same 437-row HTML to its print callback; an Electron print backend was not invoked, so this check does not claim a PDF file was generated. WebVTT rendered 693 cues, with 303 adjacent same-speaker cue pairs. `packages/export` has no Markdown renderer, so Markdown export is unsupported by the existing package.

## Conclusion

The cut rule changed row order and volume on every meeting, and the length cap brought every final paragraph to 60 s or less. The minimum-piece guard skipped candidates, but the replay did not show a need to change the 2 s / 3 word, 10 s or 3 s thresholds. No replacement constant is proposed. The meeting-track reordering count is the main finding to review before treating output word order as exact; changing a threshold would not address that ordering behavior.
