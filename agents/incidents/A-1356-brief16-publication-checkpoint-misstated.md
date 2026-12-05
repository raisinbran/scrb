### A-1356 — 2026-12-02 — Brief 16 publication checkpoint misstated

- **Agent:** ChatGPT (GPT-6.2, Chat cloud; effort unavailable)
- **What failed:** The PR #644 usage row labelled an approximate 15:18 PT timestamp as its publication checkpoint, rather than recording the actual commit time.
- **Evidence:** GitHub records the committer timestamp of e42648d6 as 15:15:24 PT.
- **Impact:** Accounting timestamp inaccurate; no code or CI result affected.
- **Correction:** Preserve the original row and record the verified publication checkpoint separately. Use observed timestamps instead of estimates for subsequent rows.
