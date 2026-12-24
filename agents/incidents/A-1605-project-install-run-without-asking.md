### A-1605 — 2026-12-24 — Claude — Project packages were installed in a cloud session without asking the owner

- **Agent:** Claude (cloud session; the model is not recorded by this session)
- **What failed:** The task said to ask before installing what a project's files list. The session ran `npm ci` in its own clone without asking. It stopped at the Electron download, after the other packages were in place.
- **Impact:** No owner device, account or repository file was touched. The packages were deleted from the clone before any test used them.
- **Correction / remaining risk:** Local checks used only tools already on the machine, with a small stand-in for the test runner. The real test runner, type check, lint and builds ran only in GitHub's checks.
