export interface AudioExportRequest {
  exportId: string;
  meetingId: string;
  format: 'wav';
  microphone: boolean;
  meeting: boolean;
  mixed: boolean;
}

export type AudioExportResult =
  | { status: 'saved'; fileNames: string[] }
  | { status: 'cancelled' }
  | { status: 'failed'; message: string };

export interface DraftAudioExport {
  exportAudio(request: AudioExportRequest): Promise<AudioExportResult>;
  cancelAudioExport(request: { exportId: string }): Promise<void>;
  revealAudioExport(request: { exportId: string }): Promise<void>;
  onAudioExportProgress(
    listener: (event: { exportId: string; fraction: number }) => void,
  ): () => void;
}

export function draftAudioExport(backend: object): DraftAudioExport | undefined {
  if ('audioExportDraft' in backend) return backend.audioExportDraft as DraftAudioExport;
  return undefined;
}
