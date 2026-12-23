import {
  AlignmentType,
  Document,
  LevelFormat,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
} from 'docx';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { readDocument } from '../src/index.ts';

const AGENDA = ['1. Invented budget', '    • Travel', '    • Tools', '2. Launch'];
const utf8 = (text: string) => strToU8(text);
const lines = (text: string) => text.split('\n');

/** A small PDF with each text at its place, in points from the left and bottom. */
function pdf(texts: [number, number, string][]): Uint8Array {
  const stream = texts
    .map(([x, y, text]) => `BT /F1 11 Tf ${x} ${y} Td (${text.replace(/[()\\]/g, '\\$&')}) Tj ET`)
    .join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = objects.map((object, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return utf8(out);
}

describe('Word', () => {
  const level = (
    index: number,
    format: (typeof LevelFormat)[keyof typeof LevelFormat],
    text: string,
  ) => ({
    level: index,
    format,
    text,
    alignment: AlignmentType.LEFT,
    style: { paragraph: { indent: { left: 720 * (index + 1), hanging: 360 } } },
  });
  const item = (text: string, index: number) =>
    new Paragraph({ text, numbering: { reference: 'agenda', level: index } });
  const make = async (children: (Paragraph | Table)[]) =>
    new Uint8Array(
      await Packer.toBuffer(
        new Document({
          numbering: {
            config: [
              {
                reference: 'agenda',
                levels: [
                  level(0, LevelFormat.DECIMAL, '%1.'),
                  level(1, LevelFormat.LOWER_LETTER, '%2)'),
                  level(2, LevelFormat.BULLET, '\uf0b7'),
                ],
              },
            ],
          },
          sections: [{ children }],
        }),
      ),
    );

  it('writes out the numbers, letters and bullets that Word only draws', async () => {
    const file = await make([
      new Paragraph('Invented agenda'),
      item('Budget', 0),
      item('Travel', 1),
      item('Trains', 2),
      item('Tools', 1),
      item('Launch', 0),
      item('Date', 1),
    ]);
    const read = lines(await readDocument('Agenda.DOCX', file));
    expect(read.map((line) => line.trim())).toEqual([
      'Invented agenda',
      '1. Budget',
      'a) Travel',
      '• Trains',
      'b) Tools',
      '2. Launch',
      'a) Date',
    ]);
    const indents = read.map((line) => /^ */.exec(line)![0].length);
    expect(indents[1]).toBeLessThan(indents[2]!);
    expect(indents[2]).toBeLessThan(indents[3]!);
    expect(indents[4]).toBe(indents[2]);
    expect(indents[5]).toBe(indents[1]);
  });

  // The expected marks are what LibreOffice, which follows Word here, draws for the same lists.
  describe('list numbering', () => {
    const numbered = async (format: string, lists: string, items: [number, string][]) => {
      const files = unzipSync(await make([new Paragraph('x')]));
      const xml = (root: string, inner: string) =>
        utf8(
          `<w:${root} xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${inner}</w:${root}>`,
        );
      files['word/numbering.xml'] = xml(
        'numbering',
        `<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum>${lists}`,
      );
      const paragraphs = items.map(
        ([list, text]) =>
          `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="${list}"/></w:numPr></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`,
      );
      files['word/document.xml'] = xml('document', `<w:body>${paragraphs.join('')}</w:body>`);
      return lines(await readDocument('list.docx', zipSync(files))).map((line) => line.trim());
    };
    const list = (id: number, inside = '') =>
      `<w:num w:numId="${id}"><w:abstractNumId w:val="0"/>${inside}</w:num>`;
    const restart = '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride>';

    it('continues across lists that share a definition, until one restarts', async () => {
      expect(
        await numbered('decimal', list(1) + list(2) + list(3, restart), [
          [1, 'Budget'],
          [1, 'Tools'],
          [2, 'Launch'],
          [3, 'Venue'],
          [3, 'Food'],
          [1, 'Date'],
        ]),
      ).toEqual(['1. Budget', '2. Tools', '3. Launch', '1. Venue', '2. Food', '3. Date']);
    });

    it('repeats the letter after z', async () => {
      const items = Array.from({ length: 28 }, (_, i): [number, string] => [1, `Item ${i + 1}`]);
      const read = await numbered('lowerLetter', list(1), items);
      expect(read.slice(25)).toEqual(['z. Item 26', 'aa. Item 27', 'bb. Item 28']);
    });
  });

  it('keeps a table row on one line, and typed tabs as indentation', async () => {
    const cell = (text: string) => new TableCell({ children: [new Paragraph(text)] });
    const file = await make([
      new Table({ rows: [new TableRow({ children: [cell('9:00'), cell(''), cell('Budget')] })] }),
      new Paragraph({ children: [new TextRun({ children: ['\t'] }), new TextRun('- Travel')] }),
    ]);
    expect(await readDocument('a.docx', file)).toBe('9:00 | Budget\n    - Travel');
  });

  it('numbers heading styles, and leaves deleted text out', async () => {
    const xml = (root: string, body: string) =>
      utf8(
        `<w:${root} xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${body}</w:${root}>`,
      );
    const heading = (text: string, id = 'H1') =>
      `<w:p><w:pPr><w:pStyle w:val="${id}"/></w:pPr>${text}</w:p>`;
    const run = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
    const file = zipSync({
      'word/document.xml': xml(
        'document',
        `<w:body>${heading(run('Budget &amp; tools'))}${heading(run('Travel'), 'H2')}${heading(
          `${run('Lau')}<w:del>${run('gone')}</w:del>${run('nch')}`,
        )}</w:body>`,
      ),
      'word/styles.xml': xml(
        'styles',
        ['H1', 'H2']
          .map(
            (id) =>
              `<w:style w:type="paragraph" w:styleId="${id}"><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr></w:style>`,
          )
          .join(''),
      ),
      'word/numbering.xml': xml(
        'numbering',
        `<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/><w:pStyle w:val="H1"/><w:lvlText w:val="%1."/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="decimal"/><w:pStyle w:val="H2"/><w:lvlText w:val="%1.%2"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>`,
      ),
    });
    expect(lines(await readDocument('a.docx', file))).toEqual([
      '1. Budget & tools',
      '1.1 Travel',
      '2. Launch',
    ]);
  });
});

describe('PDF', () => {
  it('works out indentation and wrapped lines from positions', async () => {
    const wide =
      'Invented budget for the whole of the next year, with every team and every office in it';
    const file = pdf([
      [72, 720, '1.'],
      [90, 720, wide],
      [90, 706, 'and the reserve'],
      [108, 692, '-'],
      [126, 692, 'Travel'],
      [72, 678, '2.'],
      [90, 678, 'Launch'],
      [280, 40, 'Page 1 of 2'],
    ]);
    expect(lines(await readDocument('a.pdf', file))).toEqual([
      `1. ${wide} and the reserve`,
      '        - Travel',
      '2. Launch',
    ]);
  });

  it('gives no text for a PDF without any', async () => {
    expect(await readDocument('scan.pdf', pdf([]))).toBe('');
  });
});

describe('web pages and email', () => {
  const html =
    '<style>p{}</style><ol><li>Invented  budget<ul><li><p>Travel</p></li><li>Tools</li></ul></li><li>Launch</li></ol>';

  it('writes out nested lists', async () => {
    expect(lines(await readDocument('a.html', utf8(html)))).toEqual(AGENDA);
  });

  it('reads the margins Outlook uses for lists', async () => {
    const outlook = `<p class=MsoNormal>Hello,</p>
      <p style='margin-left:.5in;text-indent:-.25in'><![if !supportLists]>1.<span>&nbsp;&nbsp; </span><![endif]>Budget</p>
      <p style='margin-left:1.0in;text-indent:-.25in'>·<span>&nbsp;&nbsp; </span>Travel</p>`;
    expect(lines(await readDocument('a.htm', utf8(outlook)))).toEqual([
      'Hello,',
      '        1. Budget',
      '                · Travel',
    ]);
  });

  it('reads a saved email, from its formatted version when there is one', async () => {
    const mail = (type: string, body: string) =>
      utf8(
        `From: a@example.com\r\nSubject: Agenda\r\nMIME-Version: 1.0\r\nContent-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(body).toString('base64')}\r\n`,
      );
    expect(lines(await readDocument('a.eml', mail('text/html', html)))).toEqual(AGENDA);
    expect(await readDocument('a.eml', mail('text/plain', '1. Café'))).toBe('1. Café');
  });
});

describe('text', () => {
  it('reads UTF-8, UTF-16 and older Windows files, and drops Markdown marks', async () => {
    expect(await readDocument('a.txt', utf8('\ufeff1. Café\r\n   - Tea  \r\n'))).toBe(
      '1. Café\n   - Tea',
    );
    expect(await readDocument('a.txt', new Uint8Array([0xff, 0xfe, 0x41, 0, 0xe9, 0]))).toBe('Aé');
    expect(await readDocument('a.txt', new Uint8Array([0x43, 0x61, 0x66, 0xe9]))).toBe('Café');
    expect(await readDocument('a.md', utf8('## Budget\n- **Travel** first'))).toBe(
      'Budget\n- Travel first',
    );
  });
});

it('rejects what it cannot read', async () => {
  await expect(readDocument('a.exe', utf8('x'))).rejects.toThrow();
  await expect(readDocument('a.docx', utf8('not a zip'))).rejects.toThrow();
  await expect(readDocument('a.docx', zipSync({ 'x.txt': utf8('x') }))).rejects.toThrow();
  await expect(readDocument('a.pdf', utf8('not a pdf'))).rejects.toThrow();
  await expect(readDocument('a.txt', new Uint8Array([65, 0, 66]))).rejects.toThrow();
});
