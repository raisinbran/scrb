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

## Which account and allowance the tests used (plain statement)

All measured runs used the **Codex CLI** (`codex exec`) signed in with the owner's ChatGPT account, not the ChatGPT chat website and not an API key. The usage readings in this document are the owner's ChatGPT/Codex plan allowance as shown by the Codex status surface (5-hour and weekly windows).

Is there a separate "ChatGPT chat" route with unlimited use? Not one we could establish, and none that an app may use:

- OpenAI's supported ways for an app to use a user's ChatGPT plan are the Codex CLI and SDK (documented non-interactive mode) and Sign in with ChatGPT (SIWC), which sends requests to the public Responses API with the user's own OAuth token. The SIWC terms state that it grants no extra usage ("does not grant extra usage or access to other OpenAI services") and that plan eligibility and usage limits apply. They also forbid asking for passwords or session cookies and limit automation to the user's own activity or expressly authorized background use. Automating the ChatGPT website is not a supported route.
- Press coverage reports that from December 2026 ChatGPT and Codex draw from one shared allowance on Plus, Pro and Business plans (Enterprise reported as unaffected), with lighter "Instant" chat outside the pool. We found no OpenAI statement that chat is unlimited on any plan, and OpenAI's own help pages could not be fetched in this check, so the shared-allowance details are unverified and must be confirmed against the current help pages before any user-facing claim.
- Therefore both the Codex CLI route and a later SIWC route would count against the user's plan allowance. Chat-website usage is not a free alternative.

Owner's observed account behavior (2026-12-06, a Business-type account; not a verified OpenAI guarantee): the account's Usage page reads "Plan limits. Shared across Codex, Work, Workspace Agents, and ChatGPT for Excel. Chat conversations are not included," and the owner reports more than 100 chat conversations a day with no change in the usage meters so far. The owner notes OpenAI has discussed removing unlimited chat and that it may change. We do not rely on it: no supported route lets an app use the chat pool. The Codex CLI and SIWC (Responses API with the user's OAuth token) both count against the plan limits listed on that page, and the SIWC terms say they grant no extra usage or access to other OpenAI services. Using the chat website from an app would mean automating it with a session, which the SIWC terms rule out. So the plan treats every in-app summary as a plan-limit cost, and any "free chat" behavior as something the user can do by hand in ChatGPT with exported text, outside Scribe.

## Consent and containment (must be enforceable, not just displayed)

**Exact outbound payload.** One request per meeting containing only: the system and user prompt text (fixed, versioned), the agenda if the user wrote one, the selected transcript lines with their line numbers and speaker labels as shown in the preview, and nothing else. No audio, no voice profiles, no file names or paths, no other meetings, no account identifiers beyond what the sign-in itself uses. The preview shows this payload verbatim (or the exact line selection plus the fixed prompt).

**One-use consent token.** Created by the main process when the user confirms the preview. It binds: a hash of the exact payload, the meeting id and transcript revision, the destination (OpenAI via the named route), the signed-in account and workspace identity as read at confirm time (a stable identifier from the supported account read, kept only as a salted hash and never as raw credentials or an email; plan type alone is not enough, because two accounts or workspaces can share a plan), and the purpose ("agenda notes"). It is single use and short-lived. Before sending, the backend recomputes the payload hash, transcript revision and account state; if any differs (transcript edited, lines changed, account or workspace identity changed, token spent or expired). If the supported route does not expose a stable account or workspace identifier, or an identity change cannot be detected, the feature fails closed and sends nothing from a private meeting. Whether the Codex account read exposes such an identifier is unverified and is the first thing slice 3 must check; the test switches between two accounts on the same plan before dispatch and must see the send refused. the send is refused and the user must confirm again. The UI never sends text itself; it can only present a token.

**No paid-credit use, enforceably.** A ChatGPT sign-in does not by itself prevent a request from drawing paid credits: OpenAI's help article on using a plan in other apps says credit use after the included allowance runs out is possible if the user has allowed it, is off by default, can be limited per app (a weekly app limit below 100% prevents credit use for that app) and can be switched off, and that automatic credit purchases can cause charges. The Codex CLI shows no credit-use state. That setting governs partner apps (the SIWC route). The native Codex route is different: OpenAI's guidance says Codex can draw available credits automatically after the included limits, and workspace billing can differ, so a partner-app setting is not evidence that native Codex cannot incur charges, and a user checkbox about the wrong setting does not satisfy this gate. Therefore each route needs its own verified no-charge condition before any send: for SIWC, a per-app weekly limit below 100% or credit use for apps confirmed off; for native Codex, a supported route-specific restriction or a verified no-charge account state including workspace billing, and where neither is available the Codex route is refused for live use (no bypass). A usage-limit response is shown and never retried, and credits are never purchased or enabled by the app. A supervised public-data proof may proceed only with an applicable verified no-charge condition. Sign in with ChatGPT identity consent alone is not plan-use authorization: the later SIWC route needs its eligibility check and a separate plan-use authorization for this app.

**Route enforcement before any private data.** The first slices only ever run on public data. Before any private transcript is allowed, the route must be demonstrated, in tests and on a real install, to: verify via the supported account status that the sign-in is a ChatGPT account and refuse API-key or unknown modes (the dev adapter in PR 682 does this check before and after every prompt and removes API-key variables from the child environment); run with no tools, connectors, plugins, MCP servers, shell or web search available to the model, confirmed by configuration inspection and a negative test (a prompt that asks for a file read must fail); and keep the working directory empty. An empty directory and read-only sandbox alone do not prove isolation, and the plan does not rely on them.

## Route

Two supported routes exist (research 2026-12-02), in this order of preference:

- **Existing local Codex install** (`codex exec`, documented non-interactive mode, ChatGPT sign-in, structured output, ephemeral local session). Detect executable and version, check login status, require subscription auth (refuse API-key auth), never read or reuse another app's tokens, never install automatically. Run in an empty scratch folder with read-only permissions and tools, web search, plugins and connectors off. Transcript goes through stdin, not arguments.
- **Sign in with ChatGPT (SIWC)** direct flow: only after an eligibility check (plan and workspace eligibility are unverified, and a workspace admin setting is confirmed to be required and stays off for the owner; blocked, see slice 3b; SIWC terms effective 2026-11-04). Dropped; see slice 3b.

If neither is available the cloud action is hidden or shows how to set it up. No other cloud service, no Scribe-operated relay, no browser automation.

## Privacy (what leaves the machine, and what we do not claim)

- Leaves: selected transcript text for one meeting, plus the agenda if the user wrote one. Never audio, never other meetings, never speaker voice data.
- Business plans do not train on inputs by default, but no-training is not no-storage; OpenAI retention applies. The consent dialog says this plainly. We do not claim zero retention.
- The user or their company must have the right to disclose the meeting to OpenAI; a licence alone is not permission. The dialog says so.
- Local record of consent and counts (meeting id, time, line count, route), never transcript text, and no transcript text in logs, telemetry or crash reports.
- Never for the owner's real recordings in testing; all tests use public AMI or invented text.

## Failure modes

| Case                                                 | Behaviour                                                                       |
| ---------------------------------------------------- | ------------------------------------------------------------------------------- |
| Not signed in                                        | Unavailable; show the official sign-in steps                                    |
| API-key auth or unclear account                      | Refuse; ask the user to sign in with the ChatGPT account                        |
| Quota or workspace limit                             | Say which limit and when it resets; no retry, no credits                        |
| Timeout, cancel, incomplete or invalid JSON          | Discard the draft, keep existing notes, offer a manual retry                    |
| Offline                                              | Local path only                                                                 |
| Model returns a claim with an invalid cite or number | Dropped by local range and number validation (not a proof of support)           |
| Model returns a claim its lines do not support       | Not caught by validation; see Grounding below. Shown only as a reviewable draft |

## Grounding and what "checked" means

Two different checks, never conflated:

1. **Structural validation (local, deterministic):** the cited line range exists in the meeting, numbers and dates in a claim appear in the cited lines, the kind is allowed, duplicates and fragments are removed. This catches malformed output and some inventions. It does not show that a claim is supported.
2. **Semantic support (not yet solved):** whether the cited lines actually say what the claim says. The dev runs relied on an independent judge. Before this ships there must be a measured support check (a local entailment check or a second pass) with an acceptance criterion, for example at most 5% of displayed claims unsupported on a fixed judged set, and the result must be reported honestly. Until then every generated claim is labelled a draft the user reviews against its source lines, can edit or reject, and is never presented as a verified record. On any failure the existing notes are kept unchanged.

## Measured on the account route (slice 1, 2026-12-06, public AMI meetings only)

Setup: the Codex build bundled in the ChatGPT app on the owner's Mac, signed in with a ChatGPT account (plan reported as team), run by `codex exec` (adapter in PR 682). Four meetings of 400 to 1,601 lines (about 4.2k to 12.9k prompt tokens). One independent judge session read every cited line range of all 241 claims and matched them one-to-one to the 28 annotated decisions.

| Setting                    | Strict /28 | Lenient /28 | Claims | Invented | Partial | Time per meeting |
| -------------------------- | ---------- | ----------- | ------ | -------- | ------- | ---------------- |
| gpt-6.2-sol, low effort    | 14         | 23          | 79     | 0        | 2       | 13 to 26 s       |
| gpt-6.2-sol, medium effort | 15         | 23          | 84     | 0        | 3       | 20 to 42 s       |
| gpt-6.2-astra, low effort  | 13         | 21          | 78     | 0        | 4       | 14 to 28 s       |

High effort was not run on any model.

Reading: no invented claims in any setting (the under-5% bar is met). About 80% recall is met only on the lenient reading (same topic, close enough) by the two sol settings; the strict reading (22 of 28) is met by none. Caveats: the annotated decisions are long multi-speaker spans (up to about 120 lines), so a sentence-level claim cannot match one strictly; the earlier Claude result (22 strict, 25 lenient) was judged by a different judge session, so the two are not directly comparable. Like-for-like judging of both on one rubric is required before any acceptance decision, and the strict recall bar (22 of 28 is 78.6%; the bar needs 23) was not met by any Codex setting. Four meetings and one judge.

### Second round: High effort on gpt-6-luna and a second prompt (2026-12-06)

Same four meetings, same judge rubric, judged together with the earlier run so all rows share one rubric. Gold-span overlap counts gold decisions whose annotated span overlaps a claim's cited range.

| Setting                                             | Strict /28 | Lenient /28 | Claims | Invented | Gold-span overlap /28 | 5-hour allowance points |
| --------------------------------------------------- | ---------- | ----------- | ------ | -------- | --------------------- | ----------------------- |
| gpt-6.2-sol low, prompt v1 (earlier run, re-judged) | 14         | 23          | 79     | 0        | 21                    | earlier run             |
| gpt-6-luna high, prompt v1                          | 12         | 15          | 55     | 0        | 17                    | +1                      |
| gpt-6.2-sol low, prompt v2                          | 10         | 16          | 97     | 0        | 17                    | +3                      |
| gpt-6-luna high, prompt v2                          | 6          | 9           | 42     | 0        | 11                    | +0                      |

Reading: within this round, gpt-6.2-sol at low effort with the original prompt is the best on strict and lenient. Across all settings tried, sol at medium effort with the original prompt had one more strict match (15 versus 14) and tied on lenient (23), so low is a reasonable provisional default because of the lenient tie and lower time, not because it is best on strict recall. Luna at High did not help (and missed two of the four meetings entirely); the second prompt made both models worse, including many claims dropped by validation. Invented claims stayed at 0 everywhere. Allowance readings are whole percentages on a shared allowance, too coarse to compare settings. Usage and cost numbers remain exploratory.

Provisional default therefore stays gpt-6.2-sol at low effort with prompt v1. One round of prompt change is not a refinement strategy: the next refinement should target the specific miss pattern (strict matches lost to long annotated spans; hedged claims) with the judge rubric fixed, not a wholesale prompt rewrite.

### Usage cost (percent of the user's allowance)

Whole-percent readings before and after each setting, four meetings each, on a shared allowance, so rough:

- sol low: about 4 points of the 5-hour window for four meetings, weekly unchanged.
- sol medium: about 3 points, weekly +1.
- astra low: 14 points (unexplained, possibly other use during the run); do not rely on it.

Rule of thumb: about 1 point of the 5-hour window and well under 1 point of the weekly allowance per meeting on sol. Each call also carries about 15k tokens of fixed Codex overhead, so short and long meetings cost about the same. This is an exploratory observation from one account on one plan, read as rounded percentages on a shared allowance. It is not a product promise: the UI will not state a typical cost until repeatable measurements through a supported usage surface exist (several accounts and plans, repeated runs, other usage controlled). The app may show the account's own remaining allowance where the supported surface exposes it. Re-measure when the model list or plan limits change.

### Model and effort

Offer the model list the account exposes. Default: gpt-6.2-sol at low effort (the High-effort test of gpt-6-luna was run and did not beat it; see the second round). Evidence: sol low and sol medium tie on lenient recall (23 of 28) and invented (0); medium gains one strict match and costs about 1.5 times the time, which is within noise on four meetings. astra was no better and was the most expensive reading. Effort above medium is not offered by default; a "more thorough" choice may be offered up to medium. High was tested once on gpt-6-luna (owner exception) and did not beat the default; it stays off by default.

### Account type in the consent dialog

What the sign-in exposes (supported app-server account read): signed in with ChatGPT, and the plan name (here "team"). It does not expose retention, training or data-sharing settings, and no supported field does. Therefore the dialog:

1. Shows "Signed in with ChatGPT, <plan> plan" from the account read.
2. For Business, Team or Enterprise or Edu plans, adds: "OpenAI states that content from these plans is not used for training by default. Scribe cannot verify your workspace settings; your administrator controls them." Labelled as OpenAI's published default, with a link to OpenAI's page.
3. For personal plans or an unknown plan, adds: "Personal accounts may use content to improve models depending on your ChatGPT data controls. Check your settings before sending." Offers no cloud send until the user acknowledges.
4. Never says "no training" as a fact, and never claims zero retention.

## Slices (small PRs, each independently reviewed)

1. **Measure the account route (dev-only, public data). Done**, adapter in PR 682. Completed work: a first round (three settings) and a second round (luna High and a second prompt), all judged on one rubric; 0 invented in every run; best was gpt-6.2-sol low with the first prompt (14 strict, 23 lenient of 28). The owner (2026-12-06) accepts lenient recall of about 82% with no invented claims as good enough to build on and expects refinement. This is a provisional owner acceptance, not a release gate result.
   Unresolved release gates (still open before any shipped use): the strict recall shortfall (23 of 28 needed, best was 15); reproduction of the 0-invented judgment by a second independent judge; the semantic support check and its acceptance criterion; account and workspace binding; the credit-use condition; tool isolation verification on a real install.
2. **Contract proposal.** A handoff note in `docs/handoffs/` and, with owner approval and a row in `packages/contracts/APPROVALS.md`, the smallest contract: availability check (account type, route state), prepare a preview (returns the exact payload and a one-use consent token bound as described above), start a summary with that token only, cancel, result (draft claims with cited ranges and validation flags) and fixed error codes. Mock backend matches exactly.
3. **Backend service.** Main-process module: Codex detection and account-mode check, isolated run with tools and connectors off (verified, see Route enforcement), token validation, output schema validation, structural validation and the semantic support check once it exists, consent record. Tests with a fake `codex` executable covering every failure row above, a changed-payload test that must invalidate the token, and a negative tool-access test.
   3b. **Sign in with ChatGPT (SIWC) route, dropped (owner decision 2026-12-06, superseding the earlier decision to plan it; see Status at the end of this item).** The in-app route that does not need a separate Codex install. Steps: (a) eligibility and registration check against OpenAI's SIWC documentation and terms (effective 2026-11-04). What the current public pages say (read 2026-12-06): registration is dynamic on first sign-in (a client id is issued for the user and the selected workspace, no client secret or partner key for the direct flow, the app supplies its own name and a stable host identifier); a valid ID token alone does not authorize plan usage, which needs the separately granted plan-use scope; the quickstart says plan usage is available to all open-source partners and selected private clients, that sign-in is currently available to selected commercial partners in a limited trial, and that eligible Plus and Pro users can use their plan in participating apps. What the pages do NOT say, and so is unverified: whether Business, Team or Enterprise workspaces are eligible, whether a workspace admin must approve or is notified, whether an admin can see or audit which apps a member connected, and whether Scribe qualifies as an open-source or locally hosted app (its repository is public; its licence and OpenAI's meaning of the term have not been checked). An earlier note in this plan said a workspace admin must allow the app under External access. That is now confirmed by a real failure (2026-12-06, see `docs/research/chatgpt-signin-admin-block-20261206.md`): the owner's Business-type workspace refused the sign-in with `3p_delegated_access_policy_denied`, and the owner has decided to plan on that setting staying off; (b) a dev-only proof on public data through the documented flow (browser authorization with both sign-in and plan-use consent, callback, account, scope and expiry validation), calling the public Responses API with `store: false` and `stream: true`, counting a request successful only after `response.completed`, and handling `response.failed`, `response.incomplete`, explicit errors, interrupted streams and the documented usage-limit errors separately; model choices come from the signed-in account's `/v1/models` list (visibility `list`) and are refreshed when the account changes; (c) token storage local and user-controlled only, never remote or in a managed environment, with revocation and disconnect; never ask for passwords or session cookies; (d) the same consent token, payload preview, account and workspace binding, route-specific no-charge condition, validation, draft labelling and failure behaviour as the Codex route, so the two routes sit behind one interface; (e) no background use without separate express consent. The steps below are kept as reference only. The Codex route stays the cloud route. **Status: DROPPED as a planned route (2026-12-06, owner decision).** The owner's workspace refuses the sign-in (`3p_delegated_access_policy_denied`) because the admin setting "Global Admin Console → External access → All Open Source Software (OSS) → Use ChatGPT plan" is off. The repo owner is not the workspace admin, and the admin is not expected to approve third-party access to the business account, so the setting stays off. Only users with a personal OpenAI account would avoid this, and few are expected, so the route is low value and is not kept as a planned feature or scheduled. The Codex CLI route (or the local pipeline) is the cloud path for Scribe. If sign-in is ever attempted and refused, the app must show a clear message.
4. **UI.** Consent dialog, preview, action and results panel on the Recordings or meeting page, following `docs/design/scribe-design-guide.md`; owner approves screenshots before merge.
5. **Local improvement (parallel, optional).** Better local path only if a model measurably clears the bars; use the same judge protocol.

## Owner decisions still needed

- Approve this plan and the privacy wording (approved by the owner 2026-12-06 before these review revisions; re-confirm the added account-binding and credit rules).
- Approve slice 2's contract shape when it is drafted.
- Whether lenient recall of 82% with 0 invented is acceptable for a first release, given the strict bar was missed.
- Whether to pursue the next refinement (targeting strict misses with a fixed rubric) before or alongside slices 2 and 3.
- Screenshot approval for slice 4.

## Out of scope

Audio upload, any Scribe-operated service, API-key routes, automatic or background cloud use, team sharing of results.
