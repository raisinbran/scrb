// @vitest-environment node
import { mkdtempSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PickNotesDocumentResult } from '@scrb/contracts';
import { dispatchCall } from './dispatch.ts';
import { createDocumentReader, createPickDocumentHandler } from './pick-document.ts';

describe('picking an agenda or a reply', () => {
  const folder = mkdtempSync(join(tmpdir(), 'scrb-pick-document-'));
  let read: ReturnType<typeof createDocumentReader>;

  beforeAll(async () => {
    const outfile = join(folder, 'documentWorkerEntry.mjs');
    await build({
      entryPoints: [join(__dirname, 'documentWorkerEntry.ts')],
      outfile,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node22',
      logLevel: 'silent',
    });
    read = createDocumentReader(outfile);
  }, 60_000);

  const file = (name: string, content: string | Uint8Array) => {
    writeFileSync(join(folder, name), content);
    return join(folder, name);
  };
  const pick = async (path: string | null, purpose: 'agenda' | 'reply' = 'agenda') => {
    const handlers = createPickDocumentHandler({ chooseFile: async () => path, read });
    const envelope = await dispatchCall(handlers, 'pickNotesDocument', { purpose });
    if (!envelope.ok) throw new Error(envelope.error.message);
    return envelope.value as PickNotesDocumentResult | null;
  };

  it('returns the text with its name, or null when the user cancels', async () => {
    expect(await pick(null)).toBeNull();
    expect(await pick(file('Agenda.txt', '1. Budget\n   - Travel\n'))).toEqual({
      ok: true,
      fileName: 'Agenda.txt',
      text: '1. Budget\n   - Travel',
    });
  });

  it('reads a PDF in the bundled worker', async () => {
    const objects = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
      '<< /Length 45 >>\nstream\nBT /F1 11 Tf 20 100 Td (1. Budget) Tj ET     \nendstream',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ];
    const body = objects.map((object, i) => `${i + 1} 0 obj\n${object}\nendobj\n`).join('');
    const pdf = `%PDF-1.4\n${body}trailer\n<< /Size 6 /Root 1 0 R >>\n%%EOF`;
    expect(await pick(file('Agenda.pdf', pdf))).toMatchObject({ ok: true, text: '1. Budget' });
  });

  it('says why a file was not used', async () => {
    const long = file('long.txt', 'x'.repeat(20_001));
    expect(await pick(long)).toMatchObject({ ok: false, reason: 'tooLong' });
    expect(await pick(long, 'reply')).toMatchObject({ ok: true });
    expect(await pick(file('empty.txt', '  \n'))).toMatchObject({ ok: false, reason: 'empty' });
    expect(await pick(file('broken.docx', 'no'))).toEqual({
      ok: false,
      fileName: 'broken.docx',
      reason: 'unreadable',
    });
    expect(await pick(join(folder, 'gone.txt'))).toMatchObject({ reason: 'unreadable' });
    const huge = file('huge.pdf', '');
    truncateSync(huge, 25_000_001);
    expect(await pick(huge)).toMatchObject({ ok: false, reason: 'tooLong' });
  });
});
