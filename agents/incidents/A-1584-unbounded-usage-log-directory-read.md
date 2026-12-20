### A-1584 — 2026-12-20 — Usage-log directory read returned an oversized response

- **Agent:** ChatGPT (GPT-6, cloud review session; per the 2026-12-20 review usage rows)
- **Attribution:** Reviewing session; no reviewer agent name included.
- **What failed:** A GitHub API read fetched the entire usage-log directory when only its short README and row format were needed. The connector response exceeded the output limit and was truncated.
- **Impact:** Avoidable output and context waste; no repository files or review data were changed by the read.
- **Correction / remaining risk:** Switched to targeted file reads and compactly selected results. Use the specific file-fetch tool rather than fetching an entire large directory.
- **Evidence:** Truncated tool output while listing `agents/usage-log/` during the 2026-12-20 review session.
