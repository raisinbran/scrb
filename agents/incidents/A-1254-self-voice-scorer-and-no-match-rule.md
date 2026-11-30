### A-1254 — 2026-11-29 — Claude — Slice 4 offline evaluation: scorer mapped identities by dominance and the no-match rule could assign You

- **Agent:** Claude (Sonnet 5.5, Windows desktop)
- **Status/attribution:** Confirmed self-induced; found by independent review of PR 567.
- **What happened:** The first dev scorer decided which voice was You by speech-time dominance, so a wrongly assigned owner looked correct. Detection counted any non-You label, not guest evidence. In the decision module, an enrolled voice that matched no cluster could still fall back to You, and unusable vectors were not told apart from an absent one. The mix writes had no manifest and could overwrite.
- **Impact:** The first dev numbers reported for PR 567 were unreliable. Nothing was merged or enabled; rules stay off by default.
- **Correction:** Fixed-owner scoring with word and time denominators and separate wrong, uncertain and missing counts; no-match never yields You; unusable vectors fall back to the parent behaviour; golden parity and rule tests; immutable manifest and exclusive writes; dev numbers recomputed from saved dumps only.
- **Preventive step:** Score identity against fixed truth, and test the no-match and invalid-input paths before reporting numbers.
