### A-1324 — 2026-12-02 — Codex Desktop — Brief 17 worktree check lacked desktop dependency link

- **Agent:** Codex (model/effort unavailable from exposed session metadata, Mac desktop)
- **Status / attribution:** Confirmed agent setup error; no product-code failure.
- **What failed:** I linked the source checkout's root `node_modules` into the new worktree but did not link `apps/desktop/node_modules`. The first `npm run check` therefore failed desktop typechecking because it could not resolve `@vitejs/plugin-react`.
- **Impact:** One unnecessary failed full check and setup time.
- **Correction / remaining risk:** I linked the desktop workspace dependency directory and retried the full check once. Typecheck and lint passed, but tests ended with four failures in existing non-UI tests: one outline privacy scan (`EISDIR`) and three desktop profile-matching timeouts. The UI-focused tests had already passed (82 tests) before branch transfer. I did not repeat the long full suite; the full check remains red and those four failures are unresolved. During short-gate validation, I used an invalid heading level and omitted the required Agent line, so `check:register` rejected this file; I corrected both and will rerun register validation. Medium.
