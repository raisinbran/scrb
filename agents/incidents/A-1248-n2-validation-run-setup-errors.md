### A-1248 — 2026-11-28 — Regiurn — Two setup errors wasted the first 14B regeneration attempts

- **Agent:** Claude (Sonnet 5.5, Regiurn PC desktop app)
- **Attribution:** Confirmed self-induced. The first launch was a background chain that did not survive the session ending, and the second launch failed at once because `SCRB_MINILM_DIR` was not set to the local MiniLM folder (the embedder defaults to a Mac path). I also read an older checkout and edited `match.ts` and `validate.ts` to add a weight option that the branch already had, then reverted it.
- **Evidence:** Run log showed the missing-model-file error after the server had loaded; the branch diff showed duplicate `wEmbed` declarations.
- **Impact:** One extra server start, a few minutes of owner wait; no private data, no wasted full run.
- **Correction:** Set the env vars, reran once, reverted the duplicate edit.
- **Remaining risk:** Low. Check the embedder env and the branch tip before launching a long run.
