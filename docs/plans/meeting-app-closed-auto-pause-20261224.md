# Plan: reattach, then auto-pause, when the meeting app closes

**Status:** approved by the owner on 2026-12-24, after one independent review. Step 1 of the [build order](#build-order-after-approval) is built; steps 2 and 3 are not. Base: `main` at `53f91975`. Line numbers below are from that commit.

**Risk class:** audio capture and pause, so the Development Process requires an approved plan before code.

## In plain language

Today, when the app you are recording closes, Scribe shows a warning and keeps recording only your microphone until you press something.

After this change:

1. Scribe warns at once, as today, and your microphone keeps recording.
2. It looks for the same app every few seconds. If the app comes back, its sound is recorded again with no click from you. The missing stretch is marked as a gap.
3. If the app is still closed after 2 minutes, Scribe pauses. The Live screen says "Paused. The meeting app closed. No new audio is being recorded." You choose **Resume** or **Stop**.
4. Scribe never resumes by itself, and it never switches to recording the whole computer by itself.

You approved this rule on 2026-10-30 (`docs/plans/capture-contract-and-clock.md`, C1(c)). It was never finished: PR #773 built only the warning. **The shared contract already has what the rule needs, so no contract approval is needed for it.** The answers to five choices are under [Owner decisions](#owner-decisions-2026-12-24).

## What happens today

Everything in this section was read in the code, not seen on a running computer. "Not confirmed" marks what only a real Windows PC or Mac can show.

### Both systems

- The main process holds the warning. `meetingAppExited()` raises it once and hides the "track stopped" notes for the meeting track (`apps/desktop/src/main/recording.ts:308`). Nothing starts a timer, looks for the app or pauses.
- The warning clears only when the user picks another app (`recording.ts:654`).
- Picking a source during a recording already works on both systems. `select` (`recording.ts:606`) calls `RecordingSession.switchSource` (`packages/app-core/src/recording.ts:104`), which sends `selectSource` to the capture helper. Reattaching can use the same command.
- `RecordingSession.pause` already takes the reason `meetingAppExited` (`packages/app-core/src/recording.ts:80`), but nothing passes it. The `pause` command also leaves the reason out (`packages/app-core/src/recording.ts:137`), so both helpers write `user` in `session.log` (`Session.cpp:448`, `main.swift` `handle`).
- The Live screen already has the sentence for this pause (`apps/desktop/src/ui/screens/live/RecordingControls.tsx:145`).

### Windows

- The helper watches one process: the top process of the picked app. It checks once a second. When that process ends, it reports `sourceChanged` with `alive: false`, closes the meeting stream and stops watching (`native/windows-capture/src/Session.cpp:819`). The app raises the warning from that report (`recording.ts:517`).
- The microphone keeps recording, and the meeting track has no audio.
- **That missing stretch is not marked if the app never comes back.** After a normal Stop, time missing at the end of a track is marked only when permission was lost (`packages/app-core/src/recovery.ts`, `sealAudio`, `permissionLost`). A gap is marked when audio follows it.
- Teams is recorded from its output device, but its process is watched in the same way (`Session.cpp:381`). So Teams closing also stops the meeting track.
- `selectSource` was written for reattaching (`Session.cpp:543`). It has one trap: if the new request equals the old one, it answers "ok" without checking that the stream is open (`Session.cpp:562`).
- If Windows refuses to let Scribe watch the app, for example an app run as administrator, the helper never learns that it closed (`Session.cpp:300`). No warning appears today. Not confirmed on a real computer.

### Mac

- The helper does not watch the app. The main process checks once a second whether any of the app's **sound** processes still exists (`recording.ts:355`, `recording-watch.ts` `anyAlive`).
- That list holds only processes known to the Mac's sound system (`native/macos-capture/src/Devices.swift:74`). An app can end its sound process and stay open. Scribe would then say "closed" although the app is open. How often real apps do this is not confirmed.
- The helper keeps its old sound connection after the app closes. From the code, it should deliver silence, not an error. Not confirmed. A silence of 10 seconds or more is marked as missing audio after the recording (`packages/app-core/src/recovery.ts`, `appendSilentRun`).
- The app list calls an installed app "not running" when it has no sound process, even if it is open (`Devices.swift:88`). Windows does look for the open process by name (`Track.cpp:406`).

## The proposed behavior

### One rule for both systems

| State                                | How Scribe knows                                                                  | What it does                                                                                        |
| ------------------------------------ | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| **Recording the app**                | Its process exists                                                                | Nothing new                                                                                         |
| **Closed, looking**                  | The watched processes are gone and the app list confirms that the app is not open | Warning stays up. Looks at once, then every 3 seconds. The 2 minutes run                            |
| **Open, but no sound process** (Mac) | The app list says it is open but there is nothing to attach to                    | Shows the existing "Meeting audio is missing." note. Keeps looking. The 2 minutes stop (decision 2) |
| **Reattached**                       | The helper confirms that the meeting track is active and the process still exists | Clears the warning and watches the new process                                                      |
| **Auto-paused**                      | 2 minutes passed, and one last look found nothing                                 | Pauses with the reason `meetingAppExited`. Stops looking                                            |

Details that matter:

- **Same app only.** The match is the app's saved ID: the bundle ID on Mac, the program file name on Windows. Scribe never attaches to a different app or to the whole computer.
- **The first message changes** to "The meeting app closed. Recording pauses if it stays closed for 2 minutes." It uses the banner that exists. The text comes from the main process.
- **At the pause, the warning is cleared,** because its advice, "Only the microphone is being recorded now", would be untrue. The status line gives the reason.
- **The pause lands between 2:00 and about 2:10.** A look that is running at 2:00 is allowed to finish. Each look has a 5-second limit already (`packages/capture/src/source-lists.ts:5`).
- **Time asleep does not count.** On wake, Scribe looks for the app before the 2 minutes can end.
- **A very short return does not reset the clock.** If the app comes back and closes again within 10 seconds, the earlier 2 minutes continue. This covers launchers and updaters that start and quit.
- **After an auto-pause,** Resume starts the microphone at once and Scribe looks for the app again for up to 2 minutes. It does not auto-pause a second time for the same closing (decision 3).
- **No app was picked, no rule.** Whole computer audio has no app to watch. An app that was not running at Start keeps today's behavior: the meeting track is reported missing and nothing auto-pauses.
- **A closed browser tab is not a closed app.** Scribe sees the browser, not its tabs.

### Changes shared by both systems

1. **A small, separate state machine** in `apps/desktop/src/main/` with the clock, the app lookup and the attach step passed in, so every case can be tested without waiting 2 minutes. `recording.ts` connects it.
2. **App lookup by name.** `resolveSources` asks for the app list without naming the app (`apps/desktop/src/main/sources.ts:99`), so an open app with no sound yet is not found. The new lookup passes the saved ID through the existing `include` field.
3. **Record the true reason.** The `pause` command in `packages/capture` gains the optional field `cause`. Both helpers already read it.
4. **Restart safety.** After the app closes, the saved restart command points to "no process". A capture helper that crashes and restarts then cannot open an old process number that another program now uses.
5. **Pause waits for a source switch.** See failure 1.
6. **Mark the last stretch.** When the meeting track's final chunk closed because the app closed (`sourceChanged`), the time from there to the pause or Stop is marked as missing audio. This fixes the Windows hole described above, and changes nothing for a track that ended with Stop.

`packages/capture` is the backend's private link to the helpers. It is not `packages/contracts`, so items 3 and 4 need no contract approval.

### Windows only

- Close the trap in `selectSource`: answer "ok" for an unchanged request only when the meeting stream is open.
- Teams keeps its rule: the reattach passes `followApp`, so it records Teams' output device again, not the whole computer.
- Add the main process's own once-a-second check as a backup for an app the helper may not watch. To be confirmed with an app run as administrator.

### Mac only

- The app list reports an app as running when it is open, even with no sound process. It walks the process list with the same bundle check it uses now. This also makes the picker's "running" state true.
- Nothing else changes in the helper. `selectSource` already builds a new sound connection and puts the old one back if that fails (`main.swift` `selectSource`).

## Failure cases

| #   | What could go wrong                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Handling                                                                                                                                                                         | Proved by                                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| 1   | **You press Pause while Scribe is reattaching, and the recording ends.** Both helpers handle one command at a time. A pause must be confirmed within two tries of 200 ms, or the recording is ended to protect privacy (`packages/app-core/src/recording.ts:134`). Attaching can take up to 2 seconds on Windows (`Track.cpp:111`), and undoing a failed attach takes more. This risk exists today for a manual switch; looking every 3 seconds would make it more likely | A pause first waits, up to 5 seconds, for the running switch to answer. Then the 200 ms rule applies as now. The screen says Recording until the pause is confirmed (decision 4) | Unit test with a slow helper; real test 7 |
| 2   | The app returns, but the attach fails                                                                                                                                                                                                                                                                                                                                                                                                                                     | Keep looking until the 2 minutes end. The microphone track is not touched                                                                                                        | Unit test; real test 2                    |
| 3   | The app is found, then quits before the attach                                                                                                                                                                                                                                                                                                                                                                                                                            | After the "ok", check that the meeting track is active and the process still exists. If not, it is not reattached                                                                | Unit test                                 |
| 4   | Scribe attaches to a launcher or updater                                                                                                                                                                                                                                                                                                                                                                                                                                  | The next closing continues the earlier 2 minutes                                                                                                                                 | Unit test; real test 4 with Teams         |
| 5   | You pause by hand during the 2 minutes                                                                                                                                                                                                                                                                                                                                                                                                                                    | Your pause keeps its own reason. The app may be reattached during the pause, but nothing is recorded and nothing resumes by itself                                               | Unit test; real test 6                    |
| 6   | You pause and the 2 minutes end at the same moment                                                                                                                                                                                                                                                                                                                                                                                                                        | One pause is recorded. If yours is already running, it wins                                                                                                                      | Unit test                                 |
| 7   | You pick another app, or Stop, during a look                                                                                                                                                                                                                                                                                                                                                                                                                              | Your choice wins. A late answer from the lookup is thrown away. Stop always wins                                                                                                 | Unit test                                 |
| 8   | The capture helper crashes during the 2 minutes                                                                                                                                                                                                                                                                                                                                                                                                                           | The existing restart runs first. Looking continues after it. The auto-pause waits for the restart to finish                                                                      | Unit test; real test 8                    |
| 9   | The pause cannot be confirmed for another reason                                                                                                                                                                                                                                                                                                                                                                                                                          | The existing rule stands: the recording ends, and saved audio is kept                                                                                                            | Existing tests, plus the new reason       |
| 10  | The app lookup gives no answer                                                                                                                                                                                                                                                                                                                                                                                                                                            | Not proof that the app is closed. The 2 minutes start only after a lookup confirms it. Once they run, an unanswered lookup counts as "not found"                                 | Unit test                                 |
| 11  | Resume fails because the microphone is also gone                                                                                                                                                                                                                                                                                                                                                                                                                          | Look for the app once, attach, and try Resume once more. If both are gone, stay paused with the existing error                                                                   | Unit test                                 |
| 12  | The computer sleeps during the 2 minutes                                                                                                                                                                                                                                                                                                                                                                                                                                  | Sleep time does not count. One look comes before any pause                                                                                                                       | Unit test with a clock jump; real test 9  |
| 13  | Two copies of the app are open and one closes (Windows)                                                                                                                                                                                                                                                                                                                                                                                                                   | The lookup finds the other copy at once and attaches                                                                                                                             | Real test 5                               |
| 14  | The meeting is over, and you forget the paused recording                                                                                                                                                                                                                                                                                                                                                                                                                  | Saved audio is safe, but the computer stays awake, and final transcripts wait until Stop. See decision 5                                                                         | Its own plan                              |
| 15  | Looking every 3 seconds slows the recording                                                                                                                                                                                                                                                                                                                                                                                                                               | Each look is a separate short program, as the picker uses today. Measure processor use and lost microphone audio over the 2 minutes, with live transcription on                  | Real test 10                              |

## Contract changes

**None needed. Nothing here is recorded as approved.** Already in `packages/contracts/src/types.ts`:

- `PauseReason` includes `meetingAppExited` (line 27). It is on `RecordingState` and on each pause span.
- `RecordingWarningKind` includes `meetingAppExited` (line 59).

One optional extra **would** need your approval and a row in `APPROVALS.md`:

| Optional change                                                          | What it gives                                           | Status                        | Recommendation                                                                                                  |
| ------------------------------------------------------------------------ | ------------------------------------------------------- | ----------------------------- | --------------------------------------------------------------------------------------------------------------- |
| A new field on `RecordingState` with the time left before the auto-pause | A live countdown on the Live screen and the mini window | **Not approved, not planned** | Leave it out. The banner already says "2 minutes". If you want it, you will get pictures of the placement first |

## How to test it

All sound is invented or from the public AMI set. Never a real meeting.

### Automatic, on every PR

- **State machine, with a fake clock:** returns at 5 seconds, 1:59 and 2:01; never returns; open with no sound process; short return; sleep; no answer from the lookup; user pause, pick and Stop at each step; Resume, then no second auto-pause.
- **`RecordingSession` with a fake helper:** the reason reaches the helper; a pause waits for a slow switch; the restart command points to no process.
- **Recovery:** the app closes and never returns, then a pause, then Stop: the 2 minutes are marked missing on the meeting track and the rest as paused. A normal Stop marks nothing.
- **Lookup:** finds an open app with no sound on both systems; a missing app is closed; a different app never matches.
- **Existing tests stay unchanged:** the 200 ms rule, a failed pause, worker restarts.
- **Screen test on the mock backend:** the auto-pause text and Resume, also after a window reload. The mock gets this scene in its developer menu.
- The Windows helper builds in CI. No Mac helper build runs in CI, so the Mac helper change needs a Mac.

### On a real Windows 11 PC and a real Mac

About an hour for each computer, with a live countdown on screen for every timed step. Results go in the PR.

| #   | Do this                                                  | Pass                                                                                                                                                                                                   |
| --- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Close the app and leave it closed                        | Warning within 5 seconds. Pause between 2:00 and 2:10. The microphone has no gap before the pause, nothing is recorded after it, and the finished meeting marks the 2 minutes as missing meeting audio |
| 2   | Close it, reopen it at 0:30, play sound                  | Sound is on the meeting track within 10 seconds of playing. No pause. One marked gap of the right length                                                                                               |
| 3   | Reopen it but play nothing until 3:00                    | No pause (decision 2). Sound is recorded once it plays                                                                                                                                                 |
| 4   | Repeat 1 and 2 with Teams, Zoom and a browser            | Same. Note any app that restarts itself                                                                                                                                                                |
| 5   | Open two copies on Windows, close one                    | The other is attached                                                                                                                                                                                  |
| 6   | Pause by hand at 0:30, wait until 2:30                   | Still your pause, no second pause, nothing recorded                                                                                                                                                    |
| 7   | Press Pause at the moment the app returns, 10 times      | The recording never ends by itself                                                                                                                                                                     |
| 8   | Stop the capture helper at 1:00                          | It restarts, then the pause follows. The pause is marked as a pause, not as lost audio                                                                                                                 |
| 9   | Sleep at 1:00 for 5 minutes, then wake                   | Scribe looks first. No pause at the instant of waking                                                                                                                                                  |
| 10  | Run test 1 with live transcription on                    | Microphone loss is no worse than in a normal 2 minutes                                                                                                                                                 |
| 11  | After an auto-pause, press Resume with the app closed    | The microphone records. No second auto-pause                                                                                                                                                           |
| 12  | Close the app at the real end of a call, wait, then Stop | The final transcript, player and export show the pause, and both tracks stay in sync                                                                                                                   |

Things only these runs can answer: whether the Mac keeps sending silence after an app closes; whether attaching to a just-opened Windows app hears sound that starts later; and which apps restart their own sound process.

## Build order after approval

Each step is a separate PR with its own independent review.

1. **Helpers and lookup** (about 250 lines): the reason on `pause`, the Windows trap, the Mac "open" state, lookup by name, the last missing stretch, and pause waiting for a switch. The Live screen does not change.
2. **Reattach and auto-pause** (about 500 lines, mostly tests).
3. **Mock scene, screen test and user manual text** (about 100 lines).

Steps 1 and 2 merge only after the real-computer results are in. Step 2 is not split into "reattach" and "auto-pause", because they share the 2-minute clock.

Two older documents are ahead of the code and get corrected in step 2: `docs/plans/teams-desktop-capture.md` says the recording auto-pauses when Teams exits, and `native/windows-capture/README.md` describes the 2-minute rule as belonging to the app.

## Owner decisions (2026-12-24)

1. **The plan is approved.** The 2-minute rule is the one approved on 2026-10-30.
2. **The app is open again but silent when the 2 minutes end:** do not pause. The app is not closed, and pausing could lose the start of a call you are rejoining. The cost: if you leave the app open and walk away, Scribe keeps recording the microphone, as it does today.
3. **Resume with the app still closed:** no second auto-pause for the same closing. You chose to go on, for example to dictate notes. The rule applies again once an app is attached and closes.
4. **Pause pressed while Scribe is reattaching:** wait up to 5 seconds for the switch to answer, instead of ending the recording. The cost: in that rare moment, up to 5 more seconds may be recorded after you press Pause, and the screen says Recording until it stops. `docs/plans/pause-resume.md` now says so.
5. **Stop and save after 4 hours paused:** planned next, in its own plan and PR. It was approved on 2026-10-30, and no code for it was found. It may need a contract change to show the notice.

## Step 1 as built

Two details differ from the text above:

- **The last stretch** is marked from a new `meetingAppClosed` line that the Windows helper writes to `session.log`, not from the chunk's close reason. A close reason of `sourceChanged` also follows a change of app by hand, and it is missing when the app closes during a pause.
- **An open Mac app** is one with a program running from its own `Contents/MacOS` folder. Any process inside the bundle would also count login items and updaters, which can outlive the app.

Finding an open app by name also applies when a recording starts. On Windows, a chosen app that is open but has made no sound yet is now recorded from the start. Before, its track was reported missing.

## Not in this plan

- Detecting that a call ended while its app stays open.
- Resuming by itself, or widening to whole computer audio.
- An app whose sound moves to a new process while its old ones still run.
