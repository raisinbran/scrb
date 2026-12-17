import { parseStamp } from '../src/time.js';
import type { Transcript } from '../src/types.js';

/**
 * Reads the '[mm:ss] A: words' fixture format. Accepts LF or CRLF line endings and a leading
 * byte-order mark. Throws when no line parses: a fixture written with CRLF on Windows used to
 * read as an empty transcript, and the run then scored a meeting the model never saw.
 */
export function parseTranscript(text: string): Transcript {
  const lines = [];
  let nonBlank = 0;
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (raw.trim() !== '') nonBlank += 1;
    const match = /^\[(\d{2,3}:\d{2})\] ([^:]+): (.*)$/.exec(raw);
    if (match)
      lines.push({ startSec: parseStamp(match[1]!)!, speaker: match[2]!, text: match[3]! });
  }
  if (lines.length === 0) {
    throw new Error(
      `Transcript fixture has no '[mm:ss] Speaker: text' lines (${nonBlank} non-blank lines read).`,
    );
  }
  return { lines };
}
