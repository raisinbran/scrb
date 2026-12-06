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

## Measured on the account route (slice 1, 2026-12-06, public AMI meetings only)

Setup: the Codex build bundled in the ChatGPT app on the owner's Mac, signed in with a ChatGPT account (plan reported as team), run by `codex exec` (adapter in PR 682). Four meetings of 400 to 1,601 lines (about 4.2k to 12.9k prompt tokens). One independent judge session read every cited line range of all 241 claims and matched them one-to-one to the 28 annotated decisions.

| Setting                    | Strict /28 | Lenient /28 | Claims | Invented | Partial | Time per meeting |
| -------------------------- | ---------- | ----------- | ------ | -------- | ------- | ---------------- |
| gpt-6.2-sol, low effort    | 14         | 23          | 79     | 0        | 2       | 13 to 26 s       |
| gpt-6.2-sol, medium effort | 15         | 23          | 84     | 0        | 3       | 20 to 42 s       |
| gpt-6.2-astra, low effort  | 13         | 21          | 78     | 0        | 4       | 14 to 28 s       |

High effort was not run on any model.

Reading: no invented claims in any setting (the under-5% bar is met). About 80% recall is met only on the lenient reading (same topic, close enough) by the two sol settings; the strict reading (22 of 28) is met by none. Caveats: the annotated decisions are long multi-speaker spans (up to about 120 lines), so a sentence-level claim cannot match one strictly; the earlier Claude result (22 strict, 25 lenient) was judged by a different judge session, so the two are not directly comparable. A like-for-like judging of both on one rubric is still owed. Four meetings and one judge.

### Usage cost (percent of the user's allowance)

Whole-percent readings before and after each setting, four meetings each, on a shared allowance, so rough:

- sol low: about 4 points of the 5-hour window for four meetings, weekly unchanged.
- sol medium: about 3 points, weekly +1.
- astra low: 14 points (unexplained, possibly other use during the run); do not rely on it.

Rule of thumb: about 1 point of the 5-hour window and well under 1 point of the weekly allowance per meeting on sol. Each call also carries about 15k tokens of fixed Codex overhead, so short and long meetings cost about the same. The app should show "typically about 1% of your 5-hour allowance" and read the real figure from the account where the supported surface allows. This is one account on one plan; other plans differ. Re-measure when the model list or plan limits change.

### Model and effort

Offer the model list the account exposes and default to gpt-6.2-sol at low effort. Evidence: sol low and sol medium tie on lenient recall (23 of 28) and invented (0); medium gains one strict match and costs about 1.5 times the time, which is within noise on four meetings. astra was no better and was the most expensive reading. Effort above medium is not offered by default; a "more thorough" choice may be offered up to medium. High is untested and stays off until measured.

### Account type in the consent dialog

What the sign-in exposes (supported app-server account read): signed in with ChatGPT, and the plan name (here "team"). It does not expose retention, training or data-sharing settings, and no supported field does. Therefore the dialog:

1. Shows "Signed in with ChatGPT, <plan> plan" from the account read.
2. For Business, Team or Enterprise or Edu plans, adds: "OpenAI states that content from these plans is not used for training by default. Scribe cannot verify your workspace settings; your administrator controls them." Labelled as OpenAI's published default, with a link to OpenAI's page.
3. For personal plans or an unknown plan, adds: "Personal accounts may use content to improve models depending on your ChatGPT data controls. Check your settings before sending." Offers no cloud send until the user acknowledges.
4. Never says "no training" as a fact, and never claims zero retention.

## Slices (small PRs, each independently reviewed)

1. **Measure the account route (dev-only, public data). Done**, see above; adapter in PR 682. Result: 0 invented, lenient recall 82%, strict 54%. The owner decides whether that is good enough to proceed or whether a better prompt or a like-for-like judging comes first.
2. **Contract proposal.** A handoff note in `docs/handoffs/` and, with owner approval and a row in `packages/contracts/APPROVALS.md`, the smallest contract: availability check, start summary for a meeting with an explicit consent token, result and error shapes. Mock backend matches exactly.
3. **Backend service.** Main-process module: Codex detection and login check, isolated scratch run, output schema validation, local citation and number check, consent record. Tests with a fake `codex` executable covering every failure row above.
4. **UI.** Consent dialog, preview, action and results panel on the Recordings or meeting page, following `docs/design/scribe-design-guide.md`; owner approves screenshots before merge.
5. **Local improvement (parallel, optional).** Better local path only if a model measurably clears the bars; use the same judge protocol.

## Owner decisions still needed

- Approve this plan and the privacy wording.
- Approve slice 2's contract shape when it is drafted.
- Whether lenient recall of 82% with 0 invented is acceptable for a first release, given the strict bar was missed.
- Whether to spend one more round on a prompt that asks for explicit decisions with the deciding lines, judged like-for-like against the Claude run.
- Screenshot approval for slice 4.

## Out of scope

Audio upload, any Scribe-operated service, API-key routes, automatic or background cloud use, team sharing of results.
