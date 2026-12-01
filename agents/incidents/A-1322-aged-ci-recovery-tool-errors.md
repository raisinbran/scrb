### A-1322 — 2026-11-30 — Aged CI recovery: oversized read batch and incorrect path lookup

- **Agent:** ChatGPT (GPT-6.2, cloud chat)
- **Attribution:** Confirmed self-induced diagnostic errors: an initial combined 13-PR status/check batch exceeded the connector call limit; a subsequent worker-restart script lookup omitted the gate3-retest directory; a legacy register read fetched more than its tail even though only ID checks and tail headings were emitted.
- **Impact:** Extra reads and owner wait; no changes to main, no physical execution, no owner meeting data accessed.
- **Correction:** Split the inventory checks, discover the correct script path in the tree, compare the identical worker implementation and the existing main test correction, and use bounded line-range reads for future legacy checks. Verify each corrective commit's content and detached metadata before advancing its branch.
- **Remaining risk:** Full local npm check is unavailable from this surface; new branch CI and independent review remain required. The jsdom dependency correction requires resolving an incompatible optional canvas peer, not a guessed lockfile.
