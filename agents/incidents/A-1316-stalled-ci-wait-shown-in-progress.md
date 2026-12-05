### A-1316 — 2026-11-30 — Claude Code (Sonnet 5.5, cloud thread) — Showed "waiting on CI" as in progress for about an hour with no check-in armed, then misdescribed why

- **Agent:** Claude (Sonnet 5.5, cloud thread)
- **Status / attribution:** Confirmed agent error; no application defect.
- **What failed:** On PR #584 the progress checklist showed "waiting on CI and the independent review" as in progress. After a Windows check failed, a re-run attempt was refused because other jobs were still running, and the turn ended with no poll and no scheduled check-in. When the owner asked what was wrong, the first answer said the session had "no way to see CI finish". That was untrue: the GitHub check-run and workflow-run tools were available.
- **Impact:** About one hour of owner time lost on a PR that needed one re-run; the owner could not tell a working thread from a stuck one. A misleading status claim and a misleading explanation.
- **Correction / remaining risk:** Check-ins are now scheduled whenever CI is awaited and CI is read directly. Issue #586 proposes the rule (poll, arm a check-in, or say plainly it cannot, and never show an in-progress wait it cannot resolve). Until that rule is in `AGENTS.md`, the risk remains for any agent that waits on external state.
