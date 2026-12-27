# Graphics-card transcription on Windows (Vulkan), 2026-12-26

Why: V1 Requirements say the graphics card is used when available. The Windows installer shipped processor-only speech tools.

Measured on BCH-W10 (i7-14700K, RTX 3080, Intel UHD 770) with public AMI audio. Nothing was installed or published.

## How it works

- The installer keeps the processor builds of `whisper-cli` and `whisper-server` and adds Vulkan builds beside them (`-gpu` in the name).
- The app uses the graphics build unless the setting or the computer check says no. It covers the final pass, imports and live text.
- If the graphics build fails to start or a run fails, the same work is repeated on the processor, and the processor is used until Scribe restarts. A PC with no usable card runs the graphics build on the processor, which also completes.
- Live text does the same when the graphics server answers a request with an error but keeps running, as when graphics memory runs out: that server is closed, the processor server starts, and the same audio is sent again. The audio is skipped only if the processor fails on it too. If the graphics server crashes instead, live text restarts on the processor and skips the audio it was working on. The final transcript does not depend on either.
- Speaker labelling stays on the processor: on the card it took 308 s against 244 s.

## Why Vulkan and not CUDA

| Measure                               | Vulkan                      | CUDA          |
| ------------------------------------- | --------------------------- | ------------- |
| 17.5-minute clip, RTX 3080 (room mic) | 20 s                        | 18 s          |
| Built-in Intel graphics               | works, 5 to 6 minutes       | no            |
| Added installed size                  | 80 MB (two files of 42 MB)  | about 1.25 GB |
| Added download size                   | about 9 MB (estimate, LZMA) | not measured  |

AMD graphics are expected to work through Vulkan and were not tested. Temperatures, power and fan speed for the same code and model are in [the speed research](final-pass-speed-20261226.md): through Vulkan the CPU averaged 47 °C on the RTX 3080 and 44 °C on built-in graphics against 81 °C on the processor, and the fan ran at about 35 to 37% against 98%.

## The computer check

It timed the processor first and stopped, reporting a slow PC, when that run passed 15 s. On this PC it did: the installed app's saved result said slow with live text off, so the card was never tried. The check now times the card first, after one untimed run (the first run of a new program compiles for the card: 25 s here, then 2 s), and a processor that is too slow no longer hides a working card. On this PC it now chooses the card for the final pass, and the processor for live text, which is not clearly slower there. A first check takes about 80 s.

Live text warms the card up with one silent second before it takes audio, so the compile does not run into a segment's time limit.

## Tested with the real tools

| Case                                        | Result                                                                       |
| ------------------------------------------- | ---------------------------------------------------------------------------- |
| Final pass, 5-minute clip                   | ran on the card                                                              |
| Live server                                 | ran on the card                                                              |
| Live server killed                          | restarted on the processor                                                   |
| Card program killed during a run            | run repeated on the processor                                                |
| Card program that cannot start              | processor used                                                               |
| No usable Vulkan device                     | graphics build completed on the processor                                    |
| 30-minute meeting, saved in pieces (PR 803) | three pieces on the card; after deleting the last, only it was redone (28 s) |
| Computer check, programs never run before   | card chosen for the final pass                                               |

Not tested: a PC with no Vulkan driver at all (the unit tests cover a program that fails to start), AMD graphics, a laptop with two graphics processors, running out of graphics memory on real hardware (an automated test covers live text with an invented server that answers with errors), a hang inside the driver (nothing times out a stuck run, on the card or the processor), and the installed app.

## Build

`scripts/build-win-vulkan-whisper.ps1` builds from pinned commits of Vulkan-Headers, Vulkan-Loader (import library only), SPIRV-Headers, shaderc and the already pinned whisper.cpp. No Vulkan SDK is needed. It ran from an empty folder on this PC. The hosted installer build and the local one both call it; the hosted one has not run yet (it is a manual dispatch). Build machines without a graphics driver audit the graphics programs' libraries but cannot start them.
