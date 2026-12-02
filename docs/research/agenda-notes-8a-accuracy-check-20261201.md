# 8a accuracy check: held-out invented pilot

**2026-12-01 | Base `8a518c5` | Invented data and public AMI annotations only | STOP.** This is a dev-only evaluation note. No private recordings were used and no private campaign was started.

## Prior evidence carried forward

- The N2 stage-1 audit manually read all 17 refused claims: **17/17 matched the cited evidence meaning**, but they were near-copies rather than paraphrases. These were historical, tuned seeds 19–30; they are not held out.
- The model-free scorer report found that the frozen `0.50/0.50` weight could not separate all 24 intended historical matches from 360 wrong role/line/amount pairs. A cosine-only candidate at `tau 0.71` credited 24/24 intended pairs and 0/360 wrong pairs, but it was selected on those same pairs. The existing general-suite held-out paraphrase result was 8/10; defaults remain unchanged.
- Historical Qwen 14B results on reused seeds were original-scored decision recall 7/36 (19%), line-corrected recall 24/36 (67%), and hallucination 18/180 (10%). The corrected score checks cited line, kind, verdict and values; it does not establish claim meaning. The 7B historical run was 7/36 with 28% hallucination.

## New held-out baseline

Seeds **31–32** were generated after the prior tuning work and were not used to choose the scorer. One two-pass run used the current 50-line windows / 5-line overlap, local **Qwen3 14B Q4_K_M**, `tau 0.79`, and the offline trigram scorer. It completed in **674 seconds**. Counts are pooled across 2 invented meetings and 6 gold decisions.

| Measure | Result |
| --- | ---: |
| Pass 1 candidates covering decisions | 6/6 |
| Kept as decisions with an OK verification | 6/6 |
| Original scorer decision recall | 2/6 (33%) |
| Evidence-line corrected decision recall | 6/6 (100%) |
| Valid citations | 50/50 |
| Hallucination | 5/50 (10%) |

The corrected recall remains a lenient diagnostic, not a semantic accuracy score. The sample is only two meetings. No smaller-window or prompt variant was run, so no pass-1 improvement is claimed. A 7B GGUF was not present; the installed 9B was not substituted. The actual one-run output is stored outside Git and is invented-only.

## AMI located decision references

The public AMI manual decision annotations and their word files are accessible. A count-only audit checked four meetings: **ES2002a (3 decisions / 36 word pointers), ES2002d (8 / 67), ES2006a (1 / 1), and ES2006c (16 / 249)**. All **28/28 decisions** had at least one pointer, and all **353/353 pointer endpoints** resolved to annotated words. These provide located word-level references for future scoring; no transcript text is reproduced here. The current AMI comparison still uses abstract summaries as its reference, so its prior 0/9 decision figure is not a valid accuracy measure.

## Gate decision: STOP

On the two-meeting held-out baseline, the corrected diagnostic numerically meets the 60% recall / under-15% hallucination stop rule (100% / 10%). **Do not treat this as a GO**: the evidence-line correction does not establish meaning, the sample is too small, and the 10% hallucination rate misses the product bar of 5%. Historical original scoring misses both the 80% / 5% product bars. No 7B result, pass-1 variant comparison, or valid AMI decision-accuracy score is available. The accuracy gate remains **STOP**, and no private-meeting campaign is authorized by this result.

A second two-meeting model configuration was not run: this baseline took 674 seconds, and another full paired configuration would put the planned comparison beyond the 20-minute total test limit without separate approval. Keep seeds 31–32 as held-out evidence; select any future pass-1 variant using tuning seeds and evaluate it once on fresh held-out seeds.

## Owner decisions before 8b

1. If results remain below the 80% / 5% product bars, is a cited, user-accepted, clearly labelled draft acceptable?
2. Approve or reject the proposed contract design in the task brief.
3. Approve or reject a private held-out campaign on the owner's recordings, including duration and models.
4. Choose the local model to ship, considering model size, speed, and hardware floor.

No decision above is made by this note.
