# Local model memory: VRAM or RAM? (2026-12-06)

Question (owner): is running the local summary model entirely dependent on available VRAM, or does system RAM matter too?

Short answer: both matter, in different ways. VRAM decides how fast it runs. Total memory (VRAM plus RAM) decides whether it runs at all. On Apple Silicon there is only one pool.

This note states general behaviour of the llama.cpp runtime that the agenda runs used (`llama.cpp b13007`, `-c 8192 -ngl 99`, see `agenda-notes-ami-4b-run-20261205.md`). It is not a new measurement, and the sizes below are rules of thumb to be checked against the actual model files before any user-facing claim.

## What takes memory

1. **Model weights.** Roughly the size of the quantized file (a 4-bit file of a 4-billion-parameter model is a few GB; a 9B is about twice that).
2. **Context cache (KV cache).** Grows with the context window (`-c`) and with model size. Long meeting transcripts need a large window, so this can be the part that tips a machine over the limit. Reducing `-c` or using windowed prompts reduces it.
3. **Runtime overhead and compute buffers**, a few hundred MB.
4. **The rest of Scribe at the same time.** The speech and speaker models and the app itself share the same machine, and a live recording may be running.

## Windows or Linux with a discrete GPU

- `-ngl` sets how many model layers go to the GPU. Layers on the GPU live in VRAM. Layers left over run on the CPU out of system RAM.
- If weights plus cache fit in VRAM, it is fully on the GPU and fast. The W10 run (6 GB RTX A3000) used `-ngl 99` with the 4B Q4_K_M model, i.e. everything offloaded, which is why it fit.
- If they do not fit, a partial offload still works: the GPU takes what fits and the CPU runs the rest from RAM. It is slower, often several times slower, because the CPU layers and the transfer between them cost time. The speed falls roughly with the share of layers left on the CPU.
- With no usable GPU, the whole model runs from RAM on the CPU. It works if RAM is enough, at the slowest speed.
- So VRAM is not a hard requirement, but it is the speed lever. RAM is the fallback capacity, and the hard limit is VRAM plus free RAM (with the operating system and Scribe also using RAM).
- Memory can also be exhausted on the GPU side during a long prompt (the cache grows as the transcript is read), so a model that loads can still fail on a long meeting.

## Apple Silicon (the Mac, M5 Air)

CPU and GPU share one unified memory pool, so there is no separate VRAM and RAM. The limit is total memory minus what the system and Scribe use, and the GPU can use a large but not unlimited share of it by default. A fanless Air also throttles when hot, which slows long runs independent of memory.

## Consequences for the plan

- Do not describe the local model as "needs N GB of VRAM". Describe it as a size and a speed: "fits entirely on the GPU with about X GB free VRAM; runs slower with less; needs about Y GB free RAM without a GPU".
- X and Y must be measured on the real model files and the real context sizes (peak memory during a full-length meeting) before they are shown to users. Not measured yet.
- Scribe should check available memory before starting a run and say plainly when it will be slow or cannot fit, rather than failing partway through a long meeting.
- If the local model stays too weak for decisions regardless of memory (see the AMI results), memory headroom is a secondary question.
