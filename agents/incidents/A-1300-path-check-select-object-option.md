### A-1300 — 2026-11-16 — Codex — unsupported Select-Object option during PATH check

- **Agent:** Codex (BCH-W10)
- **Status / attribution:** Confirmed agent error; no product defect.
- **What failed:** A read-only diagnostic used `Select-Object -Join`, which PowerShell does not support. The command printed an error and omitted the intended PATH summary.
- **Impact:** No system setting changed and no conclusion relied on that failed summary. A later read-only command verified the Node 22 directory was first in PATH and `Get-Command node` resolved to Node 22.
- **Correction / remaining risk:** Corrected the diagnostic and continued with the verified result. Low.
