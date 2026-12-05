# Overnight prompts for ChatGPT / Codex (2026-11-25)

> **HISTORICAL, NOT EXECUTABLE (superseded 2026-11-29).** Do not paste or run anything below. Controlling state: [planner-session-state-20261129.md](planner-session-state-20261129.md). Effort, owner-data and long-test rules there and in AGENTS.md override this text; any further long test, model run or download needs fresh owner authorization, and earlier approvals recorded here are consumed or expired. Kept as dated history only.

Paste each block into its own session. Each opens with its header (outside the block). Everything is self-contained. All three produce a draft PR only; none merges.

## Prompt 1

PASTE INTO: ChatGPT Chat (GitHub-connected), best available model, high effort, no PC, repo raisinbran/scrb, admin: n/a.

```text
Repo raisinbran/scrb (Scribe, an Electron meeting transcriber). Read AGENTS.md, dev-plan/m1-v1-path-forward-20261123.md (section 4, slice V-b), docs/plans/mic-echo-handling.md, docs/plans/v1-input-settings-closure.md, dev-plan/Meeting Scribe - V1 Requirements v1.2.md (audio profiles and noise suppression rows) and issue #487.

Task (plan only, docs only, one new file docs/plans/noise-filter-plan-20261125.md on a branch starting cod/, draft PR): the owner wants a Discord/Teams-style background noise filter and echo suppression for the recognition copy of microphone audio (original audio untouched), because the Mac microphone currently hears remote speakers through the speakers (issue #487) and distant voices and soft echo hurt transcription. The owner's experience is that Discord and Teams do this well without a heavy AI model. Write a plan covering: (1) options with evidence and licences: WebRTC audio processing module (echo cancellation, noise suppression, gain), RNNoise, DeepFilterNet, speex DSP, macOS Voice Processing I/O, Windows communications processing; pick a recommendation per platform and one cross-platform fallback; (2) how it plugs into the existing capture and recognition path (name the files and where the recognition copy is made; the original stays untouched); (3) how it maps to the Settings controls Off/Standard/Strong, Voice Isolation, Studio, Custom (V13 in docs/acceptance/v1-installed-acceptance-checklist-20261122.md); (4) a measurable test: use the public AMI fixtures plus a played-through-speakers bleed test; define pass limits (word error rate not worse than unfiltered on near-field speech; remote-voice leakage into the microphone track reduced by a stated dB; live latency added under a stated ms); (5) slices with size estimates, risks and what needs owner approval (contract changes need an APPROVALS.md row). Keep it under 3 pages, no bloat.

Rules: no Co-Authored-By or attribution lines anywhere, never name an agent or tool in PR text (write "independent review"), end the PR body with "Independent review pending", never merge, add one new usage row file in agents/usage-log/ (see its README) with usage meters unavailable if you cannot read them, record any self-induced mistake as a new file in agents/incidents/. Final answer: PR link and 5 lines.
```

## Prompt 2

PASTE INTO: ChatGPT Chat (GitHub-connected), best available model, high effort, no PC, repo raisinbran/scrb, admin: n/a.

```text
Repo raisinbran/scrb (Scribe, an Electron meeting transcriber). Read AGENTS.md, docs/plans/outline-organised-transcript.md, docs/plans/outline-local-model-test.md, the packages/outline sources and eval results, packages/summary (prompts and eval), and dev-plan/m1-v1-path-forward-20261123.md.

Task (plan only, docs only, one new file docs/plans/agenda-to-meeting-notes-20261125.md on a branch starting cod/, draft PR): the owner's highest-demand feature after M1 is turning a pre-meeting agenda (an indented bullet list of topics) plus the meeting transcript into a finished post-meeting notes document: under each agenda item, the key decisions, important information, caveats, dates and owners, with topics raised but not on the agenda added and every generated line traceable to the transcript for the user to accept or reject. The owner can supply prior recordings with their agendas and their hand-finished notes as test data (private: only numbers and invented or AMI data may go into Git). Write a plan that reuses the existing outline package, the summary package and the typed-notes fill plan (issue 131) where they fit, and says what is new: user flow (paste agenda before or after, run, review and accept changes), output format (Word-style document or Markdown export with indentation preserved), the model choice (local model sizes that run on the weakest owner machine per docs/plans/outline-local-model-test.md), the evaluation method against the owner's finished notes (coverage of decisions and dates, hallucination rate, edit distance the user must make), slices with estimates, contract changes needed (flag them for owner approval), and the first slice that can be built and evaluated in under a day. State what the earlier outline GO/STOP evaluation found if the repo records it; otherwise say it is unrecorded. Keep it under 3 pages.

Rules: no Co-Authored-By or attribution lines, never name an agent or tool in PR text, end the PR body with "Independent review pending", never merge, add one new usage row file in agents/usage-log/ and any incident as a new file in agents/incidents/. Final answer: PR link and 5 lines.
```

## Prompt 3

PASTE INTO: Codex, Mac (the M5 MacBook Air), best available model at medium effort, repo folder /Users/brandonchen/Documents/GitHub/scrb, admin: no.

```text
Repo raisinbran/scrb. Read AGENTS.md and dev-plan/m1-v1-path-forward-20261123.md (section 4). Node is at ~/.local/share/scrb-node/current/bin. Work on a new branch cod/v1-small-slices-20261125 off origin/main, one commit per slice, one draft PR: V-h exports (six export combinations verified, fix what is broken), V-j import formats (five formats), V-i per-recording privacy banner and onboarding location. For each slice find the existing code and tests, write a test that proves the requirement in docs/acceptance/v1-installed-acceptance-checklist-20261122.md (rows V11, V05, V07) using AMI or invented fixtures only (never the owner's recordings or library), fix real defects with the smallest change, and note in the PR body what could not be proven without an installed build. Do not touch packages/contracts. Run npm run check chained before every push. One bounded attempt per sandbox or permission failure: record the exact error once and stop that slice. Rules: no Co-Authored-By or attribution lines, never name an agent or tool in PR text, end the PR body with "Independent review pending", never merge, add one new usage row file in agents/usage-log/ and a new incident file in agents/incidents/ for each self-induced mistake. Final answer: PR link and 5 lines.
```
