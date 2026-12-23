### A-1594 — 2026-12-23 — Claude — Stacked PR pushed without testing its lower half alone

- **Agent:** Claude (Opus 5.6, cloud session)
- **What failed:** #777 failed its Windows check. One UI test still expected the old transcript file name, and its correction was only in #778, the next PR of the stack.
- **Evidence:** the full tests ran on both halves together. The lower half alone got only a type check before it was pushed. The failure repeats locally at `be5a3e5b`.
- **Correction:** the test change moved into #777, and the UI and mock tests were run on #777 alone. From now on, each PR of a stack gets its related tests run at its own commit before it is pushed.
- **Remaining risk:** one extra round of CI on two PRs.
