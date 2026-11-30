# Gate 7: former manual checks run in the cloud, and what is left for the owner (2026-11-30)

**Status:** Gate 7 **closed by the owner on 2026-11-30**. Open follow-ups: #597, #598.

**Spec:** `apps/desktop/e2e/gate7-manual-checks.spec.ts` (new). **Where it ran:** a Linux cloud container, Electron under a virtual display, the repo's dev build (`npm run build`, then Playwright driving Electron). **Data:** invented meetings only (160 invented transcript segments, three speakers, one summary). No real recordings, no real transcripts.

Run it from `apps/desktop`: `xvfb-run -a npx playwright test e2e/gate7-manual-checks.spec.ts --trace off` (on a Mac or Windows machine, drop `xvfb-run -a`). Set `SCRB_GATE7_OUT=<folder>` to keep the exported files and screenshots for a visual look. It needs no models or capture helper.

## Result

```
✓ exports keep a readable layout, and the Delete dialog says what it deletes (3.6s)
✓ Settings screen: auto-delete wording, confirmation, saving and keeping the choice after a restart (1.6s)
2 passed
```

Also run on the same build: `retention-deletion.spec.ts` and `real-export.spec.ts` (2 passed) and `npx vitest run packages/storage` (321 passed, 3 skipped).

## What this now covers (was "manual, outstanding")

| Old manual item                                     | Now checked by                                                                                                                                                                                                                                                                                                                    | How strong it is                                                                                                                                                           |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Export layout, DOCX and PDF                         | Export through the real Export dialog. PDF: 14 pages, all the same size, every line of text at least 0.5 inch inside the page edges. DOCX: laid out by LibreOffice, same margin check. I also looked at page 1 of each rendered image: title, date, duration, speaker names, timestamps and the page number are present and tidy. | Good for "nothing runs off the page, headings and speakers look right". **Not** a check in Microsoft Word or Preview itself; Word can lay a DOCX out slightly differently. |
| Delete confirmation wording                         | The dialog names the meeting and says "This permanently removes its audio, transcript, summary and exports from this computer."; the tick-box for learned voices and words is shown; **Cancel leaves the meeting on disk**.                                                                                                       | Strong, in the real window.                                                                                                                                                |
| A meeting that is still recording cannot be deleted | The Delete button is disabled on a meeting whose status is `recording`.                                                                                                                                                                                                                                                           | Strong for the button. The backend refusal while a writer lock exists is covered by an existing unit test (`meetings.test.ts`).                                            |
| Auto-delete in the Settings screen                  | Choose 90 days and "Whole meeting": the plain-words sentence is right; Discard resets it; Save asks "Turn on auto-delete?" with "This cannot be undone."; Cancel saves nothing; "Save and turn on" saves; after an app restart the screen still shows 90 days and Whole meeting.                                                  | Strong. Settings were read back through the real bridge.                                                                                                                   |

Note: the dev build shows a "Mock backend" badge because the Recordings screen also lists built-in sample meetings next to the real seeded one. The meeting that was exported and deleted-then-cancelled is the real one on disk.

## Still not proven (honest list)

- **Installed build:** the six steps below were run by the owner on an installed Scribe 0.2.0 (see the result section); the automated spec and both earlier walkthroughs ran on development builds.
- **Real speech through the real final pass in the cloud:** not possible here (no models). The Mac and Windows walkthroughs of 2026-11-14 and 2026-11-15 remain the evidence for import, search and delete on real transcription.
- **Word or a native PDF viewer:** not opened by an agent (see the first row).
- **"Exactly the chosen data" gaps, unchanged:** delete during an import or summary; delete interrupted by a crash at points other than right after the folder rename (one case is unit-tested); locked files on Windows; symlinks and junctions (no symlink test exists under `packages/storage`); index-upgrade backups not bringing a deleted meeting back. These are the plan's D5, D6, D9 and D10 and were not re-verified here.
- **Owner approval of the gate:** **given 2026-11-30** ("Closing Gate 7 is approved", with a note that further manual checks wait for the owner's availability in the morning). The gate is closed with the items above still unverified; they are tracked in #597 (deletion edge cases) and #598 (Mac installed-build run).

## Installed-build result (owner, Regiurn, 2026-11-30)

The owner ran the six steps below on Scribe 0.2.0 installed on Regiurn (built from `main` commit bca5a120) and reported **"All pass"**: import, search, export in both formats opened in Word and a PDF viewer, Delete wording and Cancel, and the Settings auto-delete screen. These are the owner's pass/fail judgements as typed in chat; no per-step notes or screenshots were attached. The first launch showed "Setup incomplete" because of an agent install mistake (incident A-1317, merged in PR #592), fixed before the steps ran. Not covered by this run: the deletion edge cases listed above, a synthetic-only test clip, and the summary model (not installed).

## Owner checklist (Regiurn, about 10 minutes, installed Scribe)

Use the Scribe app you normally launch on Regiurn (the installed one, not `npm run dev`). **Do not turn auto-delete on and press "Save and turn on"** on your real library: it would delete real old meetings at the next start.

1. Make a short test file: record yourself for 20 seconds saying a few made-up sentences (for example in Windows Voice Recorder), or reuse an existing test clip. Not a real meeting.
2. In Scribe, go to **Recordings**, click **Import**, choose that file, click Import. Wait until it shows as ready.
3. Type one word you said into the **search box** above the list. The meeting should appear. Click it and open the **Transcript** tab. The word should be there. (Pass or fail: ______)
4. Click **Export**, choose **.docx**, export, then do it again with **.pdf**. Open the .docx in **Word** and the .pdf in your usual PDF viewer. Look for: title and date at the top, speaker names, timestamps, nothing cut off at the page edge, readable text. (Pass or fail: ______)
5. Click **Delete** on the imported meeting. Read the message: it should name the meeting and say it permanently removes audio, transcript, summary and exports. Click **Cancel** first and check the meeting is still there. Then click Delete, then **Delete** again. The meeting should disappear from the list and a search for your word should find nothing. (Pass or fail: ______)
6. Go to **Settings**, then Storage. Change "Auto-delete meetings after" to **30 days** and press **Save**. A box titled "Turn on auto-delete?" should appear. Press **Cancel**. Then press **Discard** on the bar at the bottom. The setting should be back to **Never**. (Pass or fail: ______)

Send the six pass/fail results (and a screenshot of anything that looks wrong). If all six pass, Gate 7 can go to owner approval.
