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
- Therefore the Codex CLI route (and SIWC, were it available) would count against the user's plan allowance. Chat-website usage is not a free alternative.

Owner's observed account behavior (2026-12-06, a Business-type account; not a verified OpenAI guarantee): the account's Usage page reads "Plan limits. Shared across Codex, Work, Workspace Agents, and ChatGPT for Excel. Chat conversations are not included," and the owner reports more than 100 chat conversations a day with no change in the usage meters so far. The owner notes OpenAI has discussed removing unlimited chat and that it may change. We do not rely on it: no supported route lets an app use the chat pool. The Codex CLI and SIWC (Responses API with the user's OAuth token) both count against the plan limits listed on that page, and the SIWC terms say they grant no extra usage or access to other OpenAI services. Using the chat website from an app would mean automating it with a session, which the SIWC terms rule out. So the plan treats every in-app summary as a plan-limit cost, and any paid-plan chat behavior ("free chat" in earlier drafts) as something the user can do by hand in ChatGPT with exported text, outside Scribe.

## Consent and containment (must be enforceable, not just displayed)

**Exact outbound payload.** One request per meeting containing only: the system and user prompt text (fixed, versioned), the agenda if the user wrote one, the selected transcript lines with their line numbers and speaker labels as shown in the preview, and nothing else. No audio, no voice profiles, no file names or paths, no other meetings, no account identifiers beyond what the sign-in itself uses. The preview shows this payload verbatim (or the exact line selection plus the fixed prompt).

**One-use consent token.** Created by the main process when the user confirms the preview. It binds: a hash of the exact payload, the meeting id and transcript revision, the destination (OpenAI via the named route), the signed-in account and workspace identity as read at confirm time (a stable identifier from the supported account read, kept only as a salted hash and never as raw credentials or an email; plan type alone is not enough, because two accounts or workspaces can share a plan), and the purpose ("agenda notes"). It is single use and short-lived. Before sending, the backend recomputes the payload hash, transcript revision and account state; if any differs (transcript edited, lines changed, account or workspace identity changed, token spent or expired). If the supported route does not expose a stable account or workspace identifier, or an identity change cannot be detected, the feature fails closed and sends nothing from a private meeting. Whether the Codex account read exposes such an identifier is unverified and is the first thing slice 3 must check; the test switches between two accounts on the same plan before dispatch and must see the send refused. After a refusal the user must confirm again. The UI never sends text itself; it can only present a token.

**Paid-credit risk (an attestation is not enforceable assurance).** A ChatGPT sign-in does not by itself prevent a request from drawing paid credits: OpenAI's help article on using a plan in other apps says credit use after the included allowance runs out is possible if the user has allowed it, is off by default, can be limited per app (a weekly app limit below 100% prevents credit use for that app) and can be switched off, and that automatic credit purchases can cause charges. The Codex CLI shows no credit-use state. That setting governs partner apps (the SIWC route). The native Codex route is different: OpenAI's guidance says Codex can draw available credits automatically after the included limits, and workspace billing can differ, so a partner-app setting is not evidence that native Codex cannot incur charges, and a user checkbox about the wrong setting does not satisfy this gate. The release gate for the native Codex route is therefore the attested-consent step below, not a verifier. Owner decision 2026-12-06: no supported verifier exists, so the native Codex no-charge condition for live use is an explicit attested consent, accepted as a stated residual risk (a user who confirms wrongly bears it). Because no supported verifier exists, the attested consent step (with disclosed residual risk) takes the place of a native verifier as the only billing and no-charge prerequisite for the Codex route. Every other applicable security, privacy and quality gate stays in force: tool and connector isolation, verified account and workspace binding, payload preview and consent, the accuracy and semantic-support evaluation, and independent review before private use. The consent step is shown before any meeting is sent and not before: (1) a clear warning that the send uses the user's own ChatGPT plan usage and that, where the app cannot obtain it, usage and remaining balance cannot be shown (usage is shown whenever the CLI reports it); (2) what will be sent, from the payload preview; (3) a confirmation, in the user's own words of the setting, that credits and automatic top-up are off for the workspace they sign in with, recorded locally with the date and the account and workspace binding, and asked again every 30 days or when the account changes; (4) a usage-limit response is shown and never retried, and credits are never purchased or enabled by the app. **Standing usage rule (owner policy 2026-12-06, applies to every route):** usage visibility is strongly preferred but is not a hard prerequisite. Show plan usage and remaining allowance whenever a supported surface makes it available; if the app cannot obtain it, the feature may still be used once the user has received at least one clear warning that usage and remaining balance cannot be shown and that the action may consume their plan allowance. Missing usage telemetry alone never causes a blanket refusal. This is separate from disclosure and consent for sending transcript data and from the paid-credit and billing safeguards above; the warning is not proof that no charges can occur. This is an attestation and not a verified check, so it needs its own independent review before the adapter's live refusal is lifted, and the refusal stays until then. A supervised public-data proof uses the same consent step.

**Route enforcement before any private data.** The first slices only ever run on public data. Before any private transcript is allowed, the route must be demonstrated, in tests and on a real install, to: verify via the supported account status that the sign-in is a ChatGPT account and refuse API-key or unknown modes (the dev adapter in PR 682 does this check before and after every prompt and removes API-key variables from the child environment); run with no tools, connectors, plugins, MCP servers, shell or web search available to the model, confirmed by configuration inspection and a negative test (a prompt that asks for a file read must fail); and keep the working directory empty. An empty directory and read-only sandbox alone do not prove isolation, and the plan does not rely on them.

## Route

Cloud routes considered (research 2026-12-02). The local model is a separate, no-account path. Status and preference: Codex CLI is kept open but not preferred, SIWC is dropped, and the manual copy-paste route is a fallback:

- **Existing local Codex install** (`codex exec`, documented non-interactive mode, ChatGPT sign-in, structured output, ephemeral local session). Detect executable and version, check login status, require subscription auth (refuse API-key auth), never read or reuse another app's tokens, never install automatically. Run in an empty scratch folder with read-only permissions and tools, web search, plugins and connectors off. Transcript goes through stdin, not arguments.
- **Sign in with ChatGPT (SIWC)** direct flow: dropped as a build slice (owner decision 2026-12-06). A live attempt on the owner's Business workspace was refused with `3p_delegated_access_policy_denied`: the workspace admin console (External access, All Open Source Software, Use ChatGPT plan) blocks the route, and the plan does not assume that setting will change. Nothing here depends on it.

- **Manual copy-paste route (no-account fallback; owner idea 2026-12-06, details in the section below).** The app builds a prompt and transcript parts, the user pastes them into the ChatGPT website themselves (named "ChatGPT paid-plan chat" in this plan: the chat that comes with a paid ChatGPT or Codex plan and does not draw on the shared Codex limits; the "ChatGPT free tier" is the separate no-subscription service), and may paste the answer back. It needs no account integration, so it has no credit, admin-policy or sign-in issue.

If no route is available the cloud action is hidden or shows how to set it up. No other cloud service, no Scribe-operated relay, no browser automation.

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

## Local model memory: is it only VRAM, or does RAM matter?

Short answer: memory is the limit, but which memory depends on the machine. Anything not marked "measured" here is a general rule of thumb and unverified for these exact machines.

- **Discrete GPU (Windows with an NVIDIA card, for example the W10 laptop and Regiurn).** Fast inference needs the model weights and the context cache in the card's VRAM. System RAM does matter in one way: the runtime can keep some layers in RAM and run them on the CPU (partial offload), so a model larger than VRAM can still run, but much more slowly because those layers run at CPU and memory-bus speed. VRAM sets the fast ceiling, and RAM sets the slow ceiling.
- **Apple Silicon (the Mac, an M5 Air).** Memory is unified: the CPU and GPU share the same RAM, there is no separate VRAM, and the budget is total RAM minus what the operating system, the app and other programs hold (macOS also caps how much of it the GPU may use by default, unverified for this Mac). The owner's Mac has 16 GB (`docs/handoffs/planner-handoff-20261115.md`; `docs/plans/summaries.md` repeats it). It also throttles when hot, which slows long runs.
- **Rule of thumb for weights (unverified):** a model at 4-bit quantization (the Q4_K_M files used here) needs roughly 0.55 to 0.6 bytes per parameter, so a 4B model is about 2.5 GB and a 9B about 5.5 GB, before the context cache. Larger quantizations cost more per parameter and lose less accuracy.
- **Context cache grows with the transcript.** Reading a whole meeting in one prompt needs a long context, and the cache memory grows with its length (the amount depends on the model's design, unverified here). A model that fits for a short prompt can fail on a long meeting.
- **Mixture-of-experts models** run fast for their size but still need every weight in memory, so memory use follows the total parameter count, not the active count (general rule, unverified here).
- **The machines, as already documented in the repo** (not re-read from the machines in this work): Mac M5 MacBook Air, 10 cores, 16 GB unified memory (`docs/handoffs/planner-handoff-20261115.md`); Regiurn i7-14700K, 32 GB RAM, RTX 3080 with 12 GB VRAM; BCHEN-W10 Xeon W-11855M, 64 GB RAM, RTX A3000 Laptop with 6 GB VRAM (the last two in `docs/plans/outline-local-model-test.md` section 2, which also sets the minimum spec to the weakest machine). The 3080 comes in 10 GB and 12 GB versions, and the 12 GB figure is that plan's, so it is unverified until read from Regiurn.
- **What fits, by the rules above (unverified except where marked measured):**

| Machine                   | Fast memory                     | Measured here      | Likely fits at Q4                                                                                                        | Needs offload or is too big                          |
| ------------------------- | ------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------- |
| Mac, 16 GB unified        | about 16 GB minus OS and apps   | 9B Q4_K_M ran      | up to roughly 9B comfortably; about 14B is borderline once the macOS share, the app and a long-meeting cache are counted | 30B-class models                                     |
| Regiurn, RTX 3080 12 GB   | 12 GB VRAM, 32 GB RAM behind it | none for this task | about 14B (the plan's "tier 2"), with the meeting-length cache the main risk                                             | 30B-class models only with heavy CPU offload, slowly |
| BCHEN-W10, RTX A3000 6 GB | 6 GB VRAM, 64 GB RAM behind it  | 4B Q4_K_M ran      | 4B; 7 to 8B is borderline                                                                                                | 14B and up only with CPU offload, slowly             |

- **Result so far:** the 4B (W10) and 9B (Mac) models did not reach the accuracy bars on the four public AMI meetings. Whether a 14B-class model on Regiurn does is the next local test. The first step there is to read Regiurn's real VRAM, and running it needs Regiurn, which is away until the owner's stated return.

## Manual copy-paste route (no-account fallback)

Owner idea (2026-12-06): where no account route is available, the app prepares a refined prompt plus the transcript text for the user to copy into ChatGPT, and the user may paste the answer back. **Naming (owner clarification 2026-12-06):** "ChatGPT paid-plan chat" means the chat included with a paid ChatGPT or Codex plan; "ChatGPT free tier" means the no-subscription service. The route targets paid-plan chat users first. The owner reports (own and peers' experience, not an OpenAI statement, not re-researched here) that paid-plan chat has no attachment restrictions and no temporary lockouts, while the free tier reportedly cannot attach files and locks out after many quick messages. The free tier is a best-effort case, where the numbered pasted parts design still applies. Everything below is a design to evaluate. Nothing is built, and nothing here has been measured on either chat's model, which is unknown and may be weaker than the Codex route's.

**What the user does.** Open "Prepare for ChatGPT" on a meeting, read the privacy line, press Copy, paste into ChatGPT, press Copy on the reply, and paste it into Scribe. For a long meeting the app offers numbered parts (Part 1 of 3), each with its own Copy button.

**Privacy (must be shown before the first Copy, every time).** The transcript leaves this computer by the user's own action, into a service Scribe does not control. Whether free-tier chats may be used to improve models depends on the user's ChatGPT data settings, which the free-tier help page read on 2026-12-06 does not address (paid-plan terms were not checked), so the notice says "check your ChatGPT data controls, or use a temporary chat" without claiming either behavior (unverified). The user can exclude lines or speakers first, exactly as in the account route's preview.

**Prompt design for the chats' limits (unverified numbers marked).**

- For the free tier only, the help pages read on 2026-12-06 say a free user may upload 3 files a day, with a per-file cap of 2 million tokens, and give no numeric message or context limit (the owner reports no file upload at all on the free tier, which conflicts with that page, so the free-tier limits are unsettled). Paid-plan chat limits were not researched; the owner observes no blockers. In both cases the real usable context is not known, and an attached file may be searched in pieces rather than read whole (general behavior, unverified). Whole-meeting extraction needs the whole text, so pasted text in parts is the primary design, and a file attachment is only an option for short meetings.
- Parts are sized in characters, with a conservative default (a starting point of about 6,000 words, to be set from the measurement below), at speaker-turn boundaries, with a few lines repeated at each boundary so a decision spanning a boundary is not lost. Line numbers (L1, L2, ...) are global across parts, so ranges always refer to the real transcript.
- Every part carries the same instructions: the same task and rules as the whole-meeting prompt used in the research runs (decisions as outcomes, actions with an owner, tentative items; never invent; one sentence per claim; cite the line range), the exact output format, and "reply with only the JSON in one code block, no other text".
- The output format is the research runs' claim list: kind, line range, one-sentence claim. A final pasted-back reply is one JSON block per part.

**Paste-back (worth building only if it is checked, otherwise the user gets unsaved text).**

- Parser: accepts a code fence or bare JSON, ignores text around it, and returns fixed error codes (not JSON, wrong shape, line range outside this part). The existing parser used by the research runs already does this and is the starting point.
- Validation: each claim goes through the same structural checks and the same grounding checks as the other routes (range exists, numbers and names in the claim appear in the cited lines, near-duplicates merged across parts). Claims that fail are shown as unchecked or dropped, never silently kept.
- Storage: accepted claims are saved with the meeting, labelled "Drafted by ChatGPT, pasted by you, checked against the transcript", with the part and date, and are editable. The semantic support gap in the grounding section applies here exactly as elsewhere.
- Without paste-back, the route is only a prompt generator. That alone is a convenience, not an agenda notes feature.

**Accuracy gate.** The paid-plan chat's output (and the free tier's, if it is offered) must clear the same bars (under 5% invented, at least 23 of 28 decisions on the four public AMI meetings) before this route is offered as agenda notes. The measurement is manual: paste the public AMI meetings, in the app's parts, into the paid-plan chat, paste the replies back, and judge with the same protocol. It costs the owner some paste time and no account setup. If it misses the bars, the route can still be offered only as an unchecked draft with that stated plainly, and the owner decides.

**Where it fits in the build order.** The prompt builder, the part splitter, the paste-back parser and the grounding checks are all backend code with no network. They are reusable by every route, since the Codex route also needs the same parser and grounding, so they belong in the backend slice and the contract proposal (slice 2) should include "build prompt", "ingest pasted answer" and "store notes". The copy and paste UI comes in the UI slice. The route can be built before the account routes since it needs no consent attestation and no live service, only the privacy line. It ships as agenda notes only after it clears the accuracy gate above; if it misses, it may ship only as an unchecked draft, labelled as such, on the owner's decision. The same grounding checks apply to every route.

## Slices (small PRs, each independently reviewed)

1. **Measure the account route (dev-only, public data). Done**, adapter in PR 682. Completed work: a first round (three settings) and a second round (luna High and a second prompt), all judged on one rubric; 0 invented in every run; best was gpt-6.2-sol low with the first prompt (14 strict, 23 lenient of 28). The owner (2026-12-06) accepts lenient recall of about 82% with no invented claims as good enough to build on and expects refinement. This is a provisional owner acceptance, not a release gate result.
   Unresolved release gates (still open before any shipped use): the strict recall shortfall (23 of 28 needed, best was 15); reproduction of the 0-invented judgment by a second independent judge; the semantic support check and its acceptance criterion; account and workspace binding; the credit-use condition; tool isolation verification on a real install.
2. **Contract proposal.** A handoff note in `docs/handoffs/` and, with owner approval and a row in `packages/contracts/APPROVALS.md`, the smallest contract: availability check (account type, route state), prepare a preview (returns the exact payload and a one-use consent token bound as described above), start a summary with that token only, cancel, result (draft claims with cited ranges and validation flags) and fixed error codes. Mock backend matches exactly.
3. **Backend service.** Main-process module: Codex detection and account-mode check, isolated run with tools and connectors off (verified, see Route enforcement), token validation, output schema validation, structural validation and the semantic support check once it exists, consent record. Tests with a fake `codex` executable covering every failure row above, a changed-payload test that must invalidate the token, and a negative tool-access test. The route-independent pieces come first and are shared by every route: the part splitter, the prompt builder, the pasted-answer parser and the grounding checks (see the manual copy-paste section), so the no-account route can ship without any account code.
   3b. **Sign in with ChatGPT (SIWC) route: dropped (owner decision 2026-12-06).** The first live proof was refused by the workspace policy named above, so no slice is planned on this route and the dev-only proof script was left unmerged. If the setting ever changed, the notes from the eligibility check (dynamic registration with a `urn:uuid` host id, separate plan-use scope, `store: false` and `stream: true`, success only after `response.completed`) would be the starting point, but that is not a plan. The routes that remain are the local model (below the accuracy bars on the tested hardware) and the Codex CLI route (kept open by owner decision 2026-12-06 but not the preferred route: it spends plan usage without showing the user how much was used or how much remains, so the app shows plan usage and remaining allowance whenever a supported surface makes it available (see the standing usage rule in the paragraph on paid-credit use), and its only billing and no-charge prerequisite is the attested-consent step (it replaces a native verifier, and every other security, privacy and quality gate in this plan still applies), and the adapter's live refusal stays until that step is built and independently reviewed; if usage cannot be read, the user gets at least one clear warning that usage cannot be shown and the action may consume plan allowance, and use may proceed. A usage-limit response is shown and never retried. Nothing ships as agenda notes until a route clears the accuracy bars below; the one exception is the manual route offered as an explicitly labelled unchecked draft with the owner's decision).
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
