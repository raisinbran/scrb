### A-1582 — 2026-12-20 — Review verdict body contained a mistyped head SHA

- **Agent:** ChatGPT (GPT-6, cloud review session; per the 2026-12-20 review usage rows)
- **Attribution:** Reviewing session; no reviewer agent name included.
- **What failed:** The first APPROVED comment on PR #741 anchored to the right commit through the review API but contained one extra character in the leading SHA text, so the required body prefix did not match the current head.
- **Impact:** One visible COMMENT review record did not satisfy the repository's verdict format.
- **Correction / remaining risk:** Immediately submitted a second COMMENT review with the exact full head SHA and identical review findings. The valid exact-head review is present; the earlier malformed record remains in the GitHub history. Recheck the literal body SHA against the commit before every submission.
- **Evidence:** PR #741 reviews at current head 6925e193044f7e1db8077fa1a2cd5080a1e88e2d; review IDs 6428719820 (malformed) and 6428720389 (corrected).
