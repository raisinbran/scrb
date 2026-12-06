### A-1540 — 2026-12-04 — Claude — Pushed echo-removal wiring with unformatted TypeScript

- **Agent:** Claude (Sonnet 5.5, W10 PC over Remote Control)
- **What failed:** The first push of the echo-removal wiring branch had two files that Prettier would rewrite. `npm run check` does not run Prettier; CI's "Check Prettier on changed TypeScript" step does, and it failed on both the macOS and Windows jobs.
- **Impact:** One failed CI round on a draft PR and a second push. No code behavior changed.
- **Root cause and correction:** I treated `npm run check` as the full CI gate without reading the workflow. Ran Prettier on the changed files and pushed the fix; run `npx prettier --check` on changed TypeScript before every push from now on.
- **Remaining risk:** None for this change. Other agents who rely on `npm run check` alone will hit the same CI step.
