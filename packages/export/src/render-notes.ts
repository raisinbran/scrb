import {
  AlignmentType,
  LevelFormat,
  Paragraph,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import type { PageOptions } from './page.js';
import { CELL_BORDERS, CELL_MARGINS, contentWidthOf, MUTED, packDocument } from './render-docx.js';

export interface ExportNotesLine {
  /** 0 is a numbered item or a heading, and 3 is the deepest. */
  level: number;
  /** Shown in bold before the text, such as "Decision:". */
  label?: string;
  text: string;
}

export interface ExportNotes {
  title: string;
  /** Shown first, so the reader knows how far to trust the notes. */
  notice: string;
  /** Set for minutes, which open with these and number their items. Other notes use plain headings. */
  minutes: {
    fields: [name: string, value: string][];
    attendees: { present: boolean; name: string; representing: string; email: string }[];
    distribution: string;
  } | null;
  lines: ExportNotesLine[];
}

const LIST = 'notes';
const INDENT_TWIPS = 360;
const LEVELS = [
  { format: LevelFormat.DECIMAL, text: '%1.' },
  { format: LevelFormat.BULLET, text: '\u2022' },
  { format: LevelFormat.BULLET, text: 'o' },
  { format: LevelFormat.BULLET, text: '-' },
];
const COLUMN_SHARES = [0.08, 0.36, 0.26, 0.3];

const labelled = (label: string, text: string, after = 40) =>
  new Paragraph({
    spacing: { after },
    children: [new TextRun({ text: label, bold: true }), new TextRun(text && ` ${text}`)],
  });

function attendeeTable(
  attendees: NonNullable<ExportNotes['minutes']>['attendees'],
  width: number,
): Table {
  const widths = COLUMN_SHARES.map((share) => Math.floor(share * width));
  const row = (cells: string[], bold: boolean) =>
    new TableRow({
      tableHeader: bold,
      cantSplit: true,
      children: cells.map(
        (text, i) =>
          new TableCell({
            width: { size: widths[i]!, type: WidthType.DXA },
            borders: CELL_BORDERS,
            margins: CELL_MARGINS,
            children: [
              new Paragraph({
                spacing: { after: 0 },
                children: [new TextRun({ text, ...(bold ? { bold } : {}) })],
              }),
            ],
          }),
      ),
    });
  return new Table({
    width: { size: width, type: WidthType.DXA },
    columnWidths: widths,
    layout: TableLayoutType.FIXED,
    rows: [
      row(['', 'Meeting attendees', 'Representing', 'Email'], true),
      ...attendees.map(({ present, name, representing, email }) =>
        row([present ? '\u2713' : '', name, representing, email], false),
      ),
    ],
  });
}

/** Meeting notes as a Word file with real lists, so they can be edited and renumbered in Word. */
export function renderNotesDocx(
  { title, notice, minutes, lines }: ExportNotes,
  options: PageOptions = {},
): Promise<Uint8Array> {
  const heading = new Paragraph({ children: [new TextRun({ text: notice, color: MUTED })] });
  const list = lines.map(({ level, label, text }) => {
    const children = [
      ...(label ? [new TextRun({ text: `${label} `, bold: true })] : []),
      new TextRun({ text, ...(level === 0 && !minutes ? { bold: true } : {}) }),
    ];
    const spacing = { before: level === 0 ? 120 : 0, after: 40 };
    return level === 0 && !minutes
      ? new Paragraph({ children, spacing, keepNext: true })
      : new Paragraph({
          children,
          spacing,
          numbering: { reference: LIST, level: Math.min(level, 3) },
        });
  });
  const children = minutes
    ? [
        heading,
        labelled('MEETING NOTES', ''),
        ...minutes.fields.map(([name, value]) => labelled(name, value)),
        attendeeTable(minutes.attendees, contentWidthOf(options)),
        new Paragraph({ spacing: { after: 0 } }),
        labelled('Discussion Summary:', ''),
        ...list,
        new Paragraph({ spacing: { after: 0 } }),
        labelled('Distribution:', minutes.distribution),
      ]
    : [labelled(title, '', 120), heading, ...list];
  return packDocument(title, children, options, {
    config: [
      {
        reference: LIST,
        levels: LEVELS.map((level, index) => ({
          ...level,
          level: index,
          alignment: AlignmentType.LEFT,
          style: {
            paragraph: { indent: { left: INDENT_TWIPS * (index + 1), hanging: INDENT_TWIPS } },
          },
        })),
      },
    ],
  });
}
