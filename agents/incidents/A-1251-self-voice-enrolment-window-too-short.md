### A-1251 — 2026-11-29 — Claude — Slice 4 offline evaluation: enrolment windows chosen without checking speech

- **Agent:** Claude (Sonnet 5.5, Windows desktop)
- **Status/attribution:** Confirmed self-induced.
- **What happened:** I downloaded a fixed 2-minute window of each speaker's first meeting as enrolment audio without first counting the speech in it from the annotations. Seven of eleven dev enrolments then held 0 to 12 s of speech (the plan needs 30 s or more), some vectors came out empty, and the first dev scoring was meaningless. I caught it when reading the enrolment log.
- **Impact:** About 25 minutes of sidecar time and one extra 230 MB download; the scoring from that run was discarded and not reported as a result. The single-speaker run caches were not affected.
- **Correction:** Enrolment windows are now the best 5 minutes per speaker from the annotations; speakers under 30 s of speech are excluded and counted.
- **Preventive step:** Count the speech a fixture will contain from the annotations before downloading it.
