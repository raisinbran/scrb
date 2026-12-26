# Speeding up the final transcript: measurements, 2026-12-26

Status: research. Nothing here changes Scribe. Short tests on BCH-W10 (i7-14700K, RTX 3080 12 GB, Intel UHD 770, 32 GB RAM), requested by the owner after an 8-hour meeting took 10 hours to process ([Gate 8, section 15](../gates/gate-8-drift-diagnosis-and-rerun-20261125.md)).

**Measured** means timed or read on this PC. **Estimate** means worked out from short runs; no option was run on 8 hours.

## Summary

| Option                             | Measured speed-up                                                                         | Accuracy                        | Works on                        |
| ---------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------- | ------------------------------- |
| NVIDIA card, same model (CUDA)     | about 28 times (speech to text)                                                           | same                            | NVIDIA cards only               |
| Parakeet TDT 0.6B v3, processor    | about 12 times at 2 threads, 8 to 9 at 4                                                  | slightly better on this meeting | any 64-bit PC (Mac not tested)  |
| More speaker-labelling threads     | 1.7 times at 4, 2.6 times at 8                                                            | same                            | PCs with the cores              |
| Smaller voice model (CAM++)        | 2 times (speaker labelling)                                                               | about the same on this meeting  | any                             |
| NVIDIA card for speaker labelling  | none: slower than the processor                                                           | same                            | NVIDIA cards only               |
| Vulkan (built-in or separate card) | Intel built-in 1.5 times over 2 threads, at a third of the power; RTX 3080 14 to 25 times | same                            | tested on Intel and NVIDIA only |

## Method

- Audio: public AMI meeting ES2004a, 17.5 minutes, headset mix and one room microphone (`Array1-01`). Reference words from the AMI manual annotations. No owner recordings, nothing played or recorded.
- Today's setup: the installed Scribe 0.5.1 `whisper-cli.exe`, large-v3-turbo q5_0, Silero voice detection and the app's flags, at 2 threads (the Balanced setting) and 4.
- Parakeet: `sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8` with sherpa-onnx 2.0.1 `vad-with-offline-asr`, Silero detection.
- Graphics card: official whisper.cpp release `b5907` CUDA 12.4 build.
- Speaker labelling: the installed `scrb-sherpa.exe`, driven as the app drives it (diarize at threshold 1.0, then voice prints for up to 200 segments per cluster), then the app's own `decideSpeakers`.
- Temperature and power: LibreHardwareMonitor 0.9.6 with PawnIO 2.2.0, one reading a second. Each run started after the CPU cooled to near idle. A run would have been stopped after 120 s at 100 °C; none was.
- Word error rate: lower case, punctuation removed, all speakers merged by start time. Overlapping speech is counted against every engine alike, so compare the numbers with each other, not with published ones.
- "Dropped" blocks: 30 s blocks with 20 or more reference words where the output has under a quarter of them.

## Speech to text (measured)

| Setup               | Clip    | Time       | Word errors | Without fillers | Dropped blocks | CPU °C avg/peak | CPU W avg/peak | RAM peak |
| ------------------- | ------- | ---------- | ----------- | --------------- | -------------- | --------------- | -------------- | -------- |
| Today, 2 threads    | headset | 9 min 50 s | 28.1%       | 24.4%           | 0 of 32        | 81 / 97         | 124 / 174      | 1.0 GB   |
| Today, 2 threads    | room    | 8 min 20 s | 41.1%       | 38.0%           | 8 of 32        | 83 / 94         | 131 / 179      | 1.0 GB   |
| Today, 4 threads    | headset | 5 min 16 s | 28.1%       | 24.4%           | 0              | 94 / 100        | 172 / 196      | 1.0 GB   |
| Today, 4 threads    | room    | 4 min 37 s | 41.1%       | 38.0%           | 8              | 94 / 100        | 176 / 199      | 1.0 GB   |
| Parakeet, 2 threads | headset | 50 s       | 23.4%       | 21.1%           | 0              | 75 / 89         | 118 / 162      | 1.3 GB   |
| Parakeet, 2 threads | room    | 41 s       | 37.4%       | 35.1%           | 7              | 75 / 90         | 119 / 146      | 1.2 GB   |
| Parakeet, 4 threads | headset | 39 s       | 23.4%       | 21.1%           | 0              | 79 / 94         | 135 / 174      | 1.3 GB   |
| Parakeet, 4 threads | room    | 29 s       | 37.4%       | 35.1%           | 7              | 77 / 94         | 144 / 183      | 1.3 GB   |
| RTX 3080, 2 threads | headset | 21 s       | 27.9%       | 24.3%           | 0              | 60 / 73         | 91 / 151       | 0.7 GB   |
| RTX 3080, 2 threads | room    | 18 s       | 40.4%       | 37.4%           | 8              | 62 / 72         | 94 / 161       | 0.7 GB   |
| RTX 3080, 4 threads | headset | 20 s       | 27.9%       | 24.3%           | 0              | 64 / 69         | 109 / 155      | 0.7 GB   |
| RTX 3080, 4 threads | room    | 15 s       | 40.4%       | 37.4%           | 8              | 61 / 71         | 93 / 128       | 0.7 GB   |

The 4-thread processor runs spent 66 s (headset) and 43 s (room) at 100 °C. The card drew 167 to 181 W on average and peaked at 230 W and 67 °C; the model adds 573 MB of card memory. The official release's processor build took 10 min 38 s on the headset clip, so the card's gain is not from a newer build. Another app was using the card at about 35% during the processor and CUDA runs.

Average CPU fan speed at 2 threads: today 98%, Parakeet 85 to 87%, CUDA 56%, Vulkan 35 to 37%.

**Estimate for the 8-hour meeting track** (measured today: 6 h 34 min): about 15 minutes on the RTX 3080, 25 to 35 minutes with Parakeet on 2 threads. Runs of 20 to 50 seconds are too short to show where temperature settles.

## Why they are faster

**Where today's time goes (measured, headset, 2 threads):** of 590 s, the encoder took 508 s (26 windows of 19.5 s each) and the decoder about 78 s. whisper.cpp reports 32 encoder layers and 4 decoder layers, and 1500 encoder positions for each 30 s window.

**Graphics card:** the same model and weights. The encoder is large matrix multiplication, which a card does across thousands of cores at once. Measured: the encoder went from 19.5 s to 0.076 s a window. The decoder, one token at a time, gained less (4.6 ms to 0.4 ms a step), and token sampling stayed on the processor (7 s), which is now a large part of the 20 s.

**Parakeet:** mainly a much cheaper encoder.

- Its encoder keeps 1 of every 8 audio frames (`subsampling_factor` 8 in the model file), 12.5 positions a second against whisper's 50. Attention cost grows with the square of the number of positions.
- It is smaller: about 600 million parameters ([model card](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3)) against 809 million ([whisper turbo card](https://huggingface.co/openai/whisper-large-v3-turbo)).
- It encodes each detected speech segment at its own length. whisper.cpp encodes fixed 30 s windows.
- Its decoder is a small transducer (a 2-layer LSTM of width 640, from the model file) that also predicts how many frames each token covers, so it skips ahead ([TDT paper](https://arxiv.org/abs/2304.06795)). Whisper's decoder is a transformer that attends to the whole window for every token. This matters less here: whisper's decoder is only about 13% of its time.

The split between these reasons was not measured for Parakeet.

## Speaker labelling

Measured on the headset clip with the installed tool (voice model eres2net):

| Setting                 | Diarize | Voice prints | Speakers (true 4) | Wrong speaker | RAM peak |
| ----------------------- | ------- | ------------ | ----------------- | ------------- | -------- |
| 2 threads (today)       | 326 s   | 37 s         | 4                 | 3.1%          | 675 MB   |
| 4 threads               | 188 s   | 20 s         | 4                 | 3.1%          | 676 MB   |
| 8 threads               | 123 s   | 11 s         | 4                 | 3.1%          | 677 MB   |
| CAM++ model, 2 threads  | 151 s   | 14 s         | 4                 | 2.5%          | 353 MB   |
| WeSpeaker model, 2 thr. | 377 s   | 31 s         | 4                 | 3.7%          | 359 MB   |

"Wrong speaker" is the share of single-speaker reference time that got a label but the wrong one. About 7% got no label in every run. CPU stayed at 66 °C on average and at most 83 °C, so more threads cost little heat in this stage. On a 30-minute clip made of two meetings, eres2net took 445 s + 46 s and CAM++ 220 s + 18 s (2 threads); both reported 7 speakers for 8 people, and labelling error was not scored there. A 5-minute clip was labelled as 1 speaker after the app's merging, from 4 clusters.

Most of the time is in `diarize`, which computes a voice print for every short window before grouping them (from the design; not profiled here). That is why a smaller voice model helps. Time did not scale evenly with length between these runs, so no 8-hour figure is estimated; the 8-hour run took 3 h 21 min.

**On the graphics card (measured):** sherpa-onnx 2.0.4's own speaker tool, CUDA 12 build, same two models, 2 threads. The 17.5-minute clip took 244 s on the processor and 308 s on the RTX 3080. The card sat near half use at 44 W average. A 30-minute run on the card was stopped part way; the processor took 455 s. The reason was not investigated. This tool runs the models differently from the app's `scrb-sherpa`, so compare only these two numbers with each other. Offering this in Scribe is not worth it as it stands.

## Vulkan

whisper.cpp `284029c` built with `GGML_VULKAN`, same model and flags, 2 threads. No Vulkan SDK was installed: the loader library was made from the system's `vulkan-1.dll`, and the shader compiler was built from shaderc `v2026.2`.

| Device        | Clip    | Time       | Word errors | CPU °C avg/peak | CPU package W avg/peak | RAM peak |
| ------------- | ------- | ---------- | ----------- | --------------- | ---------------------- | -------- |
| Intel UHD 770 | headset | 6 min 27 s | 28.0%       | 43 / 52         | 44 / 92                | 1.3 GB   |
| Intel UHD 770 | room    | 5 min 13 s | 40.8%       | 44 / 54         | 48 / 106               | 1.2 GB   |
| RTX 3080      | headset | 43 s       | 27.9%       | 47 / 53         | 52 / 84                | 0.6 GB   |
| RTX 3080      | room    | 20 s       | 41.4%       | 47 / 55         | 58 / 111               | 0.6 GB   |

The built-in graphics shares the CPU package, so its power is inside the package figure. Against 2 processor threads (124 to 131 W, 81 to 97 °C, fan about 98%), it used about a third of the power and ran the fan at about 35%. Estimated from average power and time, the headset clip took about 4.8 Wh on built-in graphics, 20 Wh on 2 threads and 1.6 Wh with Parakeet. The encoder took 9.6 s a window on built-in graphics against 19.5 s on 2 threads; its decoder was slower than the processor's. The first RTX 3080 run through Vulkan (headset) took twice as long as the second; one-time shader setup is the likely cause, not verified.

**Estimate** for the 8-hour meeting track on the built-in graphics: a little over 4 hours.

## What did not work

- Using the `ggml-vulkan.dll` from the official llama.cpp release with whisper.cpp: it loaded and listed both graphics processors, then crashed on every run.
- The newest shaderc source could not compile one whisper.cpp shader; release `v2026.2` could.
- The first graphics-card speaker runs silently fell back to the processor. The provider needs NVIDIA runtime libraries (CUDA 12.9 runtime, cuBLAS, cuFFT, cuDNN 9) newer than those on the PC; with older ones it prints a warning and carries on.

## Product work each option needs

Sizes are estimates in changed lines, tests included. None is started.

| Option                 | Slices                                                                                                                                                               | Lines       | Main risks                                                                                                                                                                                                                     |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1. Speaker threads     | Set the speaker tool's threads separately from the final-pass threads by setting (`sherpaThreads` already exists); measure Balanced at 4                             | 30 to 80    | Fan noise; fewer free cores on small PCs                                                                                                                                                                                       |
| 2. NVIDIA card         | (a) build and ship `ggml-cuda` and the runtime libraries, or download them on demand; (b) detect a usable card and fall back; (c) packaging, licences, provenance    | 400 to 900  | Installer grows by hundreds of MB to over 1 GB; driver differences; contends with games and local AI models; NVIDIA redistribution terms need reading                                                                          |
| 3. Parakeet            | (a) run it in the speaker sidecar (sherpa already ships) with word timings; (b) pieces and saved progress; (c) model download and setup; (d) a choice beside whisper | 700 to 1500 | 25 European languages only, against whisper's 99; custom vocabulary prompt not available the same way; tested on one English meeting; an outside Mac benchmark reported dropped stretches (not checked here); CC-BY-4.0 credit |
| 4. Smaller voice model | Add CAM++, re-tune merge thresholds on the evaluation set, migrate saved voice profiles                                                                              | 200 to 500  | Thresholds are tuned for eres2net; stored voice profiles become invalid                                                                                                                                                        |
| 5. Vulkan (whisper)    | As option 2 with a Vulkan build; built-in graphics support and a speed check to choose the device                                                                    | 400 to 900  | Driver bugs across makers; a built-in chip may be slower than the processor                                                                                                                                                    |

Suggested order: 1 (small, safe), then 3 (helps every PC, including ones without a graphics card), then 5 rather than 2: Vulkan covers NVIDIA cards and built-in graphics with one build and a far smaller download.

Needed before shipping any of them: more meetings and accents, the room-microphone case in particular, a long run for temperature, and a Mac and a fanless laptop measurement. None of these results says how a fanless PC behaves.
