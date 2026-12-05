### A-1252 — 2026-11-29 — Claude — Slice 4 offline evaluation: deleted run outputs against the evidence-retention policy

- **Agent:** Claude (Sonnet 5.5, Windows desktop)
- **Status/attribution:** Confirmed self-induced.
- **What happened:** After the flawed enrolment run (A-1251) I deleted the small folder of enrolment vectors it had written, instead of moving it aside, although `docs/gates/evidence-retention-policy.md` says not to delete run outputs.
- **Impact:** The vectors were from a run already identified as invalid and are regenerable from the preserved slices; nothing needed for any reported number was lost.
- **Correction:** Entry added; later runs write to new folders and keep the old ones.
- **Preventive step:** Rename or move a flawed output folder aside; never `rm` evaluation outputs.
