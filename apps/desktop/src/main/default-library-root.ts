import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

/** Folder names under Documents. "Meeting Scribe" is the app's old name. */
export const DEFAULT_LIBRARY_FOLDER = 'Scribe';
export const LEGACY_LIBRARY_FOLDER = 'Meeting Scribe';

/**
 * Default library when no location was saved. Installs that already hold data in the old
 * folder keep using it in place (no move, so no data can be lost); new installs get "Scribe".
 * An empty "Scribe" folder does not hide an existing old library.
 */
export function defaultLibraryRoot(
  documentsPath: string,
  hasContent: (p: string) => boolean = dirHasContent,
): string {
  const current = path.join(documentsPath, DEFAULT_LIBRARY_FOLDER);
  const legacy = path.join(documentsPath, LEGACY_LIBRARY_FOLDER);
  return !hasContent(current) && hasContent(legacy) ? legacy : current;
}

function dirHasContent(p: string): boolean {
  try {
    return existsSync(p) && readdirSync(p).length > 0;
  } catch {
    // Unreadable: treat as holding data so we never switch away from it silently.
    return true;
  }
}
