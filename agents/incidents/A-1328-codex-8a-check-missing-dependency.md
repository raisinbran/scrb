### A-1328 — 2026-12-01 — Codex — repository check used incomplete linked dependencies

- **Agent:** Codex (Luna, High; Windows Codex Desktop)
- **What failed:** I linked the isolated worktree to the existing checkout's `node_modules` and ran `npm run check`. Typecheck stopped because `@vitejs/plugin-react` was absent from that dependency tree.
- **Impact:** The required full check did not reach lint, tests, boundary checks or register checks. This is an environment/setup failure, not evidence of an application-code failure.
- **Correction / remaining risk:** Did not install packages or retry the suite. Reported the missing module and kept the result note at STOP. A clean dependency install is needed to complete the required check. Low.
