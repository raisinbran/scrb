### A-1591 — 2026-12-23 — Claude — Unproven cause used for a capture fix that did not work

- **Agent:** Claude (Opus 5.6, cloud container, with a local Mac session)
- **What failed:** One overload message naming page faults was taken as the likely cause of the 19:27 skips in the 8-hour Mac run. A buffer-locking change was written and described to the owner as a likely fix before the cause was tested.
- **Impact:** One extra native build and a 10-minute paired recording. Nothing was merged.
- **Correction / remaining risk:** The paired test showed the same skips with and without the change, so it was removed. The exact stalled component is still unknown.
- **Evidence:** `docs/gates/gate-8-drift-diagnosis-and-rerun-20261125.md`, section 8.
