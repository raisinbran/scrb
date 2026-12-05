# Agenda notes: Qwen3.5-4B on the four fixed AMI meetings

One bounded run of the existing two-pass pipeline (candidate spans, classify, ground after re-anchoring) with a small local model on the public AMI meetings ES2006a, ES2002a, ES2006c and ES2002d (28 annotated decisions). No real recordings. Claim and evidence text stays in files outside git; this note has numbers only.

## Setup

W10 PC, RTX A3000 Laptop (6 GB). Qwen3.5-4B Q4_K_M (ggml-org, sha256 217002fa8008ef4fc6d548353a3aebef055a96e6ff8e0e2c0953ef8254a89c14), llama.cpp b13007 CUDA 12.4, `-c 8192 -ngl 99`, 127.0.0.1 only. Replies capped at 1536 tokens, thinking off. AMI manual annotations 1.6.2 (sha256 b56e5babb2496b8795deeeda7e71178d7fbc9963f94276cf2a3f4b56ebbc9f9d). Trigram embedder, tau 0.6 (the agenda-compare default). The earlier 14B reports quoted tau 0.79, so scorer settings are not identical. Window 50/5.

Speed: 49, 49, 106 and 196 seconds for the four meetings (about 400 s total, 400 to 1,601 lines each). Peak video memory 3.57 GB.

## Numbers

| Meeting | Gold decisions | Facts kept | Unsupported by scorer (strict) | Valid citations | Original-scorer recall | Span coverage |
| ------- | -------------: | ---------: | -----------------------------: | --------------: | ---------------------: | ------------: |
| ES2006a |              1 |         13 |                              1 |           13/13 |                    0/1 |           0/1 |
| ES2002a |              3 |         17 |                              6 |           17/17 |                    0/3 |           0/3 |
| ES2006c |             16 |         24 |                              3 |           24/24 |                   0/16 |          5/16 |
| ES2002d |              8 |         77 |                             12 |           77/77 |                    0/8 |           5/8 |
| Total   |             28 |        131 |                     22 (16.8%) |         131/131 |                   0/28 |         10/28 |

Span coverage means a kept decision, used once, whose cited lines cover a line the annotators linked to a decision. It is not semantic recall. The kind-agnostic row counts 24 of 131 unsupported (18.3%). The grounding check dropped nothing in any meeting. The two larger meetings had 3 errors across all calls (malformed replies, none retained).

Why original-scorer recall is 0: of the 10 kept decisions whose spans cover an annotated decision, 9 scored below the similarity bar against the annotators' raw speech text and 1 failed another scorer check. A trigram embedder is a weak way to compare a paraphrase with unpunctuated speech, so the 0 may understate quality, but it cannot be read as success either.

## How far to trust this

Not much. One run, one small model, four meetings, and a scorer that cannot judge meaning. The unsupported-claims figure is whatever the scorer could not match, not a human judgement of invention, and the 28 annotated decisions are not exhaustive. The grounding check using the same model is a rubber stamp here (0 drops), which the earlier research already warned about. A check by a person or an independent Claude on the kept decision claims and the unmatched claims is the missing step.

## Against the bars

Product bars are under 5% invented and at least 80% decision recall. Unsupported 16.8% and span coverage 10/28 (36%) both miss, and the earlier 14B run reported 11.1% and the same 10/28 span coverage under slightly different scorer settings. A 4B model is fast but no better than the larger one here.

## Open

The citation statistics printed for ES2006a show 25 entries labelled "agenda undefined"; this looks like a counting quirk in the script's citation bookkeeping and was not investigated.
