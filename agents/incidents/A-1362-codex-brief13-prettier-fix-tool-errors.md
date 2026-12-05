### A-1362 — 2026-12-03 — Codex — Brief 13 formatter-fix tool errors

- **Agent:** Codex (GPT-6, Codex desktop; effort unavailable — per-turn metadata not exposed)
- **What failed:** While preparing the exact-head formatter correction, one script tried to parse raw TypeScript as JSON, another used `TextEncoder` unavailable in the execution runtime, and one tree-preparation script stopped because a blob SHA was missing from its input list. None changed a repository ref.
- **Evidence:** Execution errors were `Unexpected token 'i', "import { m"... is not valid JSON`, `ReferenceError: TextEncoder is not defined`, and a local incomplete-blob guard.
- **Correction / remaining risk:** Treated source as text, encoded it with a URI-based UTF-8 routine, refreshed the missing blob SHA, and confirmed the Prettier diff exactly matches both CI hunks. No repository source file was changed before the validated commit. Low.
