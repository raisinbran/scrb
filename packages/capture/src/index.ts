/**
 * What the app core and a platform capture adapter say to each other. Backend only: nanosecond
 * times and adapter events never reach the UI. See `docs/plans/capture-contract-and-clock.md`.
 */

export type Track = 'microphone' | 'meeting';

export const TRACKS: readonly Track[] = ['microphone', 'meeting'];

export interface OpenCommand {
  name: 'open';
  sessionId: string;
  outputDir: string;
  /** Process IDs of the meeting app, or `wholeComputer`. */
  source: number[] | 'wholeComputer';
  /**
   * The app's exe file name, when per-app capture cannot hear it. The meeting track then records
   * the output device this app plays through, and `source` only tells when the app exits.
   */
  followApp?: string;
  /** A device ID, or `default`. */
  mic: string;
  /** Spike: record the mic through macOS voice processing. The helper falls back to the raw mic if it cannot start. */
  echoCancellation?: boolean;
  /**
   * Set when a restarted worker joins a running meeting: the `clockOriginNs` the first worker
   * reported. Times then continue on that meeting's timeline.
   */
  clockOriginNs?: number;
}

export type CaptureCommand =
  | OpenCommand
  | { name: 'start' | 'resume' | 'stop' | 'checkPermission' }
  /** `cause` goes into `session.log`. Without it the helper writes `user`. */
  | { name: 'pause'; cause?: 'user' | 'meetingAppExited' }
  | { name: 'selectMic'; mic: string }
  | { name: 'selectSource'; source: number[] | 'wholeComputer'; followApp?: string }
  /** Starts/stops a separate mic-only process; this helper mode cannot create recording files. */
  | { name: 'beginMicCheck'; mic: string }
  | { name: 'endMicCheck' }
  | { name: 'listMics' }
  /** `include` names saved apps that need a row even when they are not running. */
  | { name: 'listApps'; include: string[] };

export interface HelperMic {
  id: string;
  name: string;
  isSystemDefault: boolean;
  transport: 'builtIn' | 'usb' | 'bluetooth' | 'bluetoothHandsFree' | 'other';
}

export interface HelperApp {
  bundleId: string;
  name: string;
  running: boolean;
  /** Every process of the app that has an audio object, helpers included. */
  pids: number[];
}

/**
 * The reply to a command. A retry with the same ID returns the first reply and repeats nothing,
 * so a lost reply can be told from a failed command.
 */
export interface CaptureAck {
  id: string;
  ok: boolean;
  /** The shared gate after this command. Audio passes it only when `open`. */
  gate: 'open' | 'closed';
  /** Session-clock time the command took effect. */
  atNs: number | null;
  /**
   * The reply to `start`: session time zero on the platform's system-wide clock, which keeps
   * running across worker processes and sleep.
   */
  clockOriginNs?: number;
  /** Tracks audio is passing on. Shorter than both after a partial start or resume. */
  activeTracks: Track[];
  error?: string;
  /** The result of `checkPermission`. */
  systemAudio?: 'granted' | 'denied' | 'unknown';
  /** The reply to `listMics`. */
  mics?: HelperMic[];
  /** The reply to `listApps`. */
  apps?: HelperApp[];
}

export type CaptureEvent =
  | {
      type:
        | 'streamDead'
        | 'serviceRestarted'
        | 'streamReopened'
        | 'permissionLost'
        | 'permissionRestored';
      track: Track;
    }
  | { type: 'sourceChanged'; alive: boolean }
  /** The target app is making sound but the meeting track hears none. */
  | { type: 'meetingSilent' }
  | { type: 'health'; micDb: number; meetingDb: number }
  | { type: 'meter'; micDb: number; meetingDb: number }
  | { type: 'micLevel'; micDb: number }
  | { type: 'micCheckEnded'; reason: 'timedOut' | 'deviceLost' }
  /** No `track` means the whole session, such as a session log write. */
  | { type: 'writeError'; message: string; track?: Track };

/** One running audio worker. */
export interface CaptureAdapter {
  /** Resolves with the reply, however late. Never rejects for a refused command. */
  send(id: string, command: CaptureCommand): Promise<CaptureAck>;
  onEvent(listener: (event: CaptureEvent) => void): void;
  /** Runs once when the worker stops, whatever the cause. */
  onExit(listener: () => void): void;
  /** Ends the worker at once, stopping all capture. */
  kill(): void;
}
export { ProcessAdapter, type LivePipe } from './process-adapter.ts';
export { readApps, readMics } from './source-lists.ts';
