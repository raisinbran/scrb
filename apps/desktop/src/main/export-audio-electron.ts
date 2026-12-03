import { dialog, shell } from 'electron';
import {
  bundledDecoder,
  createAudioExportHandlers,
  type AudioExportMeeting,
} from './export-audio.ts';
import type { ToolPaths } from '@scrb/transcription';

export function makeAudioExport(
  tools: ToolPaths,
  getMeeting: (id: string) => Promise<AudioExportMeeting>,
  emitProgress: (event: { exportId: string; fraction: number }) => void,
) {
  return createAudioExportHandlers({
    decode: bundledDecoder(tools),
    getMeeting,
    emitProgress,
    showItemInFolder: (path) => shell.showItemInFolder(path),
    pickFolder: async () => {
      const result = await dialog.showOpenDialog({
        title: 'Choose where to save audio',
        properties: ['openDirectory', 'createDirectory'],
      });
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },
  });
}
