# Agenda notes: hybrid plan (local default, own-account cloud by opt-in)

Status: proposal for owner approval. No code, contract or privacy change is authorized by this document.
Date: 2026-12-06. Evidence: `docs/research/agenda-notes-upper-bound-20261206.md` (PR 680) and `docs/research/agenda-notes-direction-20261202.md`.

## Why this plan

On four public AMI meetings a strong model reading the whole meeting found 22 of 28 annotated decisions (25 lenient) with 0 of 48 claims invented. The local Qwen3.5 4B and 9B on this hardware miss badly: the windowed pipeline surfaces about 4 of 28 decisions, and whole-meeting reading on the 9B gives 12 claims and one unparseable reply. The owner chose (2026-12-06) a hybrid through the owner's own ChatGPT/Codex account.

## What the user sees

1. **Local by default.** Nothing leaves the machine. Without the cloud option, the feature offers only what the local pipeline can do honestly (source-linked notes the user marks; no invented decisions). The local path stays and improves as small models improve.
2. **Cloud is opt-in per meeting.** A "Summarize with my account" action on a meeting. First use shows a consent dialog naming the recipient (OpenAI, through the user's own ChatGPT or Codex sign-in), what is sent (the transcript text of that meeting, no audio, no other meetings), and what is not promised (no zero-retention promise; see Privacy). The user confirms for that meeting. No standing consent, no automatic fallback, no retry on quota.
3. **Preview before send.** The dialog shows the line count and a way to exclude lines or speakers.
4. **Results are labelled.** Every note links to its source lines; cloud notes say "made with your account"; a note the user rejects is removed.

## Route

Two supported routes exist (research 2026-12-02), in this order of preference:

- **Existing local Codex install** (`codex exec`, documented non-interactive mode, ChatGPT sign-in, structured output, ephemeral local session). Detect executable and version, check login status, require subscription auth (refuse API-key auth), never read or reuse another app's tokens, never install automatically. Run in an empty scratch folder with read-only permissions and tools, web search, plugins and connectors off. Transcript goes through stdin, not arguments.
- **Sign in with ChatGPT (SIWC)** direct flow: only after an eligibility check (Business workspace admin must allow the app; SIWC terms effective 2026-11-04). Not part of the first slices.

If neither is available the cloud action is hidden or shows how to set it up. No other cloud service, no Scribe-operated relay, no browser automation.

## Privacy (what leaves the machine, and what we do not claim)

- Leaves: selected transcript text for one meeting, plus the agenda if the user wrote one. Never audio, never other meetings, never speaker voice data.
- Business plans do not train on inputs by default, but no-training is not no-storage; OpenAI retention applies. The consent dialog says this plainly. We do not claim zero retention.
- The user or their company must have the right to disclose the meeting to OpenAI; a licence alone is not permission. The dialog says so.
- Local record of consent and counts (meeting id, time, line count, route), never transcript text, and no transcript text in logs, telemetry or crash reports.
- Never for the owner's real recordings in testing; all tests use public AMI or invented text.

## Failure modes

| Case                                           | Behaviour                                                    |
| ---------------------------------------------- | ------------------------------------------------------------ |
| Not signed in                                  | Unavailable; show the official sign-in steps                 |
| API-key auth or unclear account                | Refuse; ask the user to sign in with the ChatGPT account     |
| Quota or workspace limit                       | Say which limit and when it resets; no retry, no credits     |
| Timeout, cancel, incomplete or invalid JSON    | Discard the draft, keep existing notes, offer a manual retry |
| Offline                                        | Local path only                                              |
| Model returns a claim with no supporting lines | Dropped by the local citation check before display           |

## Slices (small PRs, each independently reviewed)

1. **Measure the account route (dev-only, public data).** Run the whole-meeting prompt through `codex exec` on the four AMI meetings and score by meaning with an independent judge. This is the gate: the strong-model result above came from a Claude model, so the Codex-routed model must be shown to clear the same bars (under 5% invented, about 80% recall) before anything else is built. If it does not, stop and report.
2. **Contract proposal.** A handoff note in `docs/handoffs/` and, with owner approval and a row in `packages/contracts/APPROVALS.md`, the smallest contract: availability check, start summary for a meeting with an explicit consent token, result and error shapes. Mock backend matches exactly.
3. **Backend service.** Main-process module: Codex detection and login check, isolated scratch run, output schema validation, local citation and number check, consent record. Tests with a fake `codex` executable covering every failure row above.
4. **UI.** Consent dialog, preview, action and results panel on the Recordings or meeting page, following `docs/design/scribe-design-guide.md`; owner approves screenshots before merge.
5. **Local improvement (parallel, optional).** Better local path only if a model measurably clears the bars; use the same judge protocol.

## Owner decisions still needed

- Approve this plan and the privacy wording.
- Approve slice 2's contract shape when it is drafted.
- Whether the first cloud test may sign in with the owner's Codex account on W10 or the Mac (no Scribe install is involved; this uses the existing Codex CLI only if already installed).
- Screenshot approval for slice 4.

## Out of scope

Audio upload, any Scribe-operated service, API-key routes, automatic or background cloud use, team sharing of results.
