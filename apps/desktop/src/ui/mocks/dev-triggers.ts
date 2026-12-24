import type { RecordingWarningKind, TrackKind } from '@scrb/contracts';
import type { MockBackend } from './mock-backend.ts';

export interface DevTrigger {
  id: string;
  group: string;
  label: string;
  run(backend: MockBackend): void;
}

function warn(
  backend: MockBackend,
  kind: RecordingWarningKind,
  message: string,
  track?: TrackKind,
): void {
  backend.emit('recordingHealth', {
    level: 'warning',
    warnings: [{ kind, message, atMs: 0, ...(track ? { track } : {}) }],
    diskFreeBytes: kind === 'lowDisk' ? 900_000_000 : 180_000_000_000,
  });
}

let switchTrigger = 0;

function switchedWarning(backend: MockBackend): void {
  switchTrigger += 1;
  backend.emit('recordingHealth', {
    level: 'warning',
    diskFreeBytes: 180_000_000_000,
    warnings: [
      {
        kind: 'deviceChanged',
        track: 'microphone',
        message: 'Switched the microphone. About a second of audio may be missing.',
        atMs: 1000 + switchTrigger * 10_000,
      },
    ],
  });
}

/** One entry for every error or special state in the UI Specification's Screens table. */
export const DEV_TRIGGERS: DevTrigger[] = [
  {
    id: 'start',
    group: 'Live',
    label: 'Start scripted meeting',
    run: (b) => void b.call('startRecording', {}),
  },
  { id: 'stop', group: 'Live', label: 'Stop meeting', run: (b) => void b.call('stopRecording') },
  {
    id: 'start-8-hours',
    group: 'Live',
    label: 'Start 8-hour live meeting',
    run: (b) => b.startLongLiveMeeting(),
  },
  {
    id: 'start-denied',
    group: 'Live',
    label: 'Next start is denied',
    run: (b) => b.arm('startDenied'),
  },
  {
    id: 'lagging',
    group: 'Live',
    label: 'Transcription lagging',
    run: (b) => b.emit('transcriptionLag', { status: 'lagging', lagMs: 14_000 }),
  },
  {
    id: 'transcription-failed',
    group: 'Live',
    label: 'Transcription failed',
    run: (b) => b.emit('transcriptionLag', { status: 'failed', lagMs: 0 }),
  },
  {
    id: 'transcription-restarting',
    group: 'Live',
    label: 'Transcription restarting',
    run: (b) => b.emit('transcriptionLag', { status: 'restarting', lagMs: 0 }),
  },
  {
    id: 'transcription-ok',
    group: 'Live',
    label: 'Transcription back to normal',
    run: (b) => b.emit('transcriptionLag', { status: 'ok', lagMs: 1200 }),
  },
  {
    id: 'mic-silent',
    group: 'Live',
    label: 'Mic silent',
    run: (b) => warn(b, 'micSilent', 'No sound from your microphone.', 'microphone'),
  },
  {
    id: 'low-disk',
    group: 'Live',
    label: 'Low disk',
    run: (b) => warn(b, 'lowDisk', 'Less than 1 GB of disk space left.'),
  },
  {
    id: 'permission-lost',
    group: 'Live',
    label: 'Permission lost',
    run: (b) => warn(b, 'permissionLost', 'Microphone permission was turned off.'),
  },
  {
    id: 'audio-missing',
    group: 'Live',
    label: 'Audio missing',
    run: (b) => warn(b, 'audioMissing', 'The meeting track stopped. Reconnecting.', 'meeting'),
  },
  {
    id: 'bluetooth-mic',
    group: 'Live',
    label: 'Bluetooth hands-free mic',
    run: (b) =>
      warn(b, 'bluetoothHandsFreeMic', 'This Bluetooth mic is in low-quality hands-free mode.'),
  },
  {
    id: 'recording-failed',
    group: 'Live',
    label: 'Recording failed',
    run: (b) =>
      b.emit('recordingHealth', {
        level: 'failed',
        warnings: [{ kind: 'lowDisk', message: 'The disk is full. Recording stopped.', atMs: 0 }],
        diskFreeBytes: 0,
      }),
  },
  {
    id: 'health-ok',
    group: 'Live',
    label: 'Clear recording warnings',
    run: (b) =>
      b.emit('recordingHealth', { level: 'ok', warnings: [], diskFreeBytes: 180_000_000_000 }),
  },
  {
    id: 'source-switched',
    group: 'Live',
    label: 'Source switched warning',
    run: switchedWarning,
  },
  {
    id: 'five-source-switches',
    group: 'Live',
    label: 'Five quick source switches',
    run: (b) => {
      switchTrigger += 1;
      const atMs = 1000 + switchTrigger * 10_000;
      b.emit('recordingHealth', {
        level: 'warning',
        diskFreeBytes: 180_000_000_000,
        warnings: [
          {
            kind: 'deviceChanged',
            track: 'microphone',
            message: 'Switched the microphone. About a second of audio may be missing.',
            atMs,
          },
          {
            kind: 'deviceChanged',
            track: 'meeting',
            message: 'Switched the meeting app. About a second of audio may be missing.',
            atMs: atMs + 100,
          },
          {
            kind: 'deviceChanged',
            track: 'microphone',
            message: 'Switched the microphone. About a second of audio may be missing.',
            atMs: atMs + 200,
          },
          {
            kind: 'deviceChanged',
            track: 'meeting',
            message: 'Switched the meeting app. About a second of audio may be missing.',
            atMs: atMs + 300,
          },
          {
            kind: 'deviceChanged',
            track: 'microphone',
            message: 'Switched the microphone. About a second of audio may be missing.',
            atMs: atMs + 400,
          },
        ],
      });
    },
  },
  {
    id: 'mic-removed',
    group: 'Live',
    label: 'Selected mic removed',
    run: (b) =>
      b.emit('deviceChanged', {
        kind: 'removed',
        device: {
          id: 'mic-usb',
          name: 'USB Conference Headset',
          isSystemDefault: false,
          transport: 'usb',
        },
        fallbackDevice: {
          id: 'mic-builtin',
          name: 'Built-in Microphone',
          isSystemDefault: true,
          transport: 'builtIn',
        },
        suggestSwitch: false,
      }),
  },
  {
    id: 'device-changed',
    group: 'Live',
    label: 'Device changed',
    run: (b) =>
      b.emit('deviceChanged', {
        kind: 'added',
        device: {
          id: 'mic-usb',
          name: 'USB Conference Headset',
          isSystemDefault: false,
          transport: 'usb',
        },
        suggestSwitch: true,
      }),
  },
  {
    id: 'empty-library',
    group: 'Recordings',
    label: 'Empty library',
    run: (b) => b.setLibrary([]),
  },
  {
    id: 'reset-library',
    group: 'Recordings',
    label: 'Restore sample library',
    run: (b) => b.reset(),
  },
  {
    id: 'import-fails',
    group: 'Recordings',
    label: 'Next import fails',
    run: (b) => b.arm('importFails'),
  },
  {
    id: 'import-unsupported',
    group: 'Recordings',
    label: 'Next import is an unsupported file',
    run: (b) => b.arm('importUnsupported'),
  },
  {
    id: 'import-disk-full',
    group: 'Recordings',
    label: 'Next import runs out of disk',
    run: (b) => b.arm('importDiskFull'),
  },
  {
    id: 'picker-cancelled',
    group: 'Recordings',
    label: 'Next file picker is cancelled',
    run: (b) => b.arm('pickerCancelled'),
  },
  {
    id: 'finish-final-pass',
    group: 'Recordings',
    label: 'Finish final pass',
    run: (b) => b.finishFinalPass(),
  },
  {
    id: 'delete-slow',
    group: 'Recordings',
    label: 'Next delete is slow',
    run: (b) => b.arm('deleteSlow'),
  },
  {
    id: 'delete-fails',
    group: 'Recordings',
    label: 'Next delete leaves files behind',
    run: (b) => b.arm('deleteFails'),
  },
  {
    id: 'export-fails',
    group: 'Recordings',
    label: 'Next export fails',
    run: (b) => b.arm('exportFails'),
  },
  {
    id: 'export-cancelled',
    group: 'Recordings',
    label: 'Next export is cancelled in the save dialog',
    run: (b) => b.arm('exportCancelled'),
  },
  {
    id: 'summary-fails',
    group: 'Summary',
    label: 'Next summary fails',
    run: (b) => b.arm('summaryFails'),
  },
  {
    id: 'summary-stalls',
    group: 'Summary',
    label: 'Next summary stays generating',
    run: (b) => b.arm('summaryStalls'),
  },
  {
    id: 'summary-outdated',
    group: 'Summary',
    label: 'Mark summary outdated',
    run: (b) => b.emit('summaryOutdated', { meetingId: 'meeting-8h' }),
  },
  {
    id: 'speaker-suggestion',
    group: 'Speakers',
    label: 'Suggested match',
    run: (b) =>
      b.emit('speakerSuggestion', {
        meetingId: 'meeting-8h',
        speakerId: 'sp-3',
        profileId: 'profile-2',
        profileName: 'Tomas Lindgren',
      }),
  },
  {
    id: 'empty-profiles',
    group: 'Speakers',
    label: 'No voice profiles',
    run: (b) => b.setProfiles([]),
  },
  {
    id: 'profile-delete-fails',
    group: 'Speakers',
    label: 'Next profile delete fails',
    run: (b) => b.arm('profileDeleteFails'),
  },
  {
    id: 'empty-vocabulary',
    group: 'Vocabulary',
    label: 'No terms',
    run: (b) => b.setTerms([]),
  },
  {
    id: 'location-unset',
    group: 'Setup',
    label: 'Clear location (then reload)',
    run: (b) => void b.call('updateSettings', { location: { country: null, usState: null } }),
  },
  ...(
    [
      ['recording', 'Quit while recording'],
      ['importing', 'Quit while importing'],
      ['finalPass', 'Quit while transcribing'],
      ['recovering', 'Quit while starting'],
    ] as const
  ).map(([work, label]) => ({
    id: `quit-${work}`,
    group: 'Quit',
    label,
    run: (b: MockBackend) =>
      b.emit('quitAsked', {
        id: 'dev',
        recording: false,
        importing: false,
        finalPass: false,
        recovering: false,
        [work]: true,
      }),
  })),
  {
    id: 'models-missing',
    group: 'Setup',
    label: 'Models not downloaded',
    run: (b) => b.arm('modelsMissing'),
  },
  {
    id: 'library-recovery',
    group: 'Setup',
    label: 'Moved library not found (then reload)',
    run: (b) => b.arm('libraryRecovery'),
  },
  {
    id: 'download-offline',
    group: 'Setup',
    label: 'Next model download: offline',
    run: (b) => b.arm('downloadOffline'),
  },
  {
    id: 'download-disk-space',
    group: 'Setup',
    label: 'Next model download: disk full',
    run: (b) => b.arm('downloadDiskSpace'),
  },
  {
    id: 'download-checksum',
    group: 'Setup',
    label: 'Next model download: bad checksum',
    run: (b) => b.arm('downloadChecksum'),
  },
  {
    id: 'download-fails',
    group: 'Setup',
    label: 'Next model download fails',
    run: (b) => b.arm('modelDownloadFails'),
  },
  {
    id: 'permission-denied',
    group: 'Setup',
    label: 'Permission denied',
    run: (b) => b.arm('permissionDenied'),
  },
  {
    id: 'slow-pc',
    group: 'Settings',
    label: 'Computer benchmark finds a slow PC',
    run: (b) => b.arm('slowPc'),
  },
  {
    id: 'no-model-info',
    group: 'Help',
    label: 'Model info unavailable',
    run: (b) => b.arm('noModelInfo'),
  },
];
