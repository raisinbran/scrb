### A-1530 — 2026-12-05 — Claude — Verifier pilot harness let a thinking model run to the token cap

- **Agent:** Claude Code (Sonnet 5.5, Medium, cloud), harness written in the cloud and run on the W10 PC
- **Status:** Confirmed agent error in the harness (probable cause; the replies were not read before the run was stopped). No application defect.
- **What failed:** The verifier pilot sent each yes/no check with the shared 4096-token reply limit and no switch to turn off a thinking model's reasoning. With Qwen3.5-4B, 23 requests completed in 15 minutes, single requests generated 3,600 to 3,965 tokens, and 8 hit the context limit. The run was stopped at the 15-minute cap with no result.
- **Impact:** About 15 minutes of W10 GPU time and one failed pilot run; a bounded rerun is needed.
- **Correction / remaining risk:** The pilot now caps replies at 48 tokens and disables thinking through the chat template. A one-call check precedes the rerun. Low.
