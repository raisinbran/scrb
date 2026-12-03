# Brief 14 — Mac real-audio echo and noise results

Date: 2026-12-02 PT. Source: public AMI ES2004a first 180 seconds, played through MacBook Air speakers at 50%. Capture: existing 0.3.0 `scrb-capture` helper and `echo_spike.mjs`, with simultaneous whole-computer meeting and microphone tracks. No Scribe installation, update, replacement, owner recordings, or owner profile/library use.

| Run | Echo removal | Remote speech left on mic (dB below meeting) | Local voice kept | Duplicate “You” fragments | Bypass reason |
| --- | --- | ---: | --- | --- | --- |
| A — remote-only | Off | -2.8 dB (mic was louder) | N/A | Not counted; helper makes no transcript | N/A |
| B — remote-only | On | 20.2 dB | N/A | Not counted; helper makes no transcript | None; voice processing started |
| B — separate voice pass | On | Not used for remote-only metric | Yes; mic RMS rose 7.7 dB vs B in the same 60–95 s window | Not counted; helper makes no transcript | None; voice processing started |
| Background bed — remote + generated room tone | Off | -2.4 dB (mic was louder) | N/A | Not counted; helper makes no transcript | N/A |

The remote metric is the median meeting-minus-mic level over 20 ms frames where the public source clip was active. The source-to-recording envelope correlations were 0.976 (A), 0.940 (B), and 0.832 (background bed). A and B each saved 36 chunks per track for about 180 seconds, with no positive gaps, sample skips, or dropped frames. B reduced the remote mic/meeting ratio by about 23.1 dB relative to A.

The on-mode meeting track was 10.8 dB lower than off over source-active frames. The helper reported `voiceProcessing` at 48 kHz/9 channels and ducking readback `set 0 get 0 advanced false level 10` (minimum). Echo removal reduced remote leakage, but the meeting-track attenuation is material. The added AMI source was also played through speakers, so its +7.7 dB mic increase shows that playback was not fully removed; it does not establish human near-end voice fidelity.

The background bed was a generated 180-second room-tone file played at 25% player level together with the same AMI source. It produced healthy 36-chunk tracks; mic RMS was +0.23 dB over A for the full run. The UI offers Off/Standard/Strong, but those values are not wired to the processing path: `noiseFilter.ts` supports filtering a saved mic copy and the APM helper accepts a noise-suppression parameter, while the echo-removal caller explicitly supplies `noiseSuppression: 'off'`; the UI setting uses a different value scale with no mapping. No suppression claim is supported.

The native helper does not generate Scribe transcript rows, so duplicate “You” fragment counts are unavailable for every run. The 0.3.0 desktop bundle could not be opened through LaunchServices (`kLSNoExecutableErr`), so this test did not exercise the UI transcription pipeline. No transcript text was generated.

**Verdict: partly works.** The experimental macOS path reduced remote leakage by about 23 dB on the mic relative to the meeting track, but attenuated the meeting track by about 10.8 dB. The loudspeaker voice pass survived partially; it was not a human near-end test. Next: treat meeting-track ducking as a blocker, wire the UI noise-suppression levels into the helper if that control is intended to work, then validate with an actual Scribe transcript and a human voice captured at the mic.

All source clips, capture tracks, logs, converted WAVs, and analysis outputs remain under `/private/tmp/scrb-echo-real-20261203/`; none are in Git. The original speaker level was restored to 6% and muted. Privacy permissions were not changed.
