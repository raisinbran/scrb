### A-1327 — 2026-12-02 — Codex — changed files initially failed formatting check

- **Agent:** Codex (model unavailable, Codex Desktop / Windows)
- **What failed:** My first Prettier check found formatting issues in the changed builder config, tests, and incident notes; its next check found that the newly created A-1327 note also needed formatting.
- **Impact:** The branch was not ready to commit until formatting was corrected.
- **Source evidence:** Prettier first reported 10 changed files, then reported A-1327 alone.
- **Correction / remaining risk:** Applied Prettier to each affected file; the final check passed for all changed text files. Low.
