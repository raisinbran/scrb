import { correctImportedChunkTiming } from '@scrb/transcription';

const checked = new Set<string>();

/**
 * Makes sure an imported meeting's chunk times match its decoded audio before they are used.
 * The check reads every chunk, so each folder is checked once per run; a failed check is
 * retried and never blocks the caller, which then reads the manifest as it is.
 */
export async function ensureImportedTiming(chunkDir: string): Promise<void> {
  if (checked.has(chunkDir)) return;
  try {
    await correctImportedChunkTiming(chunkDir);
    checked.add(chunkDir);
  } catch {
    // Not an import, or unreadable: the caller's own validation reports it.
  }
}
