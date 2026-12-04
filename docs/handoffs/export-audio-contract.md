# Audio export contract proposal

This draft implements a WAV export handler and its Electron folder-picker adapter, plus a Recordings preview backed by the mock. Production Electron wiring is blocked on contract approval.

## Call and event names for approval

```ts
type ExportAudioRequest = {
  exportId: string; // Fresh renderer-generated opaque ID, used before the call returns.
  meetingId: MeetingId;
  format: 'wav';
  microphone: boolean;
  meeting: boolean;
  mixed: boolean;
};

type ExportAudioResult =
  | { status: 'saved'; fileNames: string[] }
  | { status: 'cancelled' }
  | { status: 'failed'; message: string };

exportAudio(request: ExportAudioRequest): Promise<ExportAudioResult>;
cancelAudioExport(request: { exportId: string }): Promise<void>;
revealAudioExport(request: { exportId: string }): Promise<void>;
// Event
audioExportProgress: { exportId: string; fraction: number };
```

The existing call and event channels can carry these names. May the request validators and preload/main allowlists add the three calls and one event? Main resolves the meeting ID and status, supplies the configured bundled tools, owns the folder picker, and stores the result path behind the export ID. Renderer requests never carry paths. Cancellation during the native folder picker takes effect after that picker closes.

## Format and recovery

The pinned FFmpeg build decodes Opus and writes PCM WAV. Its enabled AAC and FLAC components decode only. May the bundled build enable AAC/FLAC encoders and their output containers in a follow-up, or should WAV remain the only format?

Track manifests provide the shared timeline. Pauses are also read from the session log. With a missing manifest, finished native chunks with START_NS tags can be rebuilt read-only. Imported chunks use their sealed manifest. If both the imported manifest and the timing tags are missing, the recorded offsets cannot be recovered from filenames alone and export reports an error.
