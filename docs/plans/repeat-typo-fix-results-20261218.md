# Repeat-typo fix: public-data re-score result (2026-12-18)

**Verdict: PASS on the three safety bars. Recall is unproven.** Numbers only. AMI public data only, no owner recordings. Run on Regiurn (Windows) with the guard from the merged vocabulary-guard fix and the widened large control from the plan.

## Setup

- Saved hint-off decodes: 13 AMI meetings. 5 target meetings in 3 series (ES2004c, ES2004d, IS1009c, IS1009d, TS3003c); 19 learned forms; 447 real mismatch forms learned for the control.
- Guard word list: SCOWL level 70, English plus American, from npm `wordlist-english` 1.2.1 (MIT-style licence), 111,630 words, one per line. SHA-256 of the npm tarball `478eb732b831172d8212d26628fab33df08585b821fcfffa871760e060c76432`; SHA-256 of the one-word-per-line text file `21bae9874170ab855b938b4d0cf45026bf44707737bb63586a68f5651387b3a2`. Not committed. Phrase list: 160 everyday phrases, local.
- Commands: `repeat_typo_eval.py learn`, `repeat_typo_apply.mts`, `repeat_typo_eval.py score` (about 35 minutes for scoring).

## Result

| Bar                   | Result                                                                   |
| --------------------- | ------------------------------------------------------------------------ |
| Zero false fixes      | PASS: 0 in the 5 targets, 0 in every control arm                         |
| WER not higher        | PASS: unchanged in every meeting                                         |
| Every arm under 50 ms | PASS: 32.8 ms at most                                                    |
| Large control size    | 1,146 to 1,308 real mappings per target (1,000 needed), no coverage gaps |

## Caveat

The matcher made **0 automatic fixes** (587 suggestions), and recall was 0 of 1. The run shows the guard does no harm; it does not show that any automatic fix is made correctly.

## How the guard got here

- Run 1, letters-only word list: 1,184 false control fixes (contractions and the number 40).
- Run 2, plus contractions and digits: 38 false control fixes (an unlisted compound, acronyms, an interjection).
- Run 3, SCOWL list with the guard fix: 0.
