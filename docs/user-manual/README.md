# Scribe User Manual

Scribe records your meetings on your own computer and turns them into text. Scribe itself uploads nothing, but a cloud-synced folder you choose for your library may be uploaded by that service (see section 1). Known problems are listed in [known-issues.md](known-issues.md); please read it before relying on Scribe for an important meeting.

Checked against the app on `main` on 2026-11-13 by reading the app's screens and code. Things not tried on a real Windows or Mac install are marked **(unverified)**.

## 1. Before you start

- **Setup.** The app needs its helper tools and speech models on the computer. If something is missing, the title bar shows **Setup incomplete** (hover it for the reason) and recording is blocked. A build that is not set up for real recording shows a simulated mode and says so in the title bar; do not use it for real meetings.
- **Models** are downloaded separately from the app and kept on this computer. In packaged builds, **Settings > Models** can download required models and the optional summary model. Updating or reverting speech models is **not implemented** on the real backend; do not rely on those controls. A fully offline installed workflow on both platforms remains **(unverified)**.
- **Permissions.** Allow the microphone, and on Mac the system-audio permission, when asked. If you refused, change it in the system settings and try again. **(unverified on a clean install)**
- **Where files go.** The first time, you choose a library folder. All meetings, exports and voice profiles live there. If you pick a folder that is synced to the cloud (for example iCloud Drive, OneDrive or Dropbox), your operating system or that service may upload the files even though Scribe itself never does.

## 2. Record a meeting (Live)

1. Open **Live**. Pick the **Meeting app** and **Microphone**. **Whole computer audio** records everything the computer plays, so use it only when needed.
2. Use **Test mic** to check your microphone without saving anything.
3. Choose **Start**. Use **Pause** and **Resume** as needed, and **Stop** to finish. Keyboard: Ctrl/Cmd+Shift+S starts or stops, Ctrl/Cmd+Shift+P pauses or resumes.
4. Your microphone and the meeting audio are saved as two separate tracks.

Switching the microphone or the meeting app during a recording is supported on Mac. **Windows: not confirmed (unverified).**

**Live text.** Text appears while people speak. It is provisional and will change. If the live text falls behind or stops, the title bar says so; the recording itself continues. **Jump to Live** (Ctrl/Cmd+Shift+L) returns to the newest text.

**Warnings.** Alerts such as **Mic silent**, **Low disk**, **Device changed**, **Permission lost**, **Audio missing** and **Meeting app closed** appear on the Live screen. **Audio missing** means sound was not saved; it is not a pause you chose.

**Mini window.** While you record, a small always-on-top window shows the status, **Pause/Resume**, **Stop**, **Hide** and **Open Scribe**. **Hide** hides this window without ending the recording. There is no expand or resize toggle.

## 3. After you stop: the final pass

When you stop, Scribe re-reads the saved audio to produce a more accurate transcript and to work out who spoke. A banner on the meeting says it is still being processed and shows progress. The text is provisional until it finishes. If it fails, the meeting page offers a retry; your audio is kept.

## 4. Recordings

**Recordings** lists your meetings. Filter by Recorded or Imported, and search with Ctrl/Cmd+F. Open a meeting to see **Transcript**, **Summary** and **Audio**.

- **Transcript:** click a timestamp to play from there. Space plays or pauses; the arrow keys step through words.
- **Audio:** play, mute, and see the two tracks and a timeline of any gaps.
- You can change a meeting's date from the meeting page.

## 5. Corrections

Select a word or phrase and press Enter (or click it) to type the correction. Corrections are kept in the saved file and are not overwritten by later model text. Undo and redo with Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z (or Ctrl+Y). Corrections you mark to remember feed the **Vocabulary** list.

## 6. Speakers

Meetings first show anonymous speakers. **Speakers** lists saved voice profiles (stored as numbers, not recordings). You can **Rename**, **Merge** or **Delete** a profile. Suggested matches appear for you to accept or reject. Splitting one profile into two is not offered.

## 7. Vocabulary

**Vocabulary** lists terms Scribe should recognise. You can **Edit**, **Disable** (kept but not used) or **Delete** a term, and review suggested terms. Changing the list does not rewrite past transcripts.

## 8. Summaries

On a finished meeting, open **Summary**, choose **Brief** or **Full**, then **Generate**. Summaries are made on this computer. They list action items, decisions and open questions with their source times. You can edit entries (marked **Edited**) and regenerate. After the transcript changes, **May be outdated — regenerate?** appears. Check a summary against the transcript before you act on it; items marked **Needs review** or **Unconfirmed** are uncertain.

## 9. Export

On a meeting, choose **Export**: **Transcript**, **Summary** (needs a generated summary), or both, as **DOCX** or **PDF**. Options include title, duration, speaker names, timestamps and showing corrections. Files go to the meeting's exports folder, which the dialog can open. PDF layout on both systems: **(unverified)**.

## 10. Import

On **Recordings**, choose **Import** and pick a WAV, MP3, M4A, FLAC, Opus or Ogg file. Your original file is untouched. Scribe makes a new meeting, shows progress, and you can cancel. **Build voice profiles from this file** is off by default; switch it on only if you have permission from the people on the recording.

## 11. Delete and storage

- **Delete** on a meeting asks you to confirm, then removes its files. If some files cannot be removed, it lists them and offers **Try again**. This is not secure erasure: backups and copies you made remain.
- **Settings > Storage** can auto-delete after 15, 30, 60, 90, 180 days or 1 year (default **Never**), either **Audio** only or **Audio & Transcript**.
- Scribe keeps everything on this computer and uploads nothing itself; a cloud-synced library folder may be uploaded by its service. Protect it with your system's disk encryption (BitLocker or FileVault). A privacy reminder about recording consent may appear; it is not legal advice, and you are responsible for consent.

## 12. Settings

**Audio:** microphone and meeting app. **Automatic gain control** evens out quiet speech in the final transcript; your saved recording is never changed. **No audio detected warning** tells you while recording if the microphone sends no sound at all. Greyed-out switches do nothing yet. **Transcription quality:** Fast, Balanced or Accurate. **Summary default length.** **Theme:** Light, Dark or System. Changes are saved with the save bar.

## 13. Packaged app and Windows

- The packaged Mac app is signed only ad hoc, so macOS may ask you to approve it. **(unverified on another Mac)**
- The Windows package is built with `scripts/package-win.ps1`. **Windows: running the packaged app end to end is unverified.**
- **Windows differences:** Microsoft Teams cannot be recorded on its own, so Scribe records everything on that output device (see known issues). On Mac this does not apply.

## 14. Help and About

**Help** (F1) contains this searchable User Manual, Troubleshooting and Known issues, alongside the version, credits and verified third-party notices. The manual is included in the installed app and can be read without an internet connection. **Open logs folder** in About shows the log files, which hold technical details and no transcript text or audio.

## 15. Meeting notes from your own AI chat

Scribe can help you turn a finished transcript into meeting notes, using an AI chat you already have, such as ChatGPT. Scribe never contacts the AI itself. It saves a transcript file for you to attach, and reads the answer you bring back. This is separate from the summary that Scribe makes on this computer, which is lower on the same tab.

This section was checked against the app on `main` on 2026-12-24 by reading its screens and code, not by using an installed copy **(unverified)**.

**Privacy.** The transcript file holds what everyone said, with speaker names. When you attach it to an AI chat, it leaves this computer, and that service decides how it is stored and used. Only share meetings you are allowed to share. The window recommends ChatGPT Business and warns that personal ChatGPT, Claude and Gemini accounts may train AI on your chats unless you turn that off in their settings.

### Make the notes

1. Open a finished meeting and choose its **Summary** tab. Under **Meeting notes from your AI chat**, choose **Prepare for AI chat**. The button stays greyed out until the final transcript is ready.
2. Pick a **Notes format**. Nothing is picked the first time; after that, a new meeting starts with the format you used last.
3. For **Agenda minutes**, add your agenda if you have one: use **Choose agenda file**, or type or paste it. Name the speakers first, because these notes use their initials.
4. Choose **Save transcript file**. Scribe saves a text file in the meeting's exports folder and opens that folder.
5. Choose **Copy message**.
6. In your AI chat, start a new chat, attach the file, paste the message and send it. For ChatGPT, the window says which level to use.
7. The message asks the AI for a file. Download that file, then pick it with **Choose reply file**. If the AI answered in the chat instead, copy its whole answer and paste it into the reply box.
8. Choose **Add notes**.

A very long meeting is split into numbered parts. Do steps 4 to 7 for each part, then choose **Add notes**.

If you change the format or agenda after adding a reply, copy the new message and get a new reply. If the transcript changes while the window is open, Scribe adds nothing and asks you to save the file and start again.

### Notes formats

- **Agenda minutes:** short notes on what each person said, under your agenda's own items. Action Items and Open Discussion are added at the end if your agenda lacks them. Without an agenda, the AI picks the topics.
- **By topic:** points under topics the AI picks, with decisions, actions and open points marked.
- **Decisions and actions:** only what was decided, who does what, and what was left open.

### Check the notes

AI can be wrong or miss things, so the notes always carry the label **Unchecked draft**. Check each line against the recording before you rely on it.

- **Times:** choose the time beside a note to play the recording from there.
- **"Check" labels:** the note has a name or number that is not in the transcript lines it points to.
- **Lines left out:** if Scribe cannot match part of the reply to the transcript, it leaves it out and says how many lines were skipped.
- **No label is not proof:** Scribe checks that the transcript lines exist and contain the note's names and numbers. It does not check that they support what the note says.
- **"May be outdated":** the transcript changed after you added the notes, for example because you corrected a word or renamed a speaker. The notes do not update by themselves.

### Change, share or delete the notes

- **Details:** Agenda minutes open with a header and a list of attendees. Scribe fills in the subject, the date and everyone who spoke. You type the rest, such as the location, the note taker and email addresses, and can add or remove attendees.
- **Remove a line:** choose the X beside it. This cannot be undone. Agenda items and the main headings of Decisions and actions have no X. You cannot reword a line in Scribe; copy or save the notes and edit them there.
- **Copy or save:** **Copy notes** puts the notes on the clipboard, and **Save as Word** asks where to save a Word file. Both say at the top that this is an unchecked draft, but they leave out the times and the "Check" labels, so check the notes in Scribe first. How they look in Word is **(unverified)**. **Export** does not include these notes.
- **Replace:** takes you through the steps again. The new notes take the place of the old ones, and the details you typed stay.
- **Delete notes:** asks you to confirm, then removes the notes and the details you typed. The agenda, recording, transcript and summary stay. So do files you already saved, including the transcript file in the exports folder.

The notes and the agenda are kept with the meeting and are deleted when the meeting is deleted.

### Files Scribe can read

The agenda and the reply can each be a Word (.docx), PDF, saved email (.eml), web page (.html or .htm), Markdown (.md) or text (.txt) file of up to 25 MB. A scanned PDF holds only pictures of text, so Scribe cannot read it. If a file does not work, paste the text instead.

## Troubleshooting

| Problem | Check first |
| --- | --- |
| Cannot record, "Setup incomplete" | Hover the label for what is missing |
| No microphone level | System microphone permission, chosen device, **Test mic** |
| No meeting sound | Meeting app choice, system-audio permission, or **Whole computer audio** |
| Live text behind | The recording is still saved; the final pass fixes the text |
| **Audio missing** | A gap, not a pause; see the Audio timeline |
| Final pass failed | Retry from the meeting page; audio is kept |
| Import failed | File type, free disk space; pick the file again |
| Delete left files | Close anything using the folder, then **Try again** |
