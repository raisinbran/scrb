import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pcmToWav } from './audio.js';
import { MeetingDiarizer } from './meetingDiarizer.js';
import { SherpaWorker } from './sherpa.js';
import type { ToolPaths, ModelPaths } from './config.js';
import { LivePcmEngine } from './livePcmEngine.js';
import { PcmFrameDecoder } from './livePcmProtocol.js';
import { LiveInferenceError, requestLiveWords, type VadSpan, type WhisperWord } from './whisper.js';
import { openLiveTrace, type TraceFields } from './liveTrace.js';

const trace = openLiveTrace(
  process.env['SCRB_LIVE_TRACE_DIR'],
  process.env['SCRB_LIVE_TRACE_SESSION'] ?? '',
  'worker',
  Number(process.env['SCRB_LIVE_TRACE_RUN'] ?? 0),
);

/** PCM travels on stdin; only bounded transcript/control metadata travels on Node IPC. */
const send = (message: object): void => {
  if (process.connected) process.send!(message, () => undefined);
};
let engine: LivePcmEngine | undefined;
let decoder: PcmFrameDecoder | undefined;
let busy = false;
let stopped = false;
let vad: ((spans: VadSpan[]) => void) | undefined;
let modelPort = 0;
let modelReplaced: (() => void) | undefined;
const abort = new AbortController();
const STATS_EVERY_MS = 60_000;
let statsAtMs = Date.now();

function stop(): void {
  if (stopped) return;
  stopped = true;
  abort.abort();
  engine?.close();
  trace?.record('run_stop', { reason: 'stopped' });
  void trace?.close();
  process.stdin.destroy();
  process.disconnect?.();
}

const isPort = (value: unknown): value is number =>
  Number.isInteger(value) && Number(value) > 0 && Number(value) < 65536;

/**
 * The supervisor owns the model server, so an error is reported there and the same audio is sent
 * again once it names another server. With none left, it ends this process instead of replying.
 */
async function transcribe(samples: Int16Array): Promise<WhisperWord[]> {
  for (;;) {
    try {
      return await requestLiveWords(modelPort, samples, abort.signal);
    } catch (error) {
      if (stopped || !(error instanceof LiveInferenceError)) throw error;
      await new Promise<void>((resolve) => {
        modelReplaced = resolve;
        send({ type: 'inferenceFailed' });
      });
    }
  }
}

process.on('message', (raw: unknown) => {
  if (stopped || !raw || typeof raw !== 'object') return;
  const message = raw as Record<string, unknown>;
  if (message.type === 'vad' && vad) {
    const resolve = vad;
    vad = undefined;
    resolve(message.spans as VadSpan[]);
  } else if (message.type === 'model' && modelReplaced && isPort(message.port)) {
    const resolve = modelReplaced;
    modelReplaced = undefined;
    modelPort = message.port;
    resolve();
  } else if (
    message.type === 'init' &&
    !engine &&
    typeof message.workDir === 'string' &&
    isPort(message.port)
  ) {
    modelPort = message.port;
    const dir = message.workDir;
    const diarizer = new MeetingDiarizer(
      (signal) =>
        SherpaWorker.start(message.tools as ToolPaths, message.models as ModelPaths, 4, signal),
      (segment) => send({ type: 'attribution', segment }),
      trace,
      (merge) => send({ type: 'speakerMerge', merge }),
    );
    engine = new LivePcmEngine(
      {
        detect: async (track, samples) => {
          await writeFile(join(dir, `vad-${track}.wav`), pcmToWav(samples));
          if (stopped) throw new Error('Live worker stopped');
          return new Promise<VadSpan[]>((resolve) => {
            vad = resolve;
            send({ type: 'vad', track });
          });
        },
        transcribe,
      },
      (segment) => send({ type: 'segment', segment }),
      (gap) => send({ type: 'skipped', gap }),
      trace,
      diarizer,
    );
    decoder = new PcmFrameDecoder((frame) => {
      if (busy) throw new Error('Live input credit exceeded');
      busy = true;
      const context: TraceFields = {
        track: frame.track,
        sequence: frame.sequence,
        generation: frame.generation,
        startNs: frame.startNs,
        endNs: frame.startNs + frame.samples.length * 62_500,
        more: frame.more === true,
      };
      trace?.record('frame_start', context);
      process.stdin.pause();
      void engine!
        .push(frame)
        .then(() => {
          trace?.record('frame_end', context);
          if (!stopped) {
            busy = false;
            if (Date.now() - statsAtMs >= STATS_EVERY_MS) {
              statsAtMs = Date.now();
              send({ type: 'stats', stats: engine!.takeStats() });
            }
            send({
              type: 'ack',
              track: frame.track,
              sequence: frame.sequence,
              bufferedStartNs: engine!.pendingStartNs(frame.track),
            });
            process.stdin.resume();
          }
        })
        .catch(() => {
          trace?.record('run_failed', { ...context, reason: 'failed' });
          send({ type: 'failed' });
          stop();
        });
    });
    send({ type: 'ready' });
  }
});
process.stdin.on('data', (bytes: Buffer) => {
  try {
    if (!decoder) throw new Error('Live input before init');
    decoder.write(bytes);
  } catch {
    send({ type: 'failed' });
    stop();
  }
});
process.stdin.on('end', () => {
  try {
    decoder?.end();
  } catch {
    /* No live tail is saved. */
  }
  stop();
});
process.on('disconnect', stop);
