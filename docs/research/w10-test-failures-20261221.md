# Diagnosis: tests that fail on the W10 PC and pass on GitHub's runner (2026-12-21)

Diagnosis only. No fix, no app code, test or script change, no system setting changed. Checkout: `origin/main` at 82da911, `npm ci` done. Raw outputs were kept in a scratch folder outside the repo (deleted at the end). Numbers and error lines only; the user name is `<user>` and the home folder `<home>`.

## Short answer

The 25 failures from #756 came from running `npm run check` in **Git Bash**. There `tar` is Git's GNU tar (1.35), which reads `C:\...` as a remote host (`Cannot connect to C: resolve failed`). Run from **PowerShell** on the same PC, the same suite has 14 failures, not 25, and `stage-win-models.test.mjs` passes (11 of 11), because the first `tar` is Windows' own bsdtar. The other 14 are a Node version difference (13 tests) and a missing `RUNNER_TEMP` variable (1 test). `packages/app-core/src/recovery.test.ts` passed in every run (85 of 85) and never failed. That file was expected among the failures; it was not.

## Environment

| Item | This PC | GitHub runner |
|---|---|---|
| Windows | Windows 11 Pro for Workstations, 10.0.26300 (build 26300), version 2009; `ver` 10.0.26300.10251. **Not Windows 10.** | Windows Server 2025, image windows-2025-vs2026 20261213.340.1 |
| First `tar` on PATH (PowerShell, `where.exe tar`) | `C:\Windows\System32\tar.exe`, bsdtar 3.8.9, libarchive 3.8.9 (the only match) | unknown (not checked here) |
| `tar` in Git Bash | `/usr/bin/tar`, GNU tar 1.35 (first on PATH; System32 tar is later) | unknown |
| Git's tar, direct | `C:\Program Files\Git\usr\bin\tar.exe`, GNU tar 1.35 | unknown |
| bzip2 | `C:\Program Files\Git\ucrt64\bin\bzip2.exe` (also `/usr/bin/bzip2` in Git Bash) | unknown |
| Windows PowerShell | 5.1.26100.10248 | unknown |
| pwsh | 7.7.1 | unknown |
| Execution policy | Process Bypass, LocalMachine RemoteSigned, others Undefined | unknown |
| Node / npm / git | v26.13.0 / 11.20.0 / 2.56.0.windows.3 | Node from `.nvmrc`: 22.23.4 (CI workflows read `.nvmrc`) |
| Repo decoder | `packages/transcription/.bin/ffmpeg.exe`, ffmpeg 9.0, gcc 16.2.0 built by the MSYS2 project, static, SHA-256 E41CAB26...EC030 | built by CI with MSYS2 UCRT64, ffmpeg 9.0 (`build-ffmpeg.sh`) |
| TEMP / TMP | `<home>\AppData\Local\Temp`, not under OneDrive | unknown |
| Long paths | LongPathsEnabled = 1 | unknown |
| Code page / locale | 65001 / en-US (1033) | unknown |
| Other antivirus | Sophos (Intercept X, Endpoint), besides Microsoft Defender | none known |

## Failing tests

Full suite from Git Bash (the #756 situation): 26 failed, 3,353 passed, 93 skipped, 4 files, 201 s. (#756 saw 25 in 3 files; the extra 1 here is a timeout, below.)
Full suite from PowerShell: **14 failed**, 3,365 passed, 93 skipped, 2 files, about 200 s.

| File | Failing in Git Bash | Failing in PowerShell | First error line |
|---|---|---|---|
| `scripts/stage-win-models.test.mjs` | 11 of 11 | 0 | `Command failed: tar -cjf <temp>\...\sherpa-onnx-pyannote-segmentation-3-0.tar.bz2 -C <temp>\extract ...` then `tar (child): Cannot connect to C: resolve failed` (33 such lines in the log) |
| `scripts/long-run-report.test.mjs` | 13 of 13 | 13 of 13 | `expected '' to be 'RESULT: PASS'` (and the INCONCLUSIVE/FAIL variants): the child process printed nothing |
| `scripts/hosted-win-installer-workflow.test.mjs` | 1 of 6 (`refuses actual hosted source-building and installer launch...`) | 1 of 6 | `expected 'run-win-installer-smoke-real-standard…' to match /restricted to an explicit hosted dispatch/`; received `Exception calling "GetFullPath"... The path is empty. (Parameter 'path')` |
| `apps/desktop/src/main/summary.test.ts` | 1 test (`stops a run before deleting its meeting`) plus its `afterEach` hook | 0 | `Test timed out in 30000ms` (passes alone: 22 passed, 5 skipped) |
| `packages/app-core/src/recovery.test.ts` | 0 | 0 | none; 85 of 85 pass alone and in the suite |

Each file was also run alone from PowerShell: stage-win-models 11 pass, recovery 85 pass, long-run-report 13 fail, hosted-win-installer 1 fails.

## Probes

### tar (step 4), PowerShell, archive `sherpa-onnx-pyannote-segmentation-3-0.tar.bz2` from the dev assets

| tar | Extract the model with `-xjf <archive> -C <dir> <member>` (as `extractWithTar`) | Create with `-cjf <file> -C <folder> .` (as the fixture) |
|---|---|---|
| first on PATH (System32 bsdtar) | exit 0 | exit 0 |
| `System32\tar.exe` explicit | exit 0 | exit 0 |
| Git's GNU tar | exit 2: `tar (child): Cannot connect to C: resolve failed` | exit 2: same line |
| Git's GNU tar with `--force-local` | exit 2 on extract (`Cannot open: No such file or directory`, the `-C` path is mangled by GNU tar's backslash handling), exit 0 on create | exit 0 |
| Git's GNU tar with Git's ucrt64 bzip2 on PATH | exit 2, same remote-host line | exit 2, same line |

So the cause is GNU tar's `host:path` rule for a drive-letter path, not bzip2 and not the archive.

### PowerShell (step 5)

The one failing PowerShell command is `pwsh.exe -NoLogo -NoProfile -NonInteractive -File scripts\run-win-installer-smoke-real-standard-user.ps1 -RunnerTemp C:\nonexistent-runner-temp ...` (the test passes `process.env.RUNNER_TEMP ?? 'C:\nonexistent-runner-temp'`, and the script itself reads `$env:RUNNER_TEMP`). By hand: exit 1, `Exception calling "GetFullPath" ... The path is empty`. The error is about a path (an unset environment variable), not execution policy, a missing cmdlet, encoding or a hash. With `RUNNER_TEMP` set in that one process only, the script throws the expected `restricted to an explicit hosted dispatch` (exit 1), which is what the test wants. GitHub's runner sets `RUNNER_TEMP` itself. No PowerShell failure came from `stage-win-models` in PowerShell (its two PowerShell tests pass).

### long-run-report (not in the brief)

`scripts/long-run-report.test.mjs` runs `node --experimental-transform-types scripts/long-run/overnight.mjs`. On Node 26.13.0 that flag is rejected: `node: bad option: --experimental-transform-types`, so stdout is empty and all 13 tests fail. CI uses Node 22.23.4 (`.nvmrc`), where the flag exists. `package.json` says `engines.node >=22.12.0`, which allows Node 26.

### Rollover tests (step 6)

`recovery.test.ts` has no failing test, so there is no assertion to record. This PC's ffmpeg is 9.0, the same version `build-ffmpeg.sh` builds (ffmpeg-9.0), also MSYS2-built. The word "rollover" appears in the 13 `long-run-report` test names, whose cause is the Node flag above, not decoding, timing or a path.

## Classification

| Test(s) | Class | Evidence |
|---|---|---|
| `stage-win-models.test.mjs`, all 11, in Git Bash | test only (fixture) | `createArchive` in the test calls plain `tar -cjf` with a `C:\` path; GNU tar first on PATH fails it; the same 11 pass with bsdtar first. |
| `stage-win-models.mjs` line 105 (`tar -xjf` when staging) | build machine | Same plain `tar` call and same probe result. It only runs when staging on a developer PC. |
| `extractWithTar` in `model-download.ts` line 490 (installed app) | unclear | Same plain `tar -xjf` as the probe, so it would fail the same way if GNU tar were first on the app's PATH. Not shown here: this PC's PowerShell PATH has only System32 bsdtar, and the app was not run. |
| `long-run-report.test.mjs`, 13 | test only | The test spawns Node with a flag Node 26 removed; the tool under test is a dev script, and nothing in the installed app uses it. Node 22 (CI) is fine. |
| `hosted-win-installer-workflow.test.mjs`, 1 | test only | Needs `RUNNER_TEMP`, which is unset on a developer PC; the script under test runs only on the hosted runner. |
| `summary.test.ts`, 1 (Git Bash run only) | unclear | 30 s timeout in the full suite, passes alone; load or timing, not reproduced in PowerShell. |
| `recovery.test.ts` | none | Did not fail. |

## Link to issue #590

Issue #590 ("Installed Scribe 0.2.0: speaker embedding model download fails with 'exceeds its allowed download size'", open) is about a download-size limit on the speaker embedding model. I found no link between it and these failures: the tar problem shows up on the archive extraction step (the pyannote segmentation archive), not on a size check. `extractWithTar` is the code that unpacks that archive in the installed app, so a tar-order problem would be a separate issue from #590.

## Conclusion

- Cause of the 25: running the suite from Git Bash (GNU tar first on PATH). In PowerShell the same PC fails 14, all explained by Node 26 (13) and an unset `RUNNER_TEMP` (1).
- Not a Windows 10 result: this PC is Windows 11 (build 26300). Nothing here shows what a Windows 10 install does.
- User-install impact is not shown. The one open question is whether any real PC has GNU tar ahead of `System32\tar.exe` for the installed app; this run cannot say.
- Not changed, per the brief. Candidate follow-ups for the owner to decide: call `%SystemRoot%\System32\tar.exe` explicitly (or pass `--force-local`), run the suite on Node 22, and set `RUNNER_TEMP` in the test.
