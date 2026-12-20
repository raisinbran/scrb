# Gate 4: undo, privacy banner and import rule, measured (2026-11-30)

**Verdict: all three remaining Gate 4 items now have automated evidence, and the run found and fixed two gaps in undo. Together with the speaker-error and wrong-match numbers in [gate-4-speaker-scoring-20261130.md](gate-4-speaker-scoring-20261130.md), every Gate 4 criterion now has evidence. The owner approved the speaker-error and wrong-match results on 2026-11-30; the gate is not closed, because it still waits on the owner's hand check in the installed app (listed at the end).**

Numbers and plain words only. Invented vectors and the mock backend; no audio, no owner recordings. Run in the cloud, no local machine.

## The criteria (Development Plan, Gate 4)

1. Every assignment can be undone.
2. The banner reappears on each new recording where the rule applies.
3. An imported file changes no profile unless the user turned that on for it.

## 1. Every assignment can be undone

**Gaps found and fixed (both reached in the real app, neither caught before):**

- **Undo button stayed disabled after a change on a meeting's Speakers tab.** Renaming, merging or splitting a speaker there worked, but the Undo button on the Transcript tab did not learn of it, so the change could not be undone from the screen (the backend could undo it). Fixed in `MeetingDetailView.tsx`: after a Speakers-tab change the Undo state is read again. New test: `Recordings.test.tsx`, "keeps Undo available after a speaker is renamed or merged on the Speakers tab" (failed before the fix, passes after).
- **Renaming or merging a voice profile on the Speakers screen had no Undo or Redo in the app.** The backend and contract already had `undoProfileChange` and `redoProfileChange`; no screen called them. Fixed in `SpeakersScreen.tsx`: two icon buttons next to the title ("Undo profile change", "Redo profile change"), enabled from `getProfileUndoState`. New test in `screens.test.tsx` covers a rename and a merge, each undone (and the rename redone). This is a small UI addition (about 40 lines, no contract change); the design guide says undo and redo "exist in the Recordings transcript only", so the owner should confirm the placement (confirmed 2026-12-17, see item 3 below).

**Every way a speaker gets a name or a profile, with the test that undoes it** (new file `apps/desktop/src/main/speaker-undo.test.ts`, real library and the real backend handlers):

| Way a speaker is assigned                     | Undo and redo checked                                                           |
| --------------------------------------------- | ------------------------------------------------------------------------------- |
| Automatic profile match (import or recording) | yes; also `profile-matching.test.ts` (import, with the notification)            |
| Accepting a suggested name                    | yes; undo removes the profile growth it caused; redo caveat below               |
| Naming a speaker by hand (creates a profile)  | yes; undo also removes the profile the rename created                           |
| Merging two speakers in a meeting             | yes                                                                             |
| Moving words to another speaker               | yes                                                                             |
| Splitting a speaker                           | yes; also across a restart in `meetings.test.ts`                                |
| Renaming and merging voice profiles           | yes, in the backend (`speaker-undo.test.ts`) and on screen (`screens.test.tsx`) |

**Not undoable, on purpose:** deleting a voice profile is a permanent removal (the dialog says so). A test pins that: after a delete the undo state is empty. It is not an assignment, but it is the one profile edit with no undo.

**Known limitation, unchanged:** after Undo then Redo of an accepted suggestion (or a hand rename that grew a profile), the speaker has its name and profile link again but the profile's voice contribution is not restored until the next reconcile. Documented in `profile-learning.test.ts` since before this work. Undo, which is the gate's wording, is exact.

## 2. The banner reappears on each new recording where the rule applies

Parts already covered before this run: the rule itself (`privacy.test.ts`: listed states and countries, unlisted states, OS-country fallback) and the screen (`components.test.tsx` and `LiveScreen.test.tsx`: dismissed for one recording, back at the next one).

**Missing and added:** nothing tested that the recording controller in the main process asks the rule for every new recording. New tests in `recording.test.ts` use the real rule with a changing saved location: IL then IL again (banner flag true both times, new meeting each time), then NY (false), then WA (true); the rule is asked four times. A second test: if the rule file cannot be read, the flag is true (the banner is shown, not hidden).

**Notifications switch (owner decision, 2026-11-30).** The requirements say the banner "cannot be turned off", but the app has a Settings > Notifications switch for it (on by default, per the owner's 2026-11-27 decision). The owner decided that turning the switch off must not remove the banner: it now shows for about 8 seconds at the start of each new recording, with the usual close button, then hides; the switch's help text says so. With the switch on, nothing changed. Tests: `notifications.test.tsx` (stays up with the switch on; with it off it shows, hides at 8 seconds, returns for the next recording, closes by the button without the Settings pointer, and returns if the switch is turned back on) and `screens.test.tsx` (the help text).

## 3. An imported file changes no profile unless turned on for it

Already covered: the choice defaults to off in the dialog and is sent per file (`Recordings.test.tsx`); an import keeps `voices.json` only when it opted in (`imports.test.ts`); the import banner is requested only when building profiles.

**Added** (`import-profile-optin.test.ts`): the same imported file is run twice through the same steps the import takes (save voices, apply the pass, match), then the owner accepts a suggestion and names an unknown voice by hand.

| Choice | voices saved | Existing profile auto-assigns a speaker | Profile store after (all fields) | New profile | Profile grown           |
| ------ | ------------ | --------------------------------------- | -------------------------------- | ----------- | ----------------------- |
| Off    | no           | yes (allowed: names may be suggested)   | identical to before              | none        | no                      |
| On     | yes          | yes                                     | changed                          | 1 created   | yes (12 segments added) |

The "on" run proves the check can fail. The "off" result matches the rule: existing profiles may still name speakers, and nothing is built or grown.

## Commands

```
npx vitest run apps/desktop/src/main/speaker-undo.test.ts apps/desktop/src/main/import-profile-optin.test.ts apps/desktop/src/main/recording.test.ts
npx vitest run apps/desktop/src/ui/screens/screens.test.tsx apps/desktop/src/ui/screens/recordings/Recordings.test.tsx
npm run check
```

## What still needs the owner

1. ~~Approve Gate 4.~~ **Done (owner, 2026-11-30):** the owner approved the wrong-match result (1 of 64 under the 2% limit, small sample noted) and the speaker-error result, "approve if you rec". The gate still waits on item 2.
2. **A short hand check in the installed app** (no automated test can see it): rename a speaker on a meeting's Speakers tab and press Undo on the Transcript tab; rename and merge a profile on the Speakers screen and press the new Undo; start two recordings in a row with a listed state saved and look for the banner each time; turn the Notifications privacy switch off and check the banner shows for about 8 seconds and the close button works.
3. ~~Decide where the profile Undo and Redo buttons sit.~~ **Done (owner, 2026-12-17):** keep them beside the Speakers title, where they are built. The owner chose this from a mockup that compared it with the voice card's button row. The gate still waits on item 2.
