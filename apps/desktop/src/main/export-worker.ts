import type { ExportNotes } from '@scrb/export';
import type { DocxJob } from './exportWorkerEntry.ts';
import { runInWorker } from './worker-job.ts';

export type DocxRenderer = (job: DocxJob) => Promise<Uint8Array>;
export type NotesDocxRenderer = (notes: ExportNotes) => Promise<Uint8Array>;

export const createDocxRenderer =
  (entry: string, timeoutMs?: number): DocxRenderer =>
  (job) =>
    runInWorker(entry, job, timeoutMs === undefined ? {} : { timeoutMs });

export const createNotesDocxRenderer =
  (entry: string): NotesDocxRenderer =>
  (notes) =>
    runInWorker(entry, { notes });
