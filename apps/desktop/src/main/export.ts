import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { toExportMeeting } from '@scrb/app-core';
import {
  ContractError,
  type BackendEvents,
  type EventName,
  type ExportFormat,
  type ExportRequest as ContractExportRequest,
} from '@scrb/contracts';
import { buildExportDocument, renderPdf, renderVtt, type ExportMeeting } from '@scrb/export';
import {
  errorFields,
  resolveFilteredDisplay,
  type DisfluencyOptions,
  type Library,
  type MeetingMeta,
} from '@scrb/storage';
import type { CallHandlers } from './dispatch.ts';
import type { DocxRenderer } from './export-worker.ts';
import type { PrintJobRunner } from './export-print.ts';
import { isOurTempName, tempPartName } from './print-guard.ts';
import { requireMeeting, timelineGaps } from './meetings.ts';
import { readExportFolder, saveExportFolder } from './export-location.ts';

type Emit = <K extends EventName>(name: K, payload: BackendEvents[K]) => void;

const EXPORTABLE = new Set<MeetingMeta['status']>(['ready', 'recovered', 'finalPassRunning']);
const STALE_MS = 24 * 60 * 60 * 1000;
const MAX_TITLE = 60;
const MAX_REMEMBERED_EXPORTS = 20;
const EXPORT_EXTENSIONS = ['docx', 'pdf', 'vtt'];

/** A title is only a label: strip anything a file system treats as a separator or control. */
export function exportFileStem(title: string, date: string): string {
  const cleaned = title
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TITLE)
    .replace(/^[.\s]+|[.\s]+$/g, '');
  const day = /^\d{4}-\d{2}-\d{2}/.exec(date)?.[0] ?? new Date().toISOString().slice(0, 10);
  return `${cleaned || 'transcript'}-${day}`;
}

function failureMessage(error: unknown): string {
  const code = (error as { code?: unknown })?.code;
  if (code === 'ENOSPC') return 'Not enough disk space.';
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS' || code === 'ENOENT') {
    return "Couldn't save there.";
  }
  if (error instanceof PdfFailure) return 'The PDF could not be created. Try DOCX.';
  if (error instanceof ExportRefused) return error.message;
  return 'The export failed.';
}

class PdfFailure extends Error {}
/** A message that is safe to show as it is. */
export class ExportRefused extends Error {}
/** The user closed the save dialog. */
class SaveCancelled extends Error {}

/** The path the user confirmed, with the format's extension, or a refusal. */
export function chosenTarget(chosen: string, format: ExportFormat): string {
  if (!path.isAbsolute(chosen)) throw new ExportRefused("Couldn't save there.");
  const ext = path.extname(chosen).slice(1).toLowerCase();
  if (ext === format) return chosen;
  if (EXPORT_EXTENSIONS.includes(ext)) {
    throw new ExportRefused(`Choose a file name ending in .${format}.`);
  }
  return `${chosen}.${format}`;
}

/** Writes beside the target, then renames over it: a failed write leaves an older file untouched. */
async function writeReplacing(target: string, bytes: Uint8Array, exportId: string): Promise<void> {
  const part = path.join(path.dirname(target), tempPartName(exportId));
  try {
    await writeFile(part, bytes, { flag: 'wx' });
    await rename(part, target);
  } finally {
    await rm(part, { force: true }).catch(() => undefined);
  }
}

/** Best effort: leftovers from an app quit mid-export, older than a day. */
async function sweepStale(folder: string): Promise<void> {
  try {
    for (const name of await readdir(folder)) {
      if (!isOurTempName(name)) continue;
      const file = path.join(folder, name);
      // lstat: a symlink with our name is not ours to follow or delete.
      const info = await lstat(file);
      if (info.isFile() && Date.now() - info.mtimeMs > STALE_MS) await rm(file, { force: true });
    }
  } catch {
    // Nothing to sweep.
  }
}

export interface SaveDialogDeps {
  library: Library;
  /** Opens the system save dialog; null when the user cancels. Rejects when there is no window. */
  chooseSavePath(options: { defaultPath: string; format: ExportFormat }): Promise<string | null>;
  /** The file in the user data folder that remembers the last export folder. */
  locationFile: string;
}

export interface ExportDeps extends SaveDialogDeps {
  emit: Emit;
  print: PrintJobRunner;
  renderDocx: DocxRenderer;
  /** Shows a file in the system file manager. */
  revealPath(file: string): void;
  /** The Settings switches; an export request can override each one. */
  hideWords?: () => DisfluencyOptions;
}

/** Asks where to save, renders and writes the file, and remembers the folder. Null when the user cancels. */
export async function saveWithDialog(
  { library, chooseSavePath, locationFile }: SaveDialogDeps,
  meeting: Pick<MeetingMeta, 'id' | 'title' | 'date'>,
  format: ExportFormat,
  exportId: string,
  /** Gets the meeting's own exports folder, for files it needs on the way. */
  render: (folder: string) => Promise<Uint8Array>,
  suffix = '',
): Promise<string | null> {
  const folder = library.meetingPaths(meeting.id).exports;
  await mkdir(folder, { recursive: true });
  const [root, actual] = await Promise.all([realpath(library.paths.root), realpath(folder)]);
  if (!actual.startsWith(root + path.sep)) throw new Error('exports folder outside library');
  await sweepStale(actual);
  const startDir = (await readExportFolder(locationFile)) ?? actual;
  const stem = exportFileStem(meeting.title, meeting.date);
  // Dialog first, render second, so a cancel wastes no work.
  const chosen = await chooseSavePath({
    defaultPath: path.join(startDir, `${stem}${suffix}.${format}`),
    format,
  });
  if (chosen === null) return null;
  const target = chosenTarget(chosen, format);
  if ((await lstat(target).catch(() => null))?.isDirectory()) {
    throw new ExportRefused("Couldn't save there.");
  }
  await writeReplacing(target, await render(actual), exportId);
  await saveExportFolder(locationFile, path.dirname(target));
  return target;
}

/** Real transcript export: DOCX from a worker thread, PDF through the hidden print window, WebVTT as text. */
export function createExportHandlers(deps: ExportDeps): CallHandlers & { isBusy(): boolean } {
  const { library, emit } = deps;
  let activeExports = 0;

  const toMeeting = async (
    meeting: MeetingMeta,
    request: ContractExportRequest,
  ): Promise<ExportMeeting> => {
    const transcript = await library.readTranscript(meeting.id);
    const hide = {
      fillers: request.transcript.hideFillerWords ?? deps.hideWords?.().fillers ?? false,
      repeats: request.transcript.hideRepeatedWords ?? deps.hideWords?.().repeats ?? false,
    };
    const words = resolveFilteredDisplay(transcript, hide).reduce(
      (sum, s) => sum + s.tokens.length,
      0,
    );
    if (request.content !== 'summary' && words === 0) {
      throw new ContractError({
        code: 'conflict',
        message: 'This meeting has no transcript to export yet.',
      });
    }
    const summary = request.content === 'transcript' ? null : await library.readSummary(meeting.id);
    if (request.content !== 'transcript' && !summary?.[request.summary.length]) {
      throw new ContractError({
        code: 'conflict',
        message: summary
          ? `This meeting has no ${request.summary.length} summary. Generate it before exporting.`
          : 'This meeting has no summary to export.',
      });
    }
    const base = toExportMeeting(meeting, transcript, summary, hide);
    return {
      ...base,
      // Two tracks are stored one after the other; a reader expects time order.
      segments: [...base.segments].sort((a, b) => a.startMs - b.startMs),
      markers: [
        ...timelineGaps(library, meeting).map((gap) => ({
          kind: gap.kind === 'paused' ? ('pause' as const) : ('gap' as const),
          startMs: gap.startMs,
          endMs: gap.endMs,
        })),
        ...(meeting.status === 'recovered'
          ? [{ kind: 'recording-ended' as const, startMs: meeting.durationMs }]
          : []),
      ],
    };
  };

  const saved = new Map<string, string>();
  const remember = (exportId: string, file: string) => {
    saved.set(exportId, file);
    for (const key of saved.keys()) {
      if (saved.size <= MAX_REMEMBERED_EXPORTS) break;
      saved.delete(key);
    }
  };

  const run = async (
    exportId: string,
    meeting: MeetingMeta,
    data: ExportMeeting,
    request: ContractExportRequest,
  ): Promise<string> => {
    const options = {
      scope: request.content,
      transcript: request.transcript,
      summary: request.summary,
    };
    const render = async (folder: string): Promise<Uint8Array> => {
      if (request.format === 'docx') {
        return deps.renderDocx({ meeting: data, request: options, pageSize: 'Letter' });
      } else if (request.format === 'vtt') {
        return new TextEncoder().encode(
          renderVtt(data, { speakerNames: request.transcript.speakerNames }),
        );
      } else {
        try {
          return await renderPdf(
            buildExportDocument(data, options),
            (html, printOptions) => deps.print({ html, options: printOptions, folder, exportId }),
            { pageSize: 'Letter' },
          );
        } catch (error) {
          library.logger.log('error', 'export-pdf-failed', errorFields(error));
          throw new PdfFailure();
        }
      }
    };
    const target = await saveWithDialog(deps, meeting, request.format, exportId, render);
    if (target === null) throw new SaveCancelled();
    remember(exportId, target);
    return path.basename(target);
  };

  const handlers: CallHandlers = {
    exportMeeting: async (raw) => {
      activeExports += 1;
      try {
        const request = raw as ContractExportRequest;
        const meeting = await requireMeeting(library, request.meetingId);
        if (request.format === 'vtt' && request.content !== 'transcript') {
          throw new ContractError({
            code: 'conflict',
            message: 'WebVTT can only export the transcript.',
          });
        }
        if (!EXPORTABLE.has(meeting.status)) {
          throw new ContractError({
            code: 'conflict',
            message: 'This meeting has no transcript to export yet.',
          });
        }
        const data = await toMeeting(meeting, request);
        const exportId = randomUUID();
        void run(exportId, meeting, data, request)
          .then((fileName) =>
            emit('exportFinished', { exportId, meetingId: meeting.id, ok: true, fileName }),
          )
          .catch((error: unknown) => {
            if (error instanceof SaveCancelled) {
              emit('exportFinished', {
                exportId,
                meetingId: meeting.id,
                ok: false,
                message: 'Export cancelled.',
                cancelled: true,
              });
              return;
            }
            library.logger.log('error', 'export-failed', {
              meetingId: meeting.id,
              ...errorFields(error),
            });
            emit('exportFinished', {
              exportId,
              meetingId: meeting.id,
              ok: false,
              message: failureMessage(error),
            });
          })
          .finally(() => {
            activeExports -= 1;
          });
        return { exportId };
      } catch (error) {
        activeExports -= 1;
        throw error;
      }
    },
    revealExport: async (raw) => {
      const file = saved.get((raw as { exportId: string }).exportId);
      if (file === undefined) {
        throw new ContractError({
          code: 'notFound',
          message: 'That export is no longer available.',
        });
      }
      deps.revealPath(file);
    },
  };
  Object.defineProperty(handlers, 'isBusy', {
    value: () => activeExports > 0,
    enumerable: false,
  });
  return handlers as CallHandlers & { isBusy(): boolean };
}
