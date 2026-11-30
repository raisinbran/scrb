### A-750 — 2026-11-17 — Codex Desktop / BCHEN-W10 — focused E2E command used the wrong package path

- **What failed:** I invoked Playwright from `apps/desktop/node_modules`, but this workspace hoists `@playwright/test` to the repository-root `node_modules`; Node exited before the test began.
- **Agent-controlled cause:** I did not verify the local package entrypoint before constructing the command.
- **Impact:** One failed command with no test execution or repository side effects.
- **Correction / remaining risk:** Verified the root-hoisted CLI path and will invoke it explicitly from the desktop workspace. Low.
