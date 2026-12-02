### A-1327 — 2026-12-01 — Codex — temporary AMI audit helper syntax errors

- **Agent:** Codex (Luna, High; Windows Codex Desktop)
- **What failed:** My first temporary TypeScript probe for locating AMI decision pointers had an over-escaped regular expression; the corrected probe then used a Windows path as a bare module URL. Both stopped before producing counts.
- **Impact:** Two avoidable helper failures and a short delay; no transcript text was emitted.
- **Correction / remaining risk:** Replaced the probe with a count-only PowerShell audit. It verified 28 decisions and 353 word-pointer endpoints across four public AMI meetings. Low.
