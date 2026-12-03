import type { AudioExportRequest, AudioExportResult, Backend } from '@scrb/contracts';

export interface AudioExportCommands {
  exportAudio(request: AudioExportRequest): Promise<AudioExportResult>;
  cancelAudioExport(request: { exportId: string }): Promise<void>;
  revealAudioExport(request: { exportId: string }): Promise<void>;
  onAudioExportProgress(
    listener: (event: { exportId: string; fraction: number }) => void,
  ): () => void;
}

export function audioExportCommands(backend: Backend): AudioExportCommands {
  return {
    exportAudio: (request) => backend.call('exportAudio', request),
    cancelAudioExport: (request) => backend.call('cancelAudioExport', request),
    revealAudioExport: (request) => backend.call('revealAudioExport', request),
    onAudioExportProgress: (listener) => backend.on('audioExportProgress', listener),
  };
}
