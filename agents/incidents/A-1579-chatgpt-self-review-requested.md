### A-1579 — 2026-12-19 — ChatGPT — Attempted to request changes on self-authored PR before checking authorship

- **Agent:** ChatGPT (GPT-6, cloud chat)
- **Status / attribution:** Confirmed by GitHub API response.
- **What failed:** During an open-PR review sweep, I attempted to submit a REQUEST_CHANGES review on #750 before checking the PR author. GitHub rejected the request because the connected account authored the PR.
- **Impact:** No review was created and no repository content was changed by the rejected review request. It cost one avoidable API attempt and delayed checking authorship for the remaining candidates.
- **Correction / remaining risk:** Checked authorship for every candidate. Excluded all self-authored PRs from independent review and proceeded only with Dependabot-authored PRs. Added this incident to the existing process PR #734. Low.
- **Evidence:** GitHub returned HTTP 422: `Review Can not request changes on your own pull request`; review list for #750 remained empty.