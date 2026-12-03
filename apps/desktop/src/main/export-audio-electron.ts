import { readFile } from 'node:fs/promises';
import { dialog, shell, type BrowserWindow } from 'electron';
import { ContractError, type BackendEvents } from '@scrb/contracts';
import type { Library } from '@scrb/storage';
import { toolsIn } from '@scrb/transcription';
import type { CallHandlers } from './dispatch.ts';
import { requireMeeting } from './meetings.ts';
import {
  bundledDecoder,
  createAudioExportHandlers,
  type AudioExportRequest,
} from './export-audio.ts';

/** The ffmpeg path comes from the same config the final pass reads, so export uses the bundled build. */
async function ffmpegFrom(configPath: string | undefined): Promise<string> {
  if (!configPath) throw new Error('Audio tools are not set up');
  const config = JSON.parse(await readFile(configPath, 'utf8')) as { tools?: { ffmpeg?: string } };
  const ffmpeg = config.tools?.ffmpeg;
  if (!ffmpeg) throw new Error('Audio tools are not set up');
  return ffmpeg;
}

export function makeAudioExportHandlers(options: {
  library: Library;
  configPath: () => string | undefined;
  parentWindow: () => BrowserWindow | null;
  emitProgress: (event: BackendEvents['audioExportProgress']) => void;
}): CallHandlers {
  const { library } = options;
  const handlers = createAudioExportHandlers({
    decode: async (path, preSkip, signal) =>
      bundledDecoder(toolsIn('', { ffmpeg: await ffmpegFrom(options.configPath()) }))(
        path,
        preSkip,
        signal,
      ),
    getMeeting: async (meetingId) => {
      const meeting = await requireMeeting(library, meetingId);
      return {
        folder: library.meetingPaths(meetingId).folder,
        status: meeting.status,
        durationMs: meeting.durationMs,
      };
    },
    emitProgress: options.emitProgress,
    showItemInFolder: (path) => shell.showItemInFolder(path),
    pickFolder: async () => {
      const parent = options.parentWindow();
      const dialogOptions = {
        title: 'Choose where to save audio',
        properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[],
      };
      const result = parent
        ? await dialog.showOpenDialog(parent, dialogOptions)
        : await dialog.showOpenDialog(dialogOptions);
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },
  });
  return {
    exportAudio: async (request) => {
      try {
        return await handlers.exportAudio(request as AudioExportRequest);
      } catch (error) {
        if (error instanceof ContractError && error.code === 'notFound') {
          return { status: 'failed', message: error.message };
        }
        throw error;
      }
    },
    cancelAudioExport: async (request) =>
      handlers.cancelAudioExport(request as { exportId: string }),
    revealAudioExport: async (request) => {
      try {
        await handlers.revealAudioExport(request as { exportId: string });
      } catch {
        throw new ContractError({
          code: 'notFound',
          message: 'The saved audio could not be found.',
        });
      }
    },
  };
}
