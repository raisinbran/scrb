# V-d Gate 6 settled-wording A/B: runbook (2026-11-30)

**Status: tooling ready, comparison NOT RUN. Needs owner approval (up to 60 minutes) and a machine with the model.**

This implements the single change proposed in [v-d-diagnosis.md](v-d-diagnosis.md) (PR #519). Numbers only; no transcript or reference text in any report.

## Why it was not run in the cloud

The cloud session reaches neither Hugging Face (Qwen3.5-9B Q4_K_M) nor the AMI source (both refused by the network policy), and has 4 CPUs and no GPU. The baseline took 43 minutes on the Mac. The run needs the Mac or Regiurn, with the public fixtures and the saved baseline recordings.

## What changed in code

- `coverageSystem(..., settledWording)`: `"candidate"` swaps only the importance sentence of the settled read for the wording in #519. Default is `"current"`, byte-identical to the recorded prompts. The next-steps read and the primary prompt are untouched.
- `extractItems` option `settledWording` (default `"current"`). No default behaviour changes; nothing ships with the candidate on.
- `eval/seed.ts`: replays a saved recording offline and writes a seed holding only the primary and next-steps answers (settled answers excluded). Fails if the recording does not match the fixture and options.
- `eval/run.ts`: `--settled-wording`, `--seed`, `--live-only coverage-settled` (any live request from another pass is refused), `SCRB_LLAMA_SERVER`, and per-pass request counts in the row JSON.

## Steps (per meeting: IS1004d, ES2015c, TS3005b; one process each, one arm at a time, never concurrent)

Take the exclusive model lock for each process (Mac: the `lockf` wrapper in the `run.ts` header; Regiurn: a supported Windows launcher, since the shell wrapper is Mac-only) and confirm the same Qwen3.5-9B Q4_K_M model and llama-server settings for both arms before starting.

1. `npm run build -w @scrb/summary`; from `packages/summary`, set `SCRB_DEV_ASSETS` to the verified assets directory.
2. Seed: `mkdir -p <seed>`, then `node dist/eval/seed.js <fixtures> <baseline>/<m>.recording.json <m> <seed>/<m>.json`. Record the printed kept/excluded counts.
3. Arm A: `node dist/eval/run.js <fixtures> <outA> <m> --no-narrative --seed <seed>/<m>.json --live-only coverage-settled`
4. Arm B: same with `<outB>` and `--settled-wording candidate`.
5. Score each arm: `node dist/eval/gate6.js <fixtures> <outX> IS1004d ES2015c TS3005b --json <local-X-score.json>` (no `--judge`).
6. Report counts only: recall per meeting and total for A and B, which of the 13 numbered misses were recovered or lost, output counts, reference-matched precision, link results, live and cached request counts, retries, minutes. Compare A to the 27/40 baseline; if A differs, say so.

**Success:** B reaches 32/40 or more against A, IS1004d recovers at least two of its seven misses without losing its five, and unsupported or duplicate output does not rise materially. A 32/40 result still implies no Gate 6 pass. Keep scorer JSON and recordings outside git. These three meetings are a fixed regression cohort, not untouched held-out data; do not tune on them further.
