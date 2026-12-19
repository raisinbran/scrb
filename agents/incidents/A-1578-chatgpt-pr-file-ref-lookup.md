### A-1578 — 2026-12-18 — ChatGPT — PR file lookup used an unavailable branch ref

- **Agent:** ChatGPT (GPT-6, cloud chat)
- **Status / attribution:** Confirmed GitHub API 404 from the supplied ref.
- **What failed:** A file fetch for PR #738 supplied a guessed branch name that did not exist. The API returned 404; no file or repository state was changed.
- **Impact:** One unnecessary failed tool call.
- **Correction / remaining risk:** Fetched the files by the PR's verified commit SHA instead. None known.
- **Evidence:** GitHub API returned “No commit found for the ref”; the subsequent SHA-based fetch succeeded.
