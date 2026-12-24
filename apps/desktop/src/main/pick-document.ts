import { open } from 'node:fs/promises';
import path from 'node:path';
import type { BackendCalls, PickNotesDocumentResult } from '@scrb/contracts';
import type { CallHandlers } from './dispatch.ts';
import { runInWorker } from './worker-job.ts';

const MAX_BYTES = 25_000_000;
/** What `setNotesLayout` and `addChatNotes` accept. */
const MAX_TEXT = { agenda: 20_000, reply: 100_000 };

export interface PickDocumentDeps {
  /** Opens the system file dialog. Null when the user cancels. */
  chooseFile(): Promise<string | null>;
  read(name: string, bytes: Uint8Array): Promise<string>;
}

export const createDocumentReader =
  (entry: string): PickDocumentDeps['read'] =>
  (name, bytes) =>
    runInWorker(
      entry,
      { name, bytes },
      { timeoutMs: 30_000, resourceLimits: { maxOldGenerationSizeMb: 512 } },
    );

async function readUpTo(file: string, limit: number): Promise<Uint8Array | null> {
  const handle = await open(file, 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new Error('not a file');
    return info.size > limit ? null : await handle.readFile();
  } finally {
    await handle.close();
  }
}

/** Lets the user pick an agenda or a reply, and hands its text to the screen. Nothing is stored. */
export function createPickDocumentHandler({ chooseFile, read }: PickDocumentDeps): CallHandlers {
  return {
    pickNotesDocument: async (request): Promise<PickNotesDocumentResult | null> => {
      const { purpose } = request as BackendCalls['pickNotesDocument']['request'];
      const file = await chooseFile();
      if (!file) return null;
      const fileName = path.basename(file);
      try {
        const bytes = await readUpTo(file, MAX_BYTES);
        if (!bytes) return { ok: false, fileName, reason: 'tooLong' };
        const text = await read(fileName, bytes);
        if (!text.trim()) return { ok: false, fileName, reason: 'empty' };
        if (text.length > MAX_TEXT[purpose]) return { ok: false, fileName, reason: 'tooLong' };
        return { ok: true, fileName, text };
      } catch {
        return { ok: false, fileName, reason: 'unreadable' };
      }
    },
  };
}
