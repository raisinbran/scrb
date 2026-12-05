### A-1527 — 2026-12-02 — Codex — brief 11 startup path and meter capture
- **Agent:** Codex (GPT-6 Luna, Windows Codex Desktop on Regiurn; model and effort supplied by owner)
- **Status / attribution:** Confirmed agent errors; no application defect.
- **What failed:** The first repository read guessed `agents/common-rules.md`; PowerShell reported `Cannot find path 'agents/common-rules.md' because it does not exist.` The file was not present in the repo tree. I also began repository inspection before checking the supported Codex usage meter. A final verification script assumed the GitHub response had a nested JSON field; parsing the object as text failed with `SyntaxError: "[object Object]" is not valid JSON` before verification output was produced.
- **Impact:** Two unnecessary read/reporting attempts. Start-of-task quota readings and the exact start timestamp were not captured. The final verification script error made no repository or remote changes.
- **Correction / remaining risk:** Used the common rules supplied in the task and the repository's `AGENTS.md` and allocation policy. Captured the meter later and recorded unavailable start readings without estimating them. Will verify PR fields from the response's actual shape. Low.
- **Numbering history:** Originally A-1328 in PR #657; renumbered after merging main.
