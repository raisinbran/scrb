import { describe, expect, it } from 'vitest';
import {
  buildNotesParts,
  NOTES_OVERLAP_LINES,
  readNotesReplies,
  type NotesPart,
} from '../src/chat-notes.js';
import type { Transcript } from '../src/types.js';

/** Invented text only. */
const meeting: Transcript = {
  lines: [
    { startSec: 0, speaker: 'Priya', text: 'Shall we ship the page without the video?' },
    { startSec: 5, speaker: 'Sam', text: 'Yes, ship it without the video.' },
    { startSec: 9, speaker: 'Priya', text: 'I will send the timeline on Friday.' },
    { startSec: 14, speaker: 'Sam', text: 'Keep the beta at twenty five users for now.' },
  ],
};
const long: Transcript = {
  lines: Array.from({ length: 60 }, (_, i) => ({
    startSec: i,
    speaker: i % 6 < 3 ? 'Priya' : 'Sam',
    text: 'one two three four five six seven eight',
  })),
};

const reply = (...claims: unknown[]) => '```json\n' + JSON.stringify({ claims }) + '\n```';
const claim = (text: string, lines = 'L1-L2', kind = 'decision') => ({ kind, lines, claim: text });

function read(text: string) {
  return readNotesReplies(meeting, buildNotesParts(meeting), [text]);
}

function notesOf(text: string) {
  const result = read(text);
  if (!result.ok) throw new Error(result.reason);
  return result;
}

describe('buildNotesParts', () => {
  it('keeps a short meeting in one part with numbered, named lines', () => {
    const [only, ...rest] = buildNotesParts(meeting);
    expect(rest).toEqual([]);
    expect(only).toMatchObject({ part: 1, total: 1, firstLine: 1, lastLine: 4 });
    expect(only!.file).toContain('\nL2 Sam: Yes, ship it without the video.\n');
    expect(only!.message).toContain('one whole meeting, lines L1 to L4.');
    expect(only!.message).not.toContain('without the video');
  });

  it('covers a long meeting, repeats lines at each cut and cuts at a change of speaker', () => {
    const parts = buildNotesParts(long, 200);
    expect(parts.length).toBeGreaterThan(2);
    expect(parts[0]!.firstLine).toBe(1);
    expect(parts[1]!.message).toContain(`part 2 of ${parts.length} of one meeting`);
    expect(parts[1]!.file).toContain(`\nL${parts[1]!.firstLine} `);
    expect(parts.at(-1)!.lastLine).toBe(60);
    for (let i = 1; i < parts.length; i += 1) {
      const before = parts[i - 1]!;
      expect(parts[i]!.firstLine).toBe(before.lastLine + 1 - NOTES_OVERLAP_LINES);
      expect(parts[i]!.lastLine).toBeGreaterThan(before.lastLine);
      expect(long.lines[before.lastLine]!.speaker).not.toBe(
        long.lines[before.lastLine - 1]!.speaker,
      );
    }
  });

  it('suggests Instant only for a file as short as the one it was tested on', () => {
    const lines = (count: number) => ({ lines: Array(count).fill(long.lines[0]!) });
    expect(buildNotesParts(lines(1200))[0]!.level).toBe('instant');
    expect(buildNotesParts(lines(1201))[0]!.level).toBe('medium');
  });

  it('still moves forward when one line is larger than a part', () => {
    const parts = buildNotesParts(meeting, 1);
    expect(parts.at(-1)!.lastLine).toBe(4);
    expect(parts.length).toBeLessThanOrEqual(4);
  });

  it('gives nothing for an empty transcript', () => {
    expect(buildNotesParts({ lines: [] })).toEqual([]);
  });
});

describe('readNotesReplies', () => {
  it('reads a code block or bare JSON, with words around it', () => {
    const row = claim('The page ships without the video.');
    for (const text of [reply(row), `Here you go: ${JSON.stringify({ claims: [row] })} Done.`]) {
      expect(notesOf(text).notes).toEqual([
        {
          kind: 'decision',
          text: 'The page ships without the video.',
          firstLine: 1,
          lastLine: 2,
          startSec: 0,
          missing: [],
        },
      ]);
    }
  });

  it('refuses a reply that is not the asked-for JSON', () => {
    for (const text of ['', 'Sure! Here are the main points.', '{"items":[]}', '{"claims":[']) {
      expect(read(text)).toEqual({ ok: false, part: 1, reason: 'unreadable' });
    }
  });

  it('counts bad rows, and refuses a reply where every row is bad', () => {
    const bad = [
      claim('Outside the meeting entirely.', 'L9'),
      claim('A backwards line range here.', 'L3-L1'),
      claim('An unknown kind of row.', 'L1', 'joke'),
      claim('Short one.'),
      null,
    ];
    expect(notesOf(reply(...bad, claim('The page ships without the video.'))).skipped).toBe(5);
    expect(read(reply(...bad))).toEqual({ ok: false, part: 1, reason: 'nothingUsable' });
    expect(notesOf(reply())).toMatchObject({ notes: [], skipped: 0 });
  });

  it('flags names and numbers that the cited lines do not contain', () => {
    const [ok, wrong] = notesOf(
      reply(
        claim('Priya will send the timeline on Friday.', 'L3', 'action'),
        claim('Sam told Noor to cap the beta at 30 users.', 'L4'),
      ),
    ).notes;
    expect(ok!.missing).toEqual([]);
    expect(wrong!.missing).toEqual(['30', 'Noor']);
    expect(notesOf(reply(claim('The beta stays at 25 users.', 'L4'))).notes[0]!.missing).toEqual(
      [],
    );
  });

  it('merges the same point from two parts and names the part that failed', () => {
    const whole = buildNotesParts(meeting)[0]!;
    const parts: NotesPart[] = [
      { ...whole, total: 2, lastLine: 3 },
      { ...whole, part: 2, total: 2, firstLine: 2 },
    ];
    const same = reply(claim('The page ships without the video.', 'L2'));
    const merged = readNotesReplies(meeting, parts, [same, same]);
    expect(merged.ok && merged.notes).toHaveLength(1);
    expect(readNotesReplies(meeting, parts, [same, 'no'])).toEqual({
      ok: false,
      part: 2,
      reason: 'unreadable',
    });
  });
});
