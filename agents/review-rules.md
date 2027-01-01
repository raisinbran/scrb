# Rules for independent PR reviews

**Owner decision, 2026-12-17; approvals pending checks added 2026-12-22.** These rules apply to every independent review of a scrb PR, and to every session that tells the owner a PR's status. Brief a reviewer with "review PR #N under `agents/review-rules.md`". They add to the independent-review rule in [AGENTS.md](../AGENTS.md); they do not replace it.

## 1. Verdict

- A review's first words are exactly `APPROVED`, `APPROVED PENDING CHECKS` or `REJECTED`, followed by the full head SHA it reviewed. No other wording is a verdict: "looks good", "approved with notes" or "conditionally approved" approves nothing.
- Post it on the PR as a review with the `COMMENT` event (or, failing that, a PR comment). A verdict given only in chat, a report or a file is not a review. Read the posted text back after writing it.
- `APPROVED` is given only after the PR's checks have passed at that head. Green checks at an older head do not count.
- `APPROVED PENDING CHECKS <full head SHA>` is for a review finished while checks at that head are still queued or running. If a check has already failed or been cancelled, do not use it.
  - It counts as `APPROVED` once every check at that same SHA has passed, with no second review. Until then it approves nothing.
  - A check that fails or is cancelled voids it until that check passes at the same SHA.
  - Only the newest run of a check at that SHA counts. An older run that a newer one replaced shows as cancelled; ignore it. Mac checks do not run on a PR that changes only documents, and are not missing.
  - Unfinished checks are the only condition allowed. An approval that depends on anything else, such as a fix, an answer or a missing record, is not a verdict.
  - It applies to reviews posted after this rule is on `main`. Earlier conditional reviews stay invalid.
- Both approvals mean no unresolved blocker at that head. Notes that do not block go after the verdict, under their own heading, and never turn into blockers later.

## 2. Scope: review what the PR contains

- Review the PR's own changes and what they affect: changed files, callers and tests of changed code, and the claims in its body. Approve when that content is correct and meets what the PR says it does.
- Do not add scope to reach `APPROVED`. A missing feature, a wider plan requirement, a refactor or a style preference outside the PR is not a blocker. Name it as an optional note or a follow-up issue instead.
- A defect the PR introduces elsewhere, for example a broken caller, is in scope.
- An agent or model named in a usage row (`agents/usage-log/`) or an incident file (`agents/incidents/`) is required, not a blocker. The no-agent-names rule covers PR text and credit lines (owner decision, 2026-12-23).

## 3. First pass is complete

- Read the whole change before posting, and report every blocker you find in one review. Do not stop at the first one.
- Each blocker gives the file and line, what goes wrong, and the smallest change that would fix it.
- A later review of an unchanged head must not add new blockers unless it says why the earlier review missed them. Example: on #708 the second rejection came three days after the first, on the same commit `fa9b5149`, and added a new demand (an everyday-phrase guard) that the first review never raised.

- For an asynchronous refresh or read that controls whether a screen, export or other output is current or eligible, record a small state table in the review covering pre-request, pending, success, failure and superseded/out-of-order states. For each state, identify the source of truth, affected consumers and the gate or reconciliation that keeps output correct. If a mutation can commit before its confirming read settles, inspect or test that pending interval; tests of settled success and failure alone do not establish pending-state safety. Mark inapplicable states with a reason.

## 4. Re-review after a change

- Check every earlier finding against the new head, and review the new commits and what they touch. Reuse the earlier review for code that did not change.
- A finding stays open until the fix is checked. A new blocker found in unchanged code is labelled as missed earlier.

## 5. The owner decides

The owner may overrule any finding or mark it invalid, in a PR comment or in chat. An overruled finding no longer blocks `APPROVED`. A reviewer may note disagreement once, then follows the owner's decision.

## 6. Update branch keeps an approval

An `APPROVED` verdict carries to a newer head without a new review when all of these hold, checked live by whoever reports the PR as ready. An `APPROVED PENDING CHECKS` verdict carries only if every check had passed at the head it names; otherwise the new head needs a new review.

1. Every commit added since the approved head is a merge of the PR's target branch into it (GitHub's Update branch), with no conflict resolved and nothing else changed.
2. The PR still targets the same branch.
3. The PR's own diff is unchanged: this command prints the same ID for the approved head and for the new head, with `<target>` the PR's base branch and `<sha>` each head in turn.
   `git diff $(git merge-base origin/<target> <sha>) <sha> | git patch-id --stable`
4. Every check that ran at the approved head has passed at the new head.

Anything else (a new commit, a conflict resolution, a retarget or a failed check) needs a new review. The report that calls the PR ready names both heads and says that the approval carried over under this section.

## 7. Reporting PR status to the owner

- Before telling the owner a PR is merged, ready or waiting, check GitHub in that session: open or merged, draft or not, the latest verdict and the head it names, and CI at the current head. Never pass on an earlier report, a handoff or memory unchecked.
- Call a PR ready only with a current `APPROVED` at its head (or an `APPROVED PENDING CHECKS` whose checks have all passed at that SHA, or either carried by section 6), passing checks, not a draft and up to date with its target. Give the merge type and the branch deletion choice.
- Until its checks pass, report an `APPROVED PENDING CHECKS` PR as waiting on checks, never as approved or ready.
- Anything not checked live is labelled "unverified" and is never listed as ready.
