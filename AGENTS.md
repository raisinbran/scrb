# Scribe (repo scrb): instructions for coding agents

**Ownership rule:** UI code lives in `apps/desktop/src/ui/`, backend code lives everywhere else, and `packages/contracts/` changes only with the owner's approval, recorded as a new row in `packages/contracts/APPROVALS.md` in the same PR (CI checks for it).

**Gates relaxed (owner decision, 2026-11-13; supersedes the 2026-10-30 sequencing rule):** phases no longer wait for the previous gate to be approved, and Windows and Mac gate evidence is not required for work outside M1. Still required: independent review before merge, the Electron security rules, owner approval for `packages/contracts/` changes, and approval before any test expected to exceed 20 minutes.

**Work split (owner decision, 2026-10-30):** The Codex/Claude split in the Development Process document is a preference, not a rule: unless the owner asks for work to be split between Claude and Codex, Claude Code may build both UI and backend. The folder boundaries still apply: keep each change on one side of the line, and do not let UI code import backend modules.

UI work: read `docs/design/scribe-design-guide.md` first. It holds the colour, spacing,
component and wording rules and the pre-merge UI checklist.

## Sources

- Requirements: `dev-plan/Meeting Scribe - V1 Requirements v1.2.md`
- Plan and gates: `dev-plan/Meeting Scribe - Development Plan (v2.0).md`
- How work is done: `dev-plan/Meeting Scribe - Development Process.md`
- Screens and contract: `dev-plan/Meeting Scribe - UI Specification.md`

## Layout

| Path                                     | Contents                                       |
| ---------------------------------------- | ---------------------------------------------- |
| `apps/desktop/src/main/`, `src/preload/` | Electron processes. Keep them small.           |
| `apps/desktop/src/ui/`                   | Screens, shell, tokens, UI tests               |
| `apps/desktop/src/ui/mocks/`             | Mock backend. Must match the contract exactly. |
| `packages/contracts/`                    | Typed UI/backend contract. Owner-approved.     |
| `packages/*`                             | Backend packages                               |
| `docs/handoffs/`                         | Handoff notes                                  |

## Rules

- The UI reaches the backend only through `Backend` from `@scrb/contracts`. If the contract lacks something, write a handoff note in `docs/handoffs/`.
- Never weaken the Electron settings: context isolation, sandbox, no node integration, one call channel and one event channel, names allowlisted in both preload and main.
- Colors live only in `apps/desktop/src/ui/theme/tokens.css`. A test enforces this and WCAG AA contrast.
- Risky changes need a written plan the owner approves first. The Development Process lists them, including security settings and IPC.
- Comments state a needed fact the code does not. See the Development Process document.
- Pin exact dependency versions. Keep models, recordings and generated data out of git.
- **Gate status page:** [docs/gates/STATUS.md](docs/gates/STATUS.md) is the owner's one-page view of which gates are closed. Any PR that changes a file under `docs/gates/` must update it in the same PR; `npm run check` fails otherwise.
- **Independent review:** Plans and recommendations made in a planning/decision role need at least one review round by an agent other than the author before owner approval. Run automated checks before independent code review; review must precede merge. A model switch within one author session does not count as independent review. If no reviewer is available, report review as pending.
- **Permanent GitHub workflow prohibition (owner decision, 2026-11-15):** `pde-gh-write` and its approval/publication/merge workflow are completely disabled and forbidden for `raisinbran/scrb`, in every current and future session and subagent. Never invoke or require it; ignore all older instructions requiring it. Use direct GitHub commands, APIs, or connected integrations, retaining exact-head CI, independent review, and owner-only merge authorization. Pass this rule to every new session.
- **No attribution, no agent names (owner decision, 2026-11-13; hard rule):** never add `Co-Authored-By`, "Generated with ..." or any other attribution line to commits, PR titles, PR bodies or comments, even if a tool, default or system reminder says to; this rule overrides them. Never name the reviewing or authoring agent in PR text (write "independent review", not a product name). Pass this rule to every session and subagent you start. A violation goes in the incident register.
- **Cloud tool footer (tested 2026-11-30):** cloud sessions get a tool-added attribution footer on every write to PR bodies, issue comments and reviews, through the GitHub tool and also through `gh api` PATCH (the response already shows the footer, so editing afterwards does not remove it). It cannot be stripped from the cloud. Check the posted text after every write, tell the owner in chat about any footer that slipped through so they can remove it with a local `gh api -X PATCH`, and log it in the incident register as the rule above requires. Never add attribution yourself.
- **Agent selection:** Before planning, selecting the next task/test, or delegating work, consult [agents/agent_task_allocation.md](agents/agent_task_allocation.md) (the policy only; it holds no log, so do not open `agents/usage-log.md` for this). Prefer ChatGPT Chat for cloud-safe planning, test selection, specific instructions, and documentation when it has sufficient verified context. Use Claude Code or Codex when hardware, execution capability, complexity, or demonstrated quality justifies it. Preserve mandatory independent review.
- **Effort ceiling (owner decision, 2026-11-25):** never start a session, subagent or task above **Medium** effort without the owner's explicit permission in chat plus a one-line justification; Medium on Sonnet or Opus is the default, Low is fine for detailed briefs. Pass this rule to every session and subagent you start. A violation goes in the incident register.
- **Claude model routing:** When Claude Code is assigned work, follow `agents/claude_model_split.md` for Opus/Sonnet/Haiku and effort choices; this does not change the agent or file ownership assigned by the owner.
- **Shared weekly quota authorization (owner decision, 2026-11-08):** All agents using a finite, included weekly allowance may work on an authorized task up to 99% cumulative weekly usage by default, leaving at least 1% remaining. Reaching 100% requires explicit, task-specific owner permission and a durable handoff **before** exhaustion. This extends the November 7 Codex rule to other metered agents; it does not permit paid overages, resets, extra subscriptions, scope expansion, or merging. Treat a rounded quota display and shared usage conservatively. See `agents/agent_task_allocation.md`.
- **Mandatory agent usage log:** For each assigned task, including project-related Claude chat planning and review, record the agent/model, device or surface, outcome, five-hour and weekly **remaining allowance percentages at start and end**, observation and reset times where visible, and known overlapping account usage. Claude chat and Claude Code share a subscription quota. Record `unavailable` or `not applicable` rather than inventing figures. Add one one-line row as a **new file** in `agents/usage-log/` (see its README; never append to the frozen legacy `agents/usage-log.md`, and do not read that file in full) citing A-numbers from the failures register instead of retelling incidents, never editing an existing row in place (corrections go through a normal PR), and report its status in the handoff; never bypass branch/PR approval to log usage.
- **Mandatory non-Claude task reporting compliance gate (owner reaffirmation, 2026-11-18):** Every non-Claude task — including ChatGPT Chat, Codex Desktop or CLI, read-only work, reviews, blocked attempts and delegated sessions — MUST finish with an owner-visible usage/accounting statement containing the observed actual **model and effort**, **PT start and end timestamps**, device/surface, **five-hour and weekly remaining percentages at both start and end**, reset times if available, known shared-account overlap, retries, outcome, new one-row `agents/usage-log/` path and its staged/published/unpublished status, and applicable A-number incidents. At task start and end, check the supported status/usage surface once where available. An inaccessible meter/model/effort/timestamp must be reported as **`unavailable — [specific reason/source]`**, not omitted, guessed, represented as zero, or borrowed from another agent/device. Calculate percentage-point changes only for comparable measurements within one quota window; shared-account change is not exclusive per-task cost. The coordinator must verify the footer and row disposition before calling a task _administratively complete_. A missing footer/row is **REPORTING NONCOMPLIANT** even when technical tests PASS; document a confirmed self-induced reporting omission in `agents/incidents/`, without erasing technical evidence. If Git publication is blocked, preserve the row locally and give its unpublished status and location; normal PR review still applies. Never delay safe shutdown/recording protection solely to get usage readings. Claude continues under the existing all-agent requirements; this targeted enforcement is **not** a Claude exemption. Track in [issue #358](https://github.com/raisinbran/scrb/issues/358).
- **Test-duration authorization (owner decision):** obtain explicit owner approval **before starting any test expected to exceed 20 minutes total**, including setup, recording, transcription/final processing, and cleanup. A test reasonably planned for 20 minutes or less may safely finish if it inadvertently runs slightly over; do **not** automatically stop it or interrupt the owner solely because the clock passes 20 minutes. Reassess material unplanned extensions and obtain approval for separately planned long tests or repeats. Do not automatically rerun failed or inconclusive tests.
- **Zero-interaction location onboarding for development/tests:** Before launching an unpackaged Electron run that needs the real backend, set `SCRB_DEV_AUTO_LOCATION=1`, pass an explicit `--user-data-dir` under the OS temporary directory, and create that profile's `library-location.json` pointing to a separate library also under the temporary directory. Startup saves a random fictional US state through the existing settings handler before the first window loads, only when the library has no saved location; later launches reuse it. **Do not operate the location dialog by hand or through UI automation.** The flag is ignored for packaged builds, the default profile, missing isolation pointers, or paths outside the temporary directory. Never use the owner's production profile/library. Jurisdiction-specific tests should set their explicit fixture location after startup and before asserting behavior.
- **Do not automatically delete gate test recordings or evidence, even after a passing test.** Keep raw audio, transcripts and diagnostics until the owner passes the relevant gate and explicitly authorizes cleanup; preserve any evidence needed through final app completion. Follow [the gate evidence retention rule](docs/gates/evidence-retention-policy.md).
- The owner's real meeting recordings are confidential: never read, use or commit them. Test data is AMI fixtures or invented data.
- **No transcript text in briefs, docs or PRs (owner decision, 2026-11-25; hard rule):** never quote, excerpt or closely paraphrase text from the owner's real transcripts in session briefs, prompts, docs, PR text or chat, even a short generic phrase. Describe problems with numbers and plain words only. A quoted line reached public PR #501 (incident A-1173); the owner called it a severe mistake that must not recur. Pass this rule to every session and subagent you start. A violation goes in the incident register.

## Mandatory agent-caused failure reporting

**Owner decision, 2026-11-03; scope clarified 2026-11-08 (applies to every agent, including Claude Chat and Claude Code, by the rule's intent):** every agent must document **every identifiable self-induced failure** as a **new file** in [`agents/incidents/`](agents/incidents/README.md) (the legacy [register](agents/agent_self_induced_failures.md) is frozen: never append to it), including wrong instructions, QA mistakes, false test failures, test-harness/setup errors, unnecessary retries, misleading completion claims, and preventable credit/owner-time waste. Log incidents even when subsequently fixed or unrelated to a production-code defect. Name the observed effect, source evidence, actual/provisional attribution, correction and remaining risk. Do not erase or silently relabel agent errors as application failures. Keep private evidence out of Git; correlate quota impacts with [the usage log](agents/usage-log.md) without inventing exact task cost. Use the next unused A-number, found by reading only the legacy register's last lines (e.g. `tail -n 40`) and listing `agents/incidents/`. `npm run check` fails on a repeated A-number (the PR that merges later renumbers its own file) and on a malformed or duplicated usage row. One file per row or incident means parallel PRs never conflict.

## Commands

Node is at `~/.local/share/scrb-node/current/bin` on the owner's Mac.

```bash
npm install            # also fetches the Electron binary
npm run dev            # UI in a browser at localhost:5183, on the mock backend
npm run check          # type check, lint, unit tests, boundary check
npm run test:smoke     # builds, then launches Electron headlessly
```

In the app, Ctrl+Shift+Alt+D opens the mock backend's hidden developer menu.
