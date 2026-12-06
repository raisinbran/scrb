# Sign in with ChatGPT was refused for one workspace (2026-12-06)

Status: one observed, workspace-specific denial and an owner decision. Not a general finding about which plans or workspaces are eligible.

## What happened

During the first sign-in proof (PR 683), the owner's browser sign-in, using their Business-type workspace account, ended with this error screen:

- Error code: `3p_delegated_access_policy_denied`
- Message: "Your organization restricts access to this open-source app. Ask your admin to review Global Admin Console → External access → All Open Source Software (OSS) → Use ChatGPT plan. Plan, workspace, and individual app restrictions also apply."

The request identifier shown on the screen is kept in local support records, not here.

## What is and is not established

- Established: this workspace denied authorization for this app, and the message names an admin setting to review. The setting was reported by the error message; nobody has inspected the admin console to verify it.
- Not established: that the OSS toggle is the only cause (the message says plan, workspace and per-app restrictions also apply), what the app or OpenAI received during the attempt, or which plans or workspace types (Business, Team, Enterprise, personal) are eligible. One refusal does not decide eligibility for any of them, and one future success would not decide it for all three business types.
- Native Codex use is separate and remains disabled pending its own gates in the agenda notes plan. This note does not change that.

## Owner decision

The repo owner is not the workspace admin, and the admin is not expected to approve third-party access to the business account. Only a workspace owner or admin can change the setting, in their own admin console; agents must not try. Plans must not expect it to change. Whether to keep a Sign in with ChatGPT route at all is decided in the agenda notes plan (PR 686), not here.

## Rules for any feature that depends on this sign-in

1. It needs an approved alternative or stays off; any external alternative needs its own approval under the plan's consent and containment rules.
2. On this error, show that authorization was denied by the workspace and which admin setting the message names. Make no "nothing was sent" claim unless verified.
3. No retry loop and no automatic fallback to another cloud service.
4. Do not claim any workspace type is supported until it has been proven on that type.
5. Log the error code locally, never transcript text.
