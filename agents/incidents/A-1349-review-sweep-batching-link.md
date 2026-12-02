### A-1349 — 2026-12-02 — review sweep batching and link transcription

- **Agent:** ChatGPT (cloud chat).
- **Failure:** The initial batch of 29 review-list lookups exceeded the connector execution call limit; no write occurred. The owner-facing first results table also mistyped the last digit of the #473 review URL.
- **Effect:** Unnecessary read overhead and one incorrect navigation link; review itself was posted correctly.
- **Correction:** Read reviews in bounded batches; verified all eight posted review records by their actual IDs and exact commit SHAs. Corrected the #473 link to https://github.com/raisinbran/scrb/pull/473#pullrequestreview-6155385669 in the report. No CI rerun or product modification.
- **Remaining risk:** Concurrent branch changes and unpublished incident reservations remain possible. A-1349 was absent in the observed main and inspected open-PR incident paths/search.
- **Usage:** agents/usage-log/2026-12-02-open-pr-exact-head-review.md.
