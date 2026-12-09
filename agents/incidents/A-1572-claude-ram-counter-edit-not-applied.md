### A-1572 — 2026-12-08 — Claude — RAM counter alignment edit silently did not apply

- **Agent:** Claude Code (Sonnet 5.5, Medium, Regiurn over Remote Control)
- **Status:** Confirmed, partly corrected.
- **What failed:** An edit meant to make the memory sampler read the same counter as the 14B and 27B runs did not apply (sed no match) and the output was not checked before the next run. LFM2 and Gemma lows come from Get-Counter instead.
- **Impact:** Those two free-RAM lows are not strictly like for like. For Gemma's first load this sampler read 2,319 MiB where older samplers read 398 and 509 MiB. No quality result is affected.
- **Root cause:** Unchecked sed edit.
- **Correction:** Fixed by file edit before the Qwen3-8B runs; LFM2 and Gemma were not rerun.
- **Remaining risk:** Those two lows may be higher than the true minimum.
