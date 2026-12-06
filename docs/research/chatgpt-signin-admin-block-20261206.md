# Sign in with ChatGPT can be blocked by a workspace admin (2026-12-06)

Status: observed failure and standing constraint. Owner decision (2026-12-06): plan on the admin setting staying off; no plan may expect it to change. Applies to any feature that signs in with ChatGPT from an open-source app.

## What happened

During the first sign-in proof (PR 683), the owner's browser sign-in ended with this error screen:

- Error code: `3p_delegated_access_policy_denied`
- Message: "Your organization restricts access to this open-source app. Ask your admin to review Global Admin Console → External access → All Open Source Software (OSS) → Use ChatGPT plan. Plan, workspace, and individual app restrictions also apply."
- Example request id (for OpenAI support, if ever needed): `6a6610f1-ea11-4814-8bd3-01937abc4665`

## What it means

- The account belongs to a Business-type workspace. Workspace admins control whether members may use their ChatGPT plan in third-party apps.
- For open-source apps the control is the **Use ChatGPT plan** toggle under **External access → All Open Source Software (OSS)** in the Global Admin Console. While it is off, sign-in is refused before the app receives anything. It is off for the owner's workspace and is treated as permanently off: the repo owner is not the workspace admin, and the admin is not expected to approve third-party access to the business account.
- The message also says plan, workspace and individual app restrictions apply. Turning on the OSS toggle may therefore not be enough: the plan must be eligible, and an admin can restrict a single app.
- Only the workspace owner or an admin can change this, in their own admin console. Agents must not try to change it.

## Decision on the route

Personal accounts (OpenAI or other providers) may not hit this block, but this is not measured, and an app aimed at work use will often meet workspace accounts. Sign in with ChatGPT is therefore a low-value route and is not kept as a planned feature.

## Rules for the app

1. Any feature that depends on Sign in with ChatGPT needs an approved alternative or stays off. In Scribe that is the opt-in Codex CLI route under the agenda notes plan's consent and containment rules, or the local pipeline.
2. On this error the app must say so plainly: authorization was denied by the workspace, the admin setting to review, and not claim that nothing was sent unless that has been verified. It must not retry in a loop or fall back to another cloud service automatically.
3. Log the error code and request id locally (never transcript text) so support can trace it.
4. Do not claim in the UI or docs that Sign in with ChatGPT works for Business, Team or Enterprise workspaces until it has been proven on one with the setting on.

## Consequence for agenda notes

The Sign in with ChatGPT slice (3b in `docs/plans/agenda-notes-hybrid-plan-20261206.md`) is dropped as a planned route and is not scheduled. The Codex CLI route is unaffected.
