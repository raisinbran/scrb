### A-1542 — 2026-12-08 — Claude — Model run capped at 18 minutes could not finish one meeting

- **Agent:** Claude (Sonnet 5.5, Regiurn over Remote Control)
- **What failed:** I started the CPU-only speech run on public AMI audio with 2 threads and an 18-minute cap without first timing a short clip. The shortest meeting (about 14 minutes of audio) did not finish, so the model-output half of the evidence run has no data. The program's own end time (20:02 PT) was also far later than the cap (about 18:55 PT), so the cap timer did not fire when expected (cause unknown; the PC may have slept).
- **Impact:** About 18 or more minutes of Regiurn CPU use with no result; the evidence note is reference-only and slice 2 needs a longer approved run.
- **Root cause and correction:** I assumed a speed instead of measuring one 60-second clip first. Next run: time a short clip, then size the budget and ask for approval beforehand.
- **Remaining risk:** Low; no recordings or processing were running (checked at start and every 10 seconds).
