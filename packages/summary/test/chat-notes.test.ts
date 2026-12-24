import { describe, expect, it } from 'vitest';
import { initialsOf, readAgenda, withClosingSections } from '../src/agenda.js';
import {
  buildNotesParts,
  NOTES_OVERLAP_LINES,
  readNotesReplies,
  type NotesPart,
} from '../src/chat-notes.js';
import type { NotesLayout } from '../src/notes-message.js';
import type { Transcript } from '../src/types.js';

/** Invented text only. */
const meeting: Transcript = {
  lines: [
    { startSec: 0, speaker: 'Priya Nair', text: 'Shall we ship the page without the video?' },
    { startSec: 5, speaker: 'Sam Ortiz', text: 'Yes, ship it without the video.' },
    { startSec: 9, speaker: 'Priya Nair', text: 'I will send the timeline on Friday.' },
    { startSec: 14, speaker: 'Sam Ortiz', text: 'Keep the beta at twenty five users for now.' },
  ],
};
const long: Transcript = {
  lines: Array.from({ length: 60 }, (_, i) => ({
    startSec: i,
    speaker: i % 6 < 3 ? 'Priya' : 'Sam',
    text: 'one two three four five six seven eight',
  })),
};
const AGENDA = '1. Sign-up page\n  - Video\n2. Beta size';
const minutes: NotesLayout = { format: 'minutes', agenda: AGENDA };
const topics: NotesLayout = { format: 'topics', agenda: '' };
const decisions: NotesLayout = { format: 'decisions', agenda: '' };

const block = (...lines: string[]) => ['```', ...lines, '```'].join('\n');

function read(layout: NotesLayout, ...lines: string[]) {
  return readNotesReplies(meeting, layout, buildNotesParts(meeting, layout), [block(...lines)]);
}

function linesOf(layout: NotesLayout, ...lines: string[]) {
  const result = read(layout, ...lines);
  if (!result.ok) throw new Error(result.reason);
  return result;
}
const plain = (result: { lines: { level: number; text: string }[] }) =>
  result.lines.map(({ level, text }) => `${level} ${text}`);

describe('readAgenda', () => {
  const levels = (text: string) => readAgenda(text).map((item) => `${item.level} ${item.text}`);

  it('reads levels from indentation and drops an introduction above the first number', () => {
    expect(
      levels(
        'Agenda for Monday:\n\n 1. Budget (Dana)\n     • Travel\n         i. Who books?\n 2. Hiring',
      ),
    ).toEqual(['0 Budget (Dana)', '1 Travel', '2 Who books?', '0 Hiring']);
  });

  it('reads levels from the marks when a paste lost its indentation', () => {
    expect(levels('1.\tBudget\n•\tTravel\no\tWho books?\n•\tHotels\n2.\tHiring')).toEqual([
      '0 Budget',
      '1 Travel',
      '2 Who books?',
      '1 Hotels',
      '0 Hiring',
    ]);
  });

  it('reads an agenda without numbers', () => {
    expect(levels('Budget\n- Travel\nHiring\n\t- Interviews')).toEqual([
      '0 Budget',
      '1 Travel',
      '0 Hiring',
      '1 Interviews',
    ]);
  });

  it('adds Action Items and Open Discussion once, with Open Discussion last', () => {
    const titles = (text: string) => withClosingSections(readAgenda(text)).map(({ text: t }) => t);
    expect(titles('1. Budget')).toEqual(['Budget', 'Action Items', 'Open Discussion']);
    expect(titles('1. Budget\n2. Open discussion')).toEqual([
      'Budget',
      'Action Items',
      'Open discussion',
    ]);
  });
});

it('gives everyone different initials', () => {
  expect([...initialsOf(['Priya Nair', 'Paul Nash', 'Speaker 1', 'Lee']).values()]).toEqual([
    'PN',
    'PN2',
    'S1',
    'LE',
  ]);
});

describe('buildNotesParts', () => {
  it('keeps a short meeting in one part with numbered, named lines', () => {
    const [only, ...rest] = buildNotesParts(meeting, minutes);
    expect(rest).toEqual([]);
    expect(only).toMatchObject({ part: 1, total: 1, firstLine: 1, lastLine: 4 });
    expect(only!.file).toContain('\nL2 Sam Ortiz: Yes, ship it without the video.\n');
    expect(only!.message).toContain('one whole meeting, lines L1 to L4.');
    expect(only!.message).not.toContain('without the video');
  });

  it('asks for each format in its own way', () => {
    const [ask, topicAsk, decisionAsk] = [minutes, topics, decisions].map(
      (layout) => buildNotesParts(meeting, layout)[0]!.message,
    );
    expect(ask).toContain(
      '\n1. Sign-up page [A1]\n   • Video [A2]\n2. Beta size [A3]\n3. Action Items [A4]\n4. Open Discussion [A5]\n',
    );
    expect(ask).toContain('Initials: Priya Nair = PN, Sam Ortiz = SO.');
    expect(ask).toContain('fit no item go under [A5]');
    expect(topicAsk).toContain('numbered items of your own');
    expect(topicAsk).not.toContain('[A1]');
    expect(decisionAsk).toContain('\n1. Decisions [A1]\n2. Action items [A2]\n3. Left open [A3]\n');
  });

  it('covers a long meeting, repeats lines at each cut and cuts at a change of speaker', () => {
    const parts = buildNotesParts(long, topics, 200);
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
    expect(buildNotesParts(lines(1200), topics)[0]!.level).toBe('instant');
    expect(buildNotesParts(lines(1201), topics)[0]!.level).toBe('medium');
  });

  it('still moves forward when one line is larger than a part', () => {
    const parts = buildNotesParts(meeting, topics, 1);
    expect(parts.at(-1)!.lastLine).toBe(4);
    expect(parts.length).toBeLessThanOrEqual(4);
  });

  it('gives nothing for an empty transcript', () => {
    expect(buildNotesParts({ lines: [] }, topics)).toEqual([]);
  });
});

describe('readNotesReplies', () => {
  it('files notes under the agenda, in its words and order, with new topics and replies', () => {
    const result = linesOf(
      minutes,
      '2. Beta [A3]',
      '   • SO: Keep the beta at 25 users. [L4]',
      '1. Signup page [A1]',
      '   • Video [A2]',
      '      o PN: Ship the page without the video? [L1]',
      '         - SO: Yes, without the video. [L2]',
      '   • Timeline',
      '      o PN: Will send the timeline on Friday. [L3]',
      '3. Action Items [A4]',
      '   • Send the timeline [L3]',
      '      o PN to send it on Friday. [L3]',
      '4. Open Discussion [A5]',
    );
    expect(plain(result)).toEqual([
      '0 Sign-up page',
      '1 Video',
      '2 PN: Ship the page without the video?',
      '3 SO: Yes, without the video.',
      '1 Timeline',
      '2 PN: Will send the timeline on Friday.',
      '0 Beta size',
      '1 SO: Keep the beta at 25 users.',
      '0 Action Items',
      '1 Send the timeline',
      '2 PN to send it on Friday.',
      '0 Open Discussion',
    ]);
    expect(result.skipped).toBe(0);
    expect(result.lines[3]).toEqual({
      kind: 'note',
      level: 3,
      text: 'SO: Yes, without the video.',
      firstLine: 2,
      lastLine: 2,
      startSec: 5,
      missing: [],
    });
  });

  it('keeps agenda lines the reply left out, and puts notes in the order they were said', () => {
    const result = linesOf(
      minutes,
      '1. Sign-up page [A1]',
      '• SO: Yes, without the video. [L2]',
      '• PN: Ship it without the video? [L1]',
    );
    expect(plain(result)).toEqual([
      '0 Sign-up page',
      '1 Video',
      '1 PN: Ship it without the video?',
      '1 SO: Yes, without the video.',
      '0 Beta size',
      '0 Action Items',
      '0 Open Discussion',
    ]);
  });

  it('reads topics that ChatGPT picked, and fixed headings copied without labels', () => {
    expect(
      plain(
        linesOf(
          topics,
          '1. Sign-up page',
          '   • Decision: Ship it without the video. [L1-L2]',
          '2. Empty topic',
        ),
      ),
    ).toEqual(['0 Sign-up page', '1 Decision: Ship it without the video.']);
    expect(plain(linesOf(decisions, 'Decisions', '• Ship it without the video. [L2]'))).toEqual([
      '0 Decisions',
      '1 Ship it without the video.',
      '0 Action items',
      '0 Left open',
    ]);
  });

  it('refuses a reply that is not the asked-for notes', () => {
    for (const text of ['', 'Sure! Here are the main points.', '{"claims":[]}']) {
      expect(readNotesReplies(meeting, minutes, buildNotesParts(meeting, minutes), [text])).toEqual(
        {
          ok: false,
          part: 1,
          reason: 'unreadable',
        },
      );
    }
  });

  it('counts lines it cannot use, and refuses a reply where every note is bad', () => {
    const bad = [
      '1. Sign-up page [A1]',
      '• Outside the meeting entirely. [L9]',
      '• A backwards line range here. [L3-L1]',
      '• Fine. [L1]',
    ];
    expect(linesOf(minutes, ...bad, '• SO: Yes, without the video. [L2]').skipped).toBe(3);
    expect(read(minutes, ...bad)).toEqual({ ok: false, part: 1, reason: 'nothingUsable' });
    expect(linesOf(minutes, '1. Sign-up page [A1]').lines).toHaveLength(5);
  });

  it('takes one cited word as a title, and keeps replies to an unusable note out of its neighbour', () => {
    const result = linesOf(
      topics,
      '1. Launch',
      '   • Video [L1-L2]',
      '      o Ship without the video. [L2]',
      '      o This cites a missing line. [L99]',
      '         - Keep the beta small. [L4]',
    );
    expect(plain(result)).toEqual([
      '0 Launch',
      '1 Video',
      '2 Ship without the video.',
      '2 Keep the beta small.',
    ]);
    expect(result.skipped).toBe(1);
  });

  it.each([
    ['two hundred and fifty channels', '250 channels'],
    ['a hundred people came', '100 people came'],
    ['it costs twelve point five now', 'it costs 12.50 now'],
    ['it costs twelve fifty now', 'it costs 12.50 now'],
    ['about ten thousand five hundred', 'about 10,500 in total'],
    ['start at fourteen twenty five', 'starts at 14:25 sharp'],
    ['the T.V. is on', 'the TV is on'],
    ['channels one two three', 'channels 1, 2 and 3'],
  ])('reads "%s" as supporting "%s"', (said, note) => {
    const transcript = { lines: [{ startSec: 0, speaker: 'Ana Bell', text: said }] };
    const layout = { format: 'topics', agenda: '' } as const;
    const parts = buildNotesParts(transcript, layout);
    const read = readNotesReplies(transcript, layout, parts, [`1. Topic\n   • ${note} [L1]`]);
    expect(read.ok && read.lines[1]).toMatchObject({ kind: 'note', missing: [] });
  });

  it('does not read numbers together that were said apart', () => {
    const transcript = {
      lines: [{ startSec: 0, speaker: 'Ana Bell', text: 'Take twenty and then add five more.' }],
    };
    const layout = { format: 'topics', agenda: '' } as const;
    const parts = buildNotesParts(transcript, layout);
    const read = readNotesReplies(transcript, layout, parts, ['1. Topic\n   • Take 25 now. [L1]']);
    expect(read.ok && read.lines[1]).toMatchObject({ missing: ['25'] });
  });

  it('flags names, initials and numbers that the cited lines do not contain', () => {
    const missing = (note: string) => {
      const line = linesOf(topics, '1. Topic', `• ${note}`).lines[1]!;
      return line.kind === 'note' && line.missing;
    };
    expect(missing('PN: Will send the timeline. Due on Friday. [L3]')).toEqual([]);
    expect(missing('SO: The beta stays at 25 users. [L4]')).toEqual([]);
    expect(missing('PN: Told Noor to cap the beta at 30 users. [L4]')).toEqual([
      'PN',
      '30',
      'Noor',
    ]);
  });

  it('reads several labels on one note, and plays from the first', () => {
    const { lines, skipped } = linesOf(
      minutes,
      '1. Sign-up page [A1]',
      '  o PN: Ship without the video, and send the timeline on Friday. [L1-L2] [L3]',
      '  o SO: Ship it now, with one missing line. [L2] [L9]',
    );
    expect(lines).toContainEqual(
      expect.objectContaining({
        text: 'PN: Ship without the video, and send the timeline on Friday.',
        firstLine: 1,
        lastLine: 2,
        missing: [],
      }),
    );
    expect(skipped).toBe(1);
  });

  it('keeps one heading when a reply repeats the last headings with other numbers', () => {
    const { lines } = linesOf(
      minutes,
      '1. Sign-up page [A1]',
      '  • Video [A2]',
      '     o PN: Send the timeline on Friday. [L3]',
      '5. Beta size [A3]',
      '     o SO: Keep the beta at 25 users. [L4]',
      '6. Beta size [A3]',
      '7. Action Items [A4]',
    );
    expect(lines.filter(({ text }) => text === 'Beta size')).toHaveLength(1);
    expect(lines).toContainEqual(
      expect.objectContaining({ level: 1, text: 'SO: Keep the beta at 25 users.' }),
    );
  });

  it('merges the same point from two parts and names the part that failed', () => {
    const whole = buildNotesParts(meeting, topics)[0]!;
    const parts: NotesPart[] = [
      { ...whole, total: 2, lastLine: 3 },
      { ...whole, part: 2, total: 2, firstLine: 2 },
    ];
    const same = block('1. Sign-up page', '• Ship the page without the video. [L2]');
    const merged = readNotesReplies(meeting, topics, parts, [same, same]);
    expect(merged.ok && merged.lines).toHaveLength(2);
    expect(readNotesReplies(meeting, topics, parts, [same, 'no'])).toEqual({
      ok: false,
      part: 2,
      reason: 'unreadable',
    });
  });
});
