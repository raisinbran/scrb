### A-1314 — 2026-11-18 — Codex Desktop / W10 — CIM preflight query was denied

- **Agent:** Codex (Desktop, BCHEN-W10)
- **Status / attribution:** Confirmed agent command/setup failure under the restricted host session; no application defect.
- **Observed effect:** `Get-CimInstance Win32_OperatingSystem` returned an access-denied error, so that query supplied no OS evidence.
- **Correction:** Read the Windows version fields from the local CurrentVersion registry key; this reported Windows 10 Pro for Workstations, 26H2, build 26300.9974. A fresh `winver` dialog was not observed.
- **Remaining risk:** The required fresh `winver` UI check remains NOT VERIFIED; the registry ProductName may not agree with the historical Windows 11 label.
