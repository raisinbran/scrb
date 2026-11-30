# Gate 6 fresh-set control: hand check of the 37 unmatched items (2026-11-30)

**Provisional, agent-judged, not a gate figure until the owner decides.** Numbers only; no transcript or reference text. No model run. Follows [the control results](gate6-fresh-control-results-20261130.md).

## Method

For each of the 37 reference items the 50% word-overlap rule did not match, the reader read the three best-overlapping output items from control run 1 (identical to run 2) and judged whether the output states the same decision or action in different words. Three labels: **covered** (matcher miss, same point), **partial** (only part of the point is stated), **omitted** (model miss, or the output says something different or stale).

Caveat: one reader, the same agent that drafted the reference, so this is not independent. With 514 output items for 100 reference items, a lenient "covered" call is easy to make. It also looks only at the top three candidates by word overlap; an item whose only match ranks lower would be called omitted. A second reader should spot-check before the figures are used for the gate.

## Split

| Meeting   | Unmatched | Covered | Partial | Omitted | Recall as scored |       Recall corrected (covered only) |
| --------- | --------: | ------: | ------: | ------: | ---------------: | ------------------------------------: |
| ES2013d   |         4 |       3 |       0 |       1 |             8/12 |                                 11/12 |
| ES2014d   |         2 |       0 |       0 |       2 |             8/10 |                                  8/10 |
| IS1003d   |         5 |       4 |       0 |       1 |             6/11 |                                 10/11 |
| IS1007d   |         6 |       1 |       2 |       3 |             4/10 |                                  5/10 |
| ES2006c   |         7 |       4 |       1 |       2 |             9/16 |                                 13/16 |
| ES2009c   |         6 |       5 |       1 |       0 |             8/14 |                                 13/14 |
| TS3007c   |         2 |       1 |       0 |       1 |            10/12 |                                 11/12 |
| TS3011c   |         5 |       3 |       0 |       2 |            10/15 |                                 13/15 |
| **Total** |    **37** |  **21** |   **4** |  **12** |       **63/100** | **84/100 (88/100 if partials count)** |

## What it says

- **Most misses are the scorer.** 21 of 37 (57%) are matcher misses: the output states the point in different words, usually under 50% word overlap because the reference is a longer sentence than the output's. So, on this reader's labels, the matcher may understate recall by up to about 21 points; provisional agent-judged recall is 84% (88% if partials count). That is not a gate figure: the labels are not independent and not owner-checked, and the bar is judged only on labels the owner accepts.
- **Model misses are 12 items (12% of the set), partial 4.** Two of the omissions are the output stating the opposite or an older version of what the meeting settled (a later change not applied). The rest are details never extracted: colour, charger and battery details, a chip choice tied to the display, and follow-up tasks.
- **Where the model is weak:** IS1007d (5/10 even after correction; heavy overlapped speech, least reliable reference) holds 3 of the 12 omissions plus 2 partials; ES2014d has 2 omissions of 2 unmatched.
- **Implication for the plan:** the 4-point improvement bar on the raw matcher is mostly measuring wording, not extraction. Before comparing arms, the plan's bar would be restated as items on this 100-item set under an agreed hand-judged mapping instead of the matcher (the unit changes; see the plan), and per-item labels stay outside git.
- Precision is unchanged by this check and remains the larger open problem (514 output items for 100 reference items).
