### A-1523 — 2026-12-02 — Codex — sample scan used unavailable Python command

- **Agent:** Codex (GPT-6 Luna, High effort, Windows Codex Desktop)
- **Status / attribution:** Confirmed environment-assumption error; no audio file was created or read by the failed command.
- **What failed:** A one-off AMI and invented-audio measurement command invoked `python`, which PowerShell could not resolve: `The term 'python' is not recognized as a name of a cmdlet, function, script file, or executable program.`
- **Impact:** That measurement attempt produced no results and touched no data.
- **Correction / remaining risk:** Re-ran the requested sample scan using Node built-ins; the public AMI and invented-file scans completed. Low.
- **Numbering history:** Originally A-1324 in PR #657; renumbered after merging main.
