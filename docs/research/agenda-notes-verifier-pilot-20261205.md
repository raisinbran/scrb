# Agenda notes: small-model verifier pilot (invented data only)

Dev-only harness in `packages/outline/eval/model-test/agenda-verifier-pilot.ts` with a 30-sentence labelled set. A local model sees one candidate sentence from the rules-only finder, its label and up to two context lines, and answers yes, no or uncertain. Only "yes" keeps a note; anything else, including a malformed reply, drops it. No real transcript, recording or AMI data was used.

## Setup

W10 PC, RTX A3000 Laptop (6 GB), Qwen3.5-4B Q4_K_M (ggml-org, 3.03 GB, sha256 217002fa8008ef4fc6d548353a3aebef055a96e6ff8e0e2c0953ef8254a89c14), llama.cpp b13007 CUDA 12.4, 127.0.0.1 only, replies capped at 48 tokens, thinking switched off. About 0.22 s per call, 3.4 GB of video memory at peak.

A first run (incident A-1530) left thinking on with a 4096-token reply limit and was stopped at 15 minutes with no result. The numbers below are from the single rerun.

## Numbers

Labelled set (15 real and 15 not real, each 10 decisions and 5 actions):

|                             | Kept |  Of |
| --------------------------- | ---: | --: |
| Real items kept             |   15 |  15 |
| Not-real items wrongly kept |    4 |  15 |

All five not-real actions and six of the ten not-real decisions were dropped. The four wrongly kept were all decisions: a condition not yet met ("if everyone agrees"), a personal opinion ("I would say let's go"), a tentative agreement, and a decision with stated doubt.

Invented meeting (one meeting only; see below): 11 decision and action candidates were checked and all kept; the other 4 candidates were dates, caveats or questions and are not sent to the verifier. The rules finder had already found all 5 reference decisions and actions, and the verifier lost none. The 6 extra kept candidates are vague first-person follow-ups; whether they are wrong was not judged.

## How far to trust this

Very little.

- Only 30 sentences. 4 of 15 is 27% wrongly kept, with a wide uncertainty range, and the product bar is under 5% invented items.
- The sentences were written by the same author as the finder and chosen to be hard, and the model was run once. This is a regression-style check, not an independent evaluation, and not decision recall.
- Only one invented meeting ran. The seeds were meant to be 201, 202 and 203, but PowerShell split the unquoted value, so only 201 reached the script. The meeting numbers are therefore a single templated meeting, whose phrasing matches the finder's cues, and say nothing about real speech.
- Dates, caveats and questions are not verified.

## What it suggests

A 4B model on this GPU is fast enough (a whole meeting of candidates in seconds) and kept every real item here, but let through about a quarter of the subtle false ones. A fair test needs a larger set not written by the cue author, then the public AMI meetings on Regiurn. A bigger model (Qwen3.5 9B at Q4 is tight on 6 GB) or a second independent check are the next options if the miss rate holds.
