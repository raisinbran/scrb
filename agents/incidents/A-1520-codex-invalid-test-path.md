### A-1520 — 2026-12-02 — Codex — recording test search used a nonexistent path

- **Agent:** Codex (GPT-6 Luna, High effort, Windows Codex Desktop)
- **Status / attribution:** Confirmed agent command error; no product defect.
- **What failed:** An `rg` command named `apps/desktop/src/ui/screens/recordings/TranscriptTab.test.tsx`, which does not exist. The command returned `The system cannot find the file specified. (os error 2)`.
- **Impact:** That search returned an error; no files were changed by the command. The existing test was later located as `gapLabel.test.ts`.
- **Correction / remaining risk:** No retry of the invalid path. Low.
- **Numbering history:** Originally A-1321 in PR #657; renumbered after merging main.
