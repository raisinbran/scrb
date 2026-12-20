### A-1583 — 2026-12-20 — Review follow-up calls used invalid arguments or values

- **Agent:** ChatGPT (GPT-6, cloud review session; per the 2026-12-20 review usage rows)
- **Attribution:** Reviewing session; no reviewer agent name included.
- **What failed:** Several read/write preparation calls used an incorrect connector field, an incorrect commit reference, or an undefined script variable. The connector rejected the malformed diff request; a commit comparison returned 404; and one issue-update script stopped before the issue call because `stateBody` was undefined.
- **Impact:** Unnecessary failed calls and corrective work. The issue-update error occurred after the incident-file update had already succeeded; the issue itself was then updated and closed in a later successful call. No failed call posted a review or changed an issue.
- **Correction / remaining risk:** Read each tool schema and verify all referenced values before use. The review sweep then proceeded using the exact repository and verified commit heads.
- **Evidence:** Tool results in the 2026-12-20 review session; successful issue update closed #733 after the failed script call.
