### A-1325 — 2026-12-03 — Codex Desktop — Brief 17 dependency copy denied

- **Agent:** Codex (model/effort unavailable from exposed session metadata, Mac desktop)
- **Status / attribution:** Confirmed agent setup error; no product-code failure.
- **What failed:** After identifying that symlinked dependencies caused the privacy-scan `EISDIR`, I attempted one `cp -al` of the installed root `node_modules` into the worktree to create an ignored real dependency tree. The copy returned many `Operation not permitted` errors, including for `node_modules/pako/LICENSE`.
- **Impact:** The focused follow-up tests could not be run in this worktree. The partial `node_modules` tree created by the attempt was removed; tracked files were not changed by the copy.
- **Correction / remaining risk:** Stopped dependency setup after the permission denial and did not retry with another copying or installation method. The EISDIR cause is understood and the symlinks are absent. The three profile-matching timeouts remain unverified and are outside this UI change. Low.
