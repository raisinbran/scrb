# UI items the owner asked for, 2026-11-25 to 2026-11-27 (checklist to verify in the real app)

Source: the owner's messages in the planner session. Status column is what to verify in the **real Electron app with the tonal design on**, not the browser preview. Planned items have no code yet.

Status refreshed 2026-11-29 against main: the tonal design is now set for every build in `apps/desktop/index.html` (`data-design="tonal"`), so it is no longer limited to a dev browser. This list is owner requirements to accept, not proof of merged source or installed-app behaviour. Verify each item in the installed app; the installed Mac app was behind main on 2026-11-29. Rows 13 and 14 (floating banners, dismiss button) are historical where the later notice-strip, alert-strip and toast redesign (#552, unmerged, rejected in review) supersedes them; #552 is not an installed fix.

## Design and controls

| # | Owner request | Verify |
| - | ------------- | ------ |
| 1 | Cards on a page tone, contrast shading, no outlines, one card gap, two radii | every screen |
| 2 | Toggled button = dark fill (`--color-control`), available = lighter fill, disabled = about 30% of idle fill (supersedes the earlier version) | all rows of buttons, incl. Summary (no square corners anywhere) |
| 3 | Every button, input and tab keeps the card inset from every card edge; text and buttons share one left edge; Transcript tab text aligned with content above and below | all cards |
| 4 | Similar buttons have the same size, padding and text style across Live and Recordings (A- / A+ and every other shared button) | Live, Recordings |
| 5 | No empty gap between a card top and its first content (Transcript, Summary, Settings Location) | those panels |
| 6 | Settings Location section: no huge empty vertical space, use the width | Settings |
| 7 | Live transcript panel layout: sensible button grouping (not one left and four far right), compared with 9/10 apps | Live |
| 8 | Recordings: no "< Recordings" back button; the sidebar item closes the detail | Recordings |
| 9 | Search filters built into the search bar (Discord style), not a separate row | Recordings list |
| 10 | Submenus all the same width | Settings, Recordings, Speakers, Vocabulary |
| 11 | Vocabulary: terms not bold; big empty panel reconsidered (owner undecided) | Vocabulary |
| 12 | Long recording titles: ellipsis at the cutoff and slow scroll on hover | Recordings list |

## Banners and progress

| # | Owner request | Verify |
| - | ------------- | ------ |
| 13 | Dismiss is the small X close button at the top right, tooltip "Dismiss", never a text button (PR #545 is fixing the two text-button banners) | every banner, notice, toast |
| 14 | Banners float and never push content down; fill clearly different from the card; stacked banners same width and left edge | Live, Summary, Recordings |
| 15 | "Summary may be outdated" banner dismissable | Summary |
| 16 | "Final transcript is in progress" banner slim; remove the "Time since you opened this" text | Recordings detail |
| 17 | Processing bars fill with real progress; consistent spacing between the label and the bar; unfilled part visible; messages end with "..." | Library rows, detail, banner |
| 18 | Sidebar Recordings icon while processing: existing outline icon, slow spin, small accent dot (reduced motion: dot only) | Sidebar |
| 19 | Clickable timestamps show the pointer cursor; the followed live line has a subtle accent background | Transcript, Live |
| 20 | Audio: Play/Pause are icon buttons with state tooltips; one speed menu; skip icons like macOS Voice Memos (15 s) | Audio tab |

## Speakers

| # | Owner request | Verify |
| - | ------------- | ------ |
| 21 | Contacts-style list plus detail card (option 1); Split into and Merge into in the detail; meeting Speakers tab | Speakers, meeting tab |
| 22 | Empty state aligned (heading, text, card tops) and a real empty detail panel (fix in progress) | Speakers |

## Planned, not built yet (plans #526, #527, #528)

Initials in notes exports with a settings toggle (full names in the app), date format setting with a US default of mm/dd/yy, country then state/province searchable location menu, queued state for multi-file import, remembered export/import folders, build-voice-profiles-later question, in-app problem report and crash report, optional shared-folder sync across computers.
