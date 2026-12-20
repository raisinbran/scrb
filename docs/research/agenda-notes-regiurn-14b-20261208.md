# Agenda notes: local model tests on Regiurn (2026-12-08)

Dev-only research note for the plan in `docs/plans/agenda-regiurn-local-test-20261207.md`. Public AMI meetings only; numbers only. Nothing ships.

## Result

Neither local model reaches the recall bar. The 14B fallback also invents too much; the 27B first choice invented nothing (see the last section). The table below is the 14B.

| Measure (28 annotated decisions) | Qwen3-14B Q4_K_M | Strong-model claims, same judge | Bar       |
| -------------------------------- | ---------------- | ------------------------------- | --------- |
| Decisions found, strict          | 12               | 18                              | 23        |
| Decisions found, lenient         | 15               | 23                              | 23        |
| Claims                           | 73               | 48                              |           |
| Invented                         | 9 (12.3%)        | 0                               | under 5%  |
| Partly supported                 | 6                | 3                               |           |
| Duplicates                       | 5                | 1                               |           |

Per meeting (ES2006a, ES2002a, ES2006c, ES2002d): seconds 25, 21, 37, 115; claims 11, 10, 11, 41; labelled decisions 2, 1, 4, 34; strict 1, 1, 4, 6; lenient 1, 2, 4, 8; invented 0, 0, 2, 7. No parse errors and no dropped claims.

## Method

- Source: `agenda-whole.ts` from main at 22553787, prompt v1, thinking off, 3000 token cap.
- Model: `Qwen3-14B-Q4_K_M.gguf` (unsloth build already on Regiurn), sha256 `5eaa0870bd81ed3b58a630a271234cfa604e43ffb3a19cd68e54a80dd9d52a66`, matching the published value.
- Server: llama.cpp b12854 CUDA, `--load-mode none --fit on --fit-target 1280 -c 32768`, q8_0 cache, one slot. 36 of 41 layers on the GPU (RTX 3080, 12 GB).
- Memory: peak VRAM 12,076 of 12,288 MiB including other apps, peak server working set 2,581 MiB, lowest available RAM 4,332 MiB. VRAM headroom was about 0.2 GB, below the plan's 1 to 1.5 GB.
- Judge: one independent judging pass that saw both claim sets unlabelled. It judged this run's claims and the 48 claims of the 2026-12-06 strong-model run together. The strong-model claims scored 22 strict and 25 lenient with the earlier judge, so this judge is the tighter one.

## Limits

- Four meetings, one judging pass, same model family for the judge as for the strong-model claims.
- Qwen3-14B is an older generation than the 4B and 9B already tested, so size and generation are mixed.
- The 14B ran before the 27B, which departs from the plan's order: the 27B did not fit in the memory free while the PC was in use.

## 27B status

`Qwen_Qwen3.5-27B-IQ4_XS.gguf` is downloaded to Regiurn and its sha256 matches. Three earlier load attempts did not complete (two of the 27B, one of the 14B with file mapping); see A-1541. With `--load-mode none` it is estimated to need about 10 GB of free RAM.

## 27B: one try with typical apps open (14:41 PT, same day)

The 27B did not load, so there is no 27B result. No recording or processing was running.

- Free before the load: 7,815 MiB RAM and 8,317 MiB VRAM (of 12,288).
- Settings: the 14B settings, which fitted 39 layers (9,815 MiB) on the GPU and about 6,400 MiB of model and cache in RAM.
- The server stopped after about 54 seconds with a CUDA error, shared object initialization failed. VRAM peaked at 11,945 MiB and available RAM fell to 1,078 MiB. The memory guard did not trigger.
- Likely cause, not confirmed: the GPU was full. llama.cpp counted more VRAM as free than was physically free, so this split went past the plan's 1 to 1.5 GB headroom.
- A split that keeps that headroom would put about 28 layers on the GPU and need about 9.3 GB of free RAM (estimate), more than was free.
- No repeat without the owner's approval.

## 27B result (15:15 PT, Chrome and ChatGPT closed, owner approved)

| Measure (28 annotated decisions) | Qwen3.5-27B IQ4_XS | Strong-model claims, same judge | Bar      |
| -------------------------------- | ------------------ | ------------------------------- | -------- |
| Decisions found, strict          | 15                 | 18                              | 23       |
| Decisions found, lenient         | 19                 | 22                              | 23       |
| Claims                           | 54                 | 48                              |          |
| Invented                         | 0                  | 0                               | under 5% |
| Partly supported                 | 1                  | 3                               |          |
| Duplicates                       | 0                  | 1                               |          |

- Per meeting (same order): seconds 77, 86, 189, 191; claims 8, 9, 19, 18; labelled decisions 2, 2, 12, 14; strict 1, 1, 9, 4; lenient 1, 1, 11, 6. No parse errors and no dropped claims.
- Settings: `--load-mode none --fit off -ngl 39 -c 32768`, q8_0 cache, one slot; otherwise as for the 14B.
- Measured peak, on top of what was in use: about 7.7 GB of RAM (available fell from 13,919 to 6,211 MiB) and 9.8 GB of VRAM (used rose from 1,027 to 10,790 MiB). The guard did not trigger.
- A second judging pass, again unlabelled and with the strong-model claims as the anchor. The anchor scored 18 and 22 here against 18 and 23 in the 14B pass. The judge puts its matching at about plus or minus 2.
