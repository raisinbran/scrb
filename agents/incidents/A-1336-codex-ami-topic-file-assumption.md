### A-1336 — 2026-12-02 — Codex — AMI decision fixture assumed a topic file existed

- **Agent:** Codex (model and effort unavailable from session metadata; Windows Codex Desktop)
- **What failed:** The first count-only fixture probe used `loadMeeting`, which returns no meeting when a topic annotation is absent. ES2006c has public word and decision annotations but no topic XML.
- **Impact:** The first probe reported ES2006c as unavailable; no model run used that result.
- **Correction / remaining risk:** Added a word-only AMI loader for decision references and repeated the count-only probe. Low.
