### A-1250 — 2026-11-29 — Claude — Clock-report unit test asserted the wrong sign

- **Agent:** Claude (Sonnet 5.5, Mac desktop)
- **Status/attribution:** Confirmed self-induced.
- **What happened:** In the new clock-report test I asserted a surplus of delivered frames for a host clock running slow; a slow host clock means a frame shortfall. `npm run check` failed once on it.
- **Impact:** One extra check run (about one minute). No production code was wrong.
- **Correction:** Assertion and test name fixed.
- **Preventive step:** Work out the sign by hand before writing the assertion.
