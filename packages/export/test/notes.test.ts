import { describe, expect, it } from 'vitest';
import { renderNotesDocx, type ExportNotes } from '../src/index.js';
import { docxParts, parseDocx } from './parse-back.js';

const LINES = [
  { level: 0, text: 'Budget & tools' },
  { level: 1, text: 'Travel' },
  { level: 2, text: 'AB: Trains only.' },
  { level: 3, text: 'CD: Agrees.' },
  { level: 0, text: 'Launch' },
];
const NOTES: ExportNotes = {
  title: 'Invented review',
  notice: 'Unchecked draft',
  minutes: {
    fields: [
      ['Subject:', 'Invented review'],
      ['Location:', ''],
    ],
    attendees: [
      { present: true, name: 'Ana Bell (AB)', representing: 'Sales', email: 'ana@example.com' },
      { present: false, name: 'Cy Dunn (CD)', representing: '', email: '' },
    ],
    distribution: 'Ana Bell; Cy Dunn',
  },
  lines: LINES,
};

describe('meeting notes as Word', () => {
  it('writes minutes with their header, attendees and real nested lists', async () => {
    const bytes = await renderNotesDocx(NOTES);
    const blocks = parseDocx(bytes);
    const table = blocks.find((block) => block.type === 'table')!;
    expect(table).toMatchObject({
      rows: [
        ['', 'Meeting attendees', 'Representing', 'Email'],
        ['✓', 'Ana Bell (AB)', 'Sales', 'ana@example.com'],
        ['', 'Cy Dunn (CD)', '', ''],
      ],
    });
    const text = blocks.map((block) =>
      block.type === 'table' ? 'table' : block.spans.map((span) => span.text).join(''),
    );
    expect(text).toEqual([
      'Unchecked draft',
      'MEETING NOTES',
      'Subject: Invented review',
      'Location:',
      'table',
      'Discussion Summary:',
      ...LINES.map((line) => line.text),
      'Distribution: Ana Bell; Cy Dunn',
    ]);
    const levels = [
      ...docxParts(bytes)['word/document.xml']!.matchAll(/<w:ilvl w:val="(\d)"/g),
    ].map(([, level]) => Number(level));
    expect(levels).toEqual([0, 1, 2, 3, 0]);
  });

  it('heads other notes with their topics and shows labels in bold', async () => {
    const bytes = await renderNotesDocx({
      ...NOTES,
      minutes: null,
      lines: [
        { level: 0, text: 'Travel' },
        { level: 1, label: 'Decision:', text: 'Trains only.' },
      ],
    });
    const xml = docxParts(bytes)['word/document.xml']!;
    expect(xml).not.toContain('Meeting attendees');
    expect(xml.match(/<w:ilvl/g)).toHaveLength(1);
    expect(parseDocx(bytes).at(-1)).toMatchObject({
      spans: [{ text: 'Decision: ', mark: 'strong' }, { text: 'Trains only.' }],
    });
  });
});
