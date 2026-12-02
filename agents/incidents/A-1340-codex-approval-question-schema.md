### A-1340 — 2026-12-02 — Codex — approval prompt used an unsupported field

- **Agent:** Codex (model and effort unavailable from session metadata; Windows Codex Desktop)
- **What failed:** My first asynchronous approval request used a `question` field, which the tool schema rejects; no user prompt was sent by that call.
- **Impact:** One failed tool call and a short delay. No repository state changed.
- **Correction / remaining risk:** Reissued the request using the supported `title` field. The request later became moot when I stopped the inference run. Low.
