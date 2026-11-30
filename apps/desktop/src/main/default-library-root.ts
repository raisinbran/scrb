import { existsSync } from 'node:fs';
import path from 'node:path';

/** Folder names under Documents. "Meeting Scribe" is the app's old name. */
export const DEFAULT_LIBRARY_FOLDER = 'Scribe';
export const LEGACY_LIBRARY_FOLDER = 'Meeting Scribe';

/**
 * Default library when no location was saved. Installs that already hold data in the old
 * folder keep using it in place (no move, so no data can be lost); new installs get "Scribe".
 */
export function defaultLibraryRoot(
  documentsPath: string,
  exists: (p: string) => boolean = existsSync,
): string {
  const current = path.join(documentsPath, DEFAULT_LIBRARY_FOLDER);
  const legacy = path.join(documentsPath, LEGACY_LIBRARY_FOLDER);
  return !exists(current) && exists(legacy) ? legacy : current;
}
