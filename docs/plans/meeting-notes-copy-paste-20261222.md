# Meeting notes by copy and paste: smallest V1 slice

Status: draft for owner approval, independent review pending. Plan and mock-ups only; no app code. It narrows the manual copy-paste route in `agenda-notes-hybrid-plan-20261206.md` and `agenda-routes-plan-20261208.md`. Owner decision 2026-12-22: build the copy-paste route to the user's own ChatGPT, with the reply shown as an unchecked draft.

## Changes approved on 2026-12-23

These replace the parts of the plan below that they touch.

- **Files instead of pasting (owner, 2026-12-23).** The user chooses the agenda and the AI's reply as files, since pasting raw text loses its formatting. Word, PDF, saved email, web page, Markdown and text files are read on this computer, in a separate worker with size and time limits. Pasting stays as a fallback. The finished notes can be saved as a Word file.
- **ChatGPT is recommended, not required (owner, 2026-12-23).** The screen recommends ChatGPT Business and warns that personal accounts, of any AI, do not have its privacy protection by default.
- **One file instead of copies.** Scribe saves one transcript file to attach, plus a short message to paste. The tests behind this are in #769.
- **The notes format is picked, with no default.** The first time nothing is picked; after that the last pick is. The three formats:
  - **Agenda minutes:** the user pastes the agenda sent before the meeting. The notes keep its items in its own words and put short points under each, in spoken order, starting with the speaker's initials. Action Items and Open Discussion come last. A header, an attendee table and a distribution line follow the owner's sample.
  - **By topic:** ChatGPT picks the topics and marks decisions, actions and open points.
  - **Decisions and actions:** the original three lists.
- **The reply is an indented outline, not JSON.** Every note still cites transcript lines, and Scribe still checks that they exist and contain the note's names and numbers.
- **Scribe does not guess the header.** Location, facilitator, note takers, organisations and emails say "Add" until the user types them. They stay when the notes are replaced.
- **Copy notes** gives nested lists, so a word processor should keep the numbering and indentation. Not yet tried in Word.

## What the user does

1. Opens a finished meeting, Summary tab, **Prepare for ChatGPT**.
2. Reads the privacy line, presses **Copy**, pastes into ChatGPT, copies the reply's code block and pastes it into Scribe. A long meeting has numbered parts, each with its own Copy button and reply box.
3. Presses **Add notes**. Scribe shows Decisions, Action items and Left open, each linked to its time in the recording, labelled **Unchecked draft**. The user can remove an item, copy the notes, replace them or delete them.

## Mock-ups

Made in the real app on the mock backend with invented text. The prototype code was thrown away.

![Start](../design-refs/meeting-notes/1-start.png)
![Copy and paste](../design-refs/meeting-notes/2-copy-and-paste.png)
![Reply that cannot be read](../design-refs/meeting-notes/3-bad-reply.png)
![Draft, dark](../design-refs/meeting-notes/4-draft.png)
![Draft, light](../design-refs/meeting-notes/5-draft-light.png)

- The existing on-device summary stays below, under its own heading. Its **Generate Summary** button becomes secondary so the tab has one primary button.
- While the transcript is not finished, **Prepare for ChatGPT** is greyed with the tooltip "Waiting: the final transcript isn't ready yet."
- **Add notes** is greyed until every part has a readable reply. While greyed it uses the standard button style, and it becomes the primary button when enabled: a greyed primary button keeps the accent fill and looks pressable.
- "See exactly what gets copied" expands to the full text, read-only.

## Privacy wording (needs approval)

> The transcript, with speaker names, leaves this computer when you paste it: it goes to OpenAI. Check your ChatGPT data controls, and only share meetings you are allowed to share.

Shown in the dialog above every Copy button. Scribe makes no network call. The copied text also passes through the system clipboard, which the OS may keep in history or sync if the user turned that on.

## What Scribe checks, and what it does not

- Accepts a code block or bare JSON. Anything else is refused with a plain message and nothing is saved.
- Drops rows with a line range outside their part, and says how many it skipped. Never silently.
- Flags an item when a number or name in it is not in the cited lines. It stays visible.
- Merges near-duplicates from the lines repeated between parts.
- Does **not** check that the cited lines support the claim. Hence the label.

No accuracy claim: this route has never been measured with ChatGPT chat. The nearest measurement, the same prompt through Codex on four public meetings, found 14 of 28 annotated decisions strictly and 23 loosely with 0 invented (one judge).

## Approvals needed

1. **Contract** (`packages/contracts/`, with a row in `APPROVALS.md` in the same PR). Five calls, no new event or setting:

   | Call              | Request                                   | Response                                                                                 |
   | ----------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------- |
   | `getNotesPrompt`  | `meetingId`                               | transcript revision; parts with part number, first and last line, text                   |
   | `addChatNotes`    | `meetingId`, revision, one reply per part | the notes, or which part failed and why (unreadable, nothing usable, transcript changed) |
   | `getChatNotes`    | `meetingId`                               | notes or `null`                                                                          |
   | `removeChatNote`  | `meetingId`, item id                      | notes                                                                                    |
   | `deleteChatNotes` | `meetingId`                               | nothing                                                                                  |

   Notes: date added, outdated flag, skipped count, and items (id, decision/action/open, text, time, warning or none).

2. **New file in the meeting folder** (`chat-notes.json`). It is deleted with the meeting or its transcript and moves with the library. Both are tested. Pasted replies themselves are not kept.
3. **IPC and security:** the five names join the existing allowlist on the one call channel. No change to permissions, CSP, sandbox or channels, and no network. Copy reuses the Copy transcript method; paste is an ordinary text box. Reply size is capped in request validation.
4. **The mock-ups and the privacy wording.**

## Left out of V1, deliberately

| Left out                                   | Why                                                                                  | Changes an earlier plan?                |
| ------------------------------------------ | ------------------------------------------------------------------------------------ | --------------------------------------- |
| Excluding lines or speakers before copying | Adds a second screen; the preview shows exactly what leaves, and Trim already exists | Yes, the hybrid plan had it             |
| Notes in PDF or Word export                | **Copy notes** covers sharing                                                        | No                                      |
| Editing an item's wording                  | Remove, or paste into your own document                                              | Yes, the hybrid plan had editable items |
| A separate consent log                     | The user does the sending; the file records the date added                           | Yes, the hybrid plan had one            |
| Measuring accuracy first                   | Owner chose the unchecked-draft label                                                | No                                      |
| "Open ChatGPT" button                      | Opening external links would be a security change                                    | No                                      |

## Build order

Stacked on `feature/meeting-notes`, each reviewed separately, then one PR to `main`.

1. Part splitter, prompt, reply parser and checks, invented-text tests only (about 500 lines).
2. Contract, mock, storage, main-process handlers (about 650 lines).
3. Screen and dialog, with screenshots for approval (about 650 lines).

Part size starts at about 6,000 words and is a single constant. How much one paste into ChatGPT takes is unverified; the first real try on an hour-long meeting settles it.
