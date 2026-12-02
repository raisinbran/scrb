### A-1322 — 2026-12-02 — Build-date verification assumed an optimized output shape

- **Agent:** Codex (GPT-6.2 Sol, Mac desktop)
- **Status/attribution:** Confirmed verification harness error.
- **What happened:** The first output probe expected a plain build-date literal immediately after the field name. Esbuild replaced the constant but retained a conditional with a constant true branch.
- **Impact:** The probe returned a false failure after a successful build.
- **Correction / remaining risk:** Verified the generated field selects the UTC build date and has no unresolved build constant. The build and application source did not require a retry.
