# Agenda notes: what ships first and how each route is gated (plan, 2026-12-08)

Status: draft for owner approval, independent review pending. Plan only; no code in this PR. It narrows `docs/plans/agenda-notes-hybrid-plan-20261206.md` (the hybrid plan, merged in PR 686); where this file is silent, that plan rules.

## Where things stand

- Local model: below the bars on the tested hardware. Qwen3-14B found 12 of 28 decisions strictly (15 leniently) and 9 of 73 claims were invented (PR 707 notes); the 27B model did not load with ordinary apps open. Nothing local ships as agenda notes unless a later model clears the bars.
- Codex route (the user's own plan, opt-in): best measured run was 14 strict and 23 lenient of 28 with 0 invented. The strict bar (23 of 28) is missed; the invented bar is met on one judge only.
- Sign in with ChatGPT: dropped (workspace admin policy). Not revisited here.
- Manual copy-paste route: unmeasured. Needs no account, no consent attestation and no live service.

## The bars (unchanged, from the hybrid plan)

Under 5% invented claims and at least 23 of 28 decisions on the four public AMI meetings, judged with the same protocol and a second independent judge for the invented count. A route that misses can only be offered as an explicitly labelled unchecked draft, and only if the owner decides so.

## What ships first

The route-independent backend, because every route needs it and it needs no network, no account and no UI:

1. Part splitter (speaker-turn boundaries, repeated overlap lines, global line numbers).
2. Prompt builder (the research prompt, output-format rules).
3. Pasted-answer parser (code fence or bare JSON, fixed error codes).
4. Grounding checks (range exists, numbers and names appear in the cited lines, near-duplicates merged across parts).

None of it is user-visible, so shipping it first carries no product risk and no privacy question. Slices below are each at most about 700 lines.

## Slices

| # | Slice | Needs from the owner | Gate |
|---|-------|----------------------|------|
| A | Route-independent backend (items 1 to 4 above), disabled and unwired, tests on invented text only | Nothing | Independent review |
| B | Measure the manual route: dev script prints the app's parts for the four public AMI meetings; a Claude session on a PC where the owner is signed in to the paid-plan chat pastes them into the chat and pastes the replies back (standing owner rule: tests longer than a couple of simple clicks go to a session on that machine, not the owner); score with the existing protocol and a second judge | Permission to use the signed-in chat on a named PC, and the chat's data-controls setting stated once; no owner pasting | Result recorded; decides whether the manual route can be called agenda notes |
| C | Contract proposal and handoff note: build prompt, ingest pasted answer, store notes (manual route); availability, preview with one-use consent token, start, cancel, result (Codex route). Mock backend matches | Contract approval and a row in `packages/contracts/APPROVALS.md` | Owner approval |
| D | Manual route UI: Prepare for ChatGPT, privacy line before every first Copy, line and speaker exclusion, numbered parts, paste-back, labelled "Drafted by ChatGPT, pasted by you, checked against the transcript" | Screenshot approval; privacy wording re-confirmed | Slice B result: if the bars are met, offer as agenda notes; if not, only as an unchecked draft and only on the owner's decision |
| E | Codex route backend: detection, account-mode check, isolated run with tools and connectors off, consent token, attested billing consent, usage rule, fake-`codex` tests for every failure row | Decision on the strict-recall shortfall (below) | All consent and containment rules in the hybrid plan; adapter live refusal stays until attested consent is built and reviewed |
| F | Codex route UI: consent dialog, preview, results | Screenshot approval | Slice E merged; recall and second-judge gates |

Slices A, B and C can run in parallel. D waits for B and C. E waits for C. F waits for E.

## What each route needs from the owner

- Manual route: permission for a session to run the slice B pasting in the signed-in chat on a named PC (the owner does not paste), privacy wording, screenshot approval, and the decision whether an unchecked draft is acceptable if the bars are missed.
- Codex route: the decision whether lenient recall (23 of 28, 0 invented) is acceptable for a first release given the strict bar was missed, or whether to refine the prompt first; the attested billing consent wording; screenshot approval. Usage meters are not readable on every setup; the standing usage rule (warn once, never block on missing telemetry) already applies.
- Local route: nothing now. Revisit only if a new model is proposed; any model download needs the owner's OK first.

## Recommendation

Build A now (no risk, shared by all), run B alongside it, and let B's score decide whether D ships as agenda notes or as a labelled draft. Defer E and F until the owner decides on the strict-recall question; they carry the consent and billing work and the most review.

## Out of scope

Audio upload, any Scribe-operated service, API-key routes, automatic or background cloud use, team sharing, Sign in with ChatGPT.
