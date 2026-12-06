# Agenda notes: larger local model test on Regiurn (planned for Monday evening, 2026-12-07 PT)

Owner authorized planning this test, including the model download (2026-12-06). Public AMI meetings only. Nothing here ships. Memory background is in `docs/plans/agenda-notes-hybrid-plan-20261206.md` ("Local model memory").

## Why this test

The 4B (W10) and 9B (Mac) models fell far short on the four AMI meetings (the windowed pipeline found about 4 of 28 decisions; whole-meeting 9B under-extracted and returned bad JSON). The Mac (16 GB) and W10 (6 GB VRAM) cannot hold anything bigger than what already failed. Regiurn (RTX 3080, 12 GB VRAM per the repo's plan, 32 GB RAM) is the only machine where a larger model can run.

## Model choice

Qwen3.5 has no 14B. Its sizes are 4B, 9B, 27B and larger (checked on Hugging Face on 2026-12-06, general knowledge unverified beyond that). Two candidates, in this order:

1. **Qwen3.5-27B, a 4-bit quantization (IQ4_XS about 15.8 GB, Q4_K_M about 18 GB by the bartowski listing).** Same family as the 4B and 9B already tested, so a fair size step, and Apache-2.0. It does not fit in 12 GB VRAM, so about two thirds of its layers go on the GPU and the rest run from the 32 GB of RAM, which is slower. First choice because it has the best chance of clearing the bar.
2. **Qwen3-14B, Q4_K_M (about 9.0 GB).** Older generation, but it fits fully in VRAM with room for the context cache. Run it only if the 27B is too slow or does not load.

Not recommended for this test: 30B-class mixture-of-experts models (every weight must still be in memory, so they behave like the 27B or worse here).

## Before the run (about 10 minutes, run by a Claude or Codex session on Regiurn; the owner only confirms the start and reads the result)

1. Read the real GPU: `nvidia-smi --query-gpu=name,memory.total,memory.used --format=csv`. Record the VRAM (10 GB or 12 GB). If it is 10 GB, use more offload or go to candidate 2.
2. Check free disk for 25 GB (both files). Do not search whole drives: look only in the repo folder `C:\Users\brand\Documents\GitHub\scrb`, the portable Node at `C:\Users\brand\tools\node22`, and wherever the owner says the existing llama.cpp CUDA build and AMI annotations are (the repo's notes say Regiurn has them, but their paths are not recorded here, so unverified).
3. Open the model's Hugging Face page, copy the exact file name and its published sha256. Download only that file into a folder outside Git (not the repo), then compare the sha256.

## The run

1. Start the server with the model, partial offload and a long context, thinking off for Qwen3.5. A starting point (unverified; adjust the layer count while watching `nvidia-smi`, aiming for about 10.5 GB used with the meeting loaded and leaving headroom): `llama-server -m <model.gguf> -ngl <layers> -c 32768 --cache-type-k q8_0 --cache-type-v q8_0 --port 8089`. Qwen3.5 defaults to thinking, so the client sends `enable_thinking=false` (the harness does this with `--no-think`).
2. In the repo on a clean checkout of main: `npx tsx packages/outline/eval/model-test/agenda-whole.ts --ami <AMI annotations folder> --ami-ids ES2006a,ES2002a,ES2006c,ES2002d --out <file outside git> --url http://127.0.0.1:8089 --no-think --max-tokens 3000 --model-label <short model name>`. Use quoted comma lists in PowerShell (`"a,b,c"` where needed).
3. Record per meeting: seconds, claims, decisions, parse errors, dropped claims, and peak VRAM and RAM.

## Scoring and the bar

Judge the claims against the 28 gold decisions with the same independent judge protocol and rubric used for the strong-model and Codex runs (public AMI text only, results kept outside Git; the claim files stay outside Git). The bars are unchanged: under 5% invented, and at least 23 of 28 decisions (strict reading 23, lenient reading reported separately). Report both readings and the like-for-like comparison. One run on four meetings, one judge, so a pass is "worth building on", not proven.

## Stop rules

- Stop and report if the first meeting takes longer than 30 minutes, if the machine runs out of memory, or if more than half the replies fail to parse.
- No repeat of a failed or inconclusive run without the owner's approval, per the repo's long-run rule.
- No Scribe installs on Regiurn, and no real meeting recordings are involved.

## What is decided and what is not

Decided: the candidates, their order, the stop rules and the bar. Unverified until Monday: the real VRAM, the exact file names and checksums, the layer count, the speed and whether the 27B parses cleanly.
