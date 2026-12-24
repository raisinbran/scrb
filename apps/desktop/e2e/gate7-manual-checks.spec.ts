import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Library } from '@scrb/storage';

// Gate 7 checks that used to be manual: export layout, the Delete wording, and the Settings auto-delete
// controls. Invented data only. Set SCRB_GATE7_OUT to keep exports and screenshots for a visual look.
const outDir = process.env['SCRB_GATE7_OUT'];
const keep = (name: string, from: string) => {
  if (!outDir) return;
  mkdirSync(outDir, { recursive: true });
  copyFileSync(from, join(outDir, name));
};

const newProfile = (prefix: string) => {
  const userData = mkdtempSync(join(tmpdir(), prefix));
  const root = join(mkdtempSync(join(tmpdir(), `${prefix}library-`)), 'library');
  mkdirSync(root, { recursive: true });
  writeFileSync(join(userData, 'library-location.json'), JSON.stringify({ root }));
  return { userData, root };
};

const launch = (userData: string) =>
  electron.launch({
    args: ['.', '--scrb-isolated-test-profile', `--user-data-dir=${userData}`],
    env: { ...process.env, SCRB_DEV_AUTO_LOCATION: '1' },
  });

const ready = (page: Page) =>
  expect.poll(() => page.evaluate(() => Boolean(window.scribeBridge))).toBe(true);

/** Text items of a PDF with their page size, so a test can check that nothing runs off the page. */
async function pdfLayout(file: string) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await getDocument({ data: new Uint8Array(readFileSync(file)) }).promise;
  try {
    const pages: { width: number; height: number; minX: number; maxX: number; items: number }[] =
      [];
    for (let n = 1; n <= doc.numPages; n += 1) {
      const page = await doc.getPage(n);
      const { width, height } = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const placed = content.items.flatMap((item) =>
        'str' in item && item.str.trim()
          ? [{ x: item.transform[4] as number, w: item.width as number }]
          : [],
      );
      pages.push({
        width,
        height,
        minX: Math.min(...placed.map((p) => p.x)),
        maxX: Math.max(...placed.map((p) => p.x + p.w)),
        items: placed.length,
      });
    }
    return pages;
  } finally {
    await doc.destroy();
  }
}

test.describe('Gate 7 former manual checks', () => {
  test('exports keep a readable layout, and the Delete dialog says what it deletes', async () => {
    test.setTimeout(240_000);
    const { userData, root } = newProfile('scrb-gate7-layout-');
    const library = await Library.open({ root });
    const { id } = await library.createMeeting({
      title: 'Harbour lantern budget review',
      date: '2026-11-03T10:00:00Z',
      source: 'imported',
      status: 'ready',
      durationMs: 1_800_000,
    });
    const speakers = [
      { id: 'a', label: 'Speaker 1', name: 'Ana' },
      { id: 'b', label: 'Speaker 2', name: 'Marguerite' },
      { id: 'c', label: 'Speaker 3', name: null },
    ].map((s) => ({ ...s, profileId: null, userNamed: Boolean(s.name), mergedInto: null }));
    const sentence =
      'We approved the orchard lantern purchase for Tuesday and the courier will confirm the schedule with the harbour office before the review in March';
    await library.appendSegments(
      id,
      Array.from({ length: 160 }, (_, i) => ({
        id: `s${i}`,
        speakerId: ['a', 'b', 'c'][i % 3]!,
        track: 'meeting' as const,
        pass: 'final' as const,
        words: sentence.split(' ').map((text, w) => ({
          id: `w${i}-${w}`,
          text,
          startMs: i * 10_000 + w * 300,
          endMs: i * 10_000 + w * 300 + 250,
        })),
      })),
      speakers,
    );
    await library.saveGeneratedSummary(id, {
      generatedAt: null,
      brief: {
        sections: [
          {
            id: 'brief',
            heading: null,
            text: 'The team approved the lantern purchase and set a review for March.',
            edited: false,
          },
        ],
      },
      full: null,
      actionItems: [],
      decisions: [],
      openQuestions: [],
      warnings: [],
    });
    const meetingFolder = library.meetingPaths(id).folder;
    const exportsDir = library.meetingPaths(id).exports;
    // A second meeting that is still recording: Delete must not be offered.
    const recording = await library.createMeeting({
      title: 'Invented live meeting',
      source: 'recorded',
      status: 'recording',
    });
    await library.close();

    const app = await launch(userData);
    try {
      await app.evaluate(({ dialog }, dir) => {
        dialog.showSaveDialog = (async (...args: unknown[]) => {
          const options = args.at(-1) as { defaultPath: string };
          return {
            canceled: false,
            filePath: `${dir}/${options.defaultPath.split(/[/\\]/).pop()}`,
          };
        }) as typeof dialog.showSaveDialog;
      }, exportsDir);
      const page = await app.firstWindow();
      await ready(page);
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.getByRole('button', { name: 'Recordings', exact: true }).click();

      // A meeting that is still recording cannot be deleted from its screen.
      await page.getByRole('button', { name: /^Invented live meeting/ }).click();
      await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeDisabled();
      await page.screenshot({ path: join(userData, 'recording-no-delete.png') });
      keep('recording-no-delete.png', join(userData, 'recording-no-delete.png'));
      await page
        .getByRole('button', { name: /Back|Recordings/ })
        .first()
        .click();

      await page.getByRole('button', { name: /^Harbour lantern budget review/ }).click();
      await page.getByRole('tab', { name: 'Transcript' }).click();

      for (const format of ['.docx', '.pdf']) {
        await page.getByRole('button', { name: 'Export', exact: true }).click();
        await page.getByRole('menuitem', { name: 'Transcript', exact: true }).click();
        const dialog = page.getByRole('dialog', { name: 'Export meeting' });
        await dialog
          .getByRole('radiogroup', { name: 'Transcript format' })
          .getByLabel(format, { exact: true })
          .check();
        if (format === '.docx') {
          await page.screenshot({ path: join(userData, 'export-dialog.png') });
          keep('export-dialog.png', join(userData, 'export-dialog.png'));
        }
        await dialog.getByRole('button', { name: 'Export', exact: true }).click();
        await expect(dialog.getByRole('status')).toContainText('Saved', { timeout: 60_000 });
        await dialog.getByRole('button', { name: 'Close' }).click();
      }
      const files = readdirSync(exportsDir).sort();
      const docx = files.find((f) => f.endsWith('.docx'))!;
      const pdf = files.find((f) => f.endsWith('.pdf'))!;
      expect(docx && pdf).toBeTruthy();
      keep('export.docx', join(exportsDir, docx));
      keep('export.pdf', join(exportsDir, pdf));

      // PDF: several pages of the same size, all text inside the page with a margin of at least 0.5 inch.
      const pdfPages = await pdfLayout(join(exportsDir, pdf));
      expect(pdfPages.length).toBeGreaterThan(3);
      for (const [n, p] of pdfPages.entries()) {
        expect(p.items, `PDF page ${n + 1} has text`).toBeGreaterThan(0);
        expect(p.minX, `PDF page ${n + 1} left margin`).toBeGreaterThanOrEqual(36);
        expect(p.maxX, `PDF page ${n + 1} right margin`).toBeLessThanOrEqual(p.width - 36);
        expect([p.width, p.height]).toEqual([pdfPages[0]!.width, pdfPages[0]!.height]);
      }

      // DOCX: let LibreOffice lay it out, then apply the same checks to its PDF. Skipped where it is missing.
      const soffice = ['soffice', 'libreoffice'].find((bin) => {
        try {
          execFileSync(bin, ['--version'], { stdio: 'ignore' });
          return true;
        } catch {
          return false;
        }
      });
      if (soffice) {
        const converted = mkdtempSync(join(tmpdir(), 'scrb-gate7-docx-'));
        execFileSync(
          soffice,
          [
            `-env:UserInstallation=file://${converted}/profile`,
            '--headless',
            '--convert-to',
            'pdf',
            '--outdir',
            converted,
            join(exportsDir, docx),
          ],
          { stdio: 'ignore', timeout: 120_000 },
        );
        const laidOut = join(converted, docx.replace(/\.docx$/, '.pdf'));
        expect(existsSync(laidOut)).toBe(true);
        keep('export-docx-laid-out.pdf', laidOut);
        const docxPages = await pdfLayout(laidOut);
        expect(docxPages.length).toBeGreaterThan(3);
        for (const [n, p] of docxPages.entries()) {
          expect(p.minX, `DOCX page ${n + 1} left margin`).toBeGreaterThanOrEqual(36);
          expect(p.maxX, `DOCX page ${n + 1} right margin`).toBeLessThanOrEqual(p.width - 36);
        }
      }

      // Delete wording, then Cancel leaves the meeting alone.
      await page.getByRole('button', { name: 'Delete', exact: true }).click();
      const del = page.getByRole('dialog', { name: 'Delete meeting' });
      await expect(del).toContainText('Harbour lantern budget review');
      await expect(del).toContainText(
        'This permanently removes its audio, transcript, summary, meeting notes and exports from this computer.',
      );
      await expect(del).toContainText('Also remove voice profiles and vocabulary learned only');
      await page.screenshot({ path: join(userData, 'delete-dialog.png') });
      keep('delete-dialog.png', join(userData, 'delete-dialog.png'));
      await del.getByRole('button', { name: 'Cancel' }).click();
      await expect(del).toHaveCount(0);
      expect(existsSync(meetingFolder)).toBe(true);
      expect(recording.id).toBeTruthy();
    } finally {
      await app.close();
    }
  });

  test('Settings screen: auto-delete wording, confirmation, saving and keeping the choice after a restart', async () => {
    test.setTimeout(180_000);
    const { userData } = newProfile('scrb-gate7-settings-');
    let app = await launch(userData);
    try {
      let page = await app.firstWindow();
      await ready(page);
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      const period = page.getByLabel('Auto-delete meetings after');
      const scope = page.getByLabel('What to delete');
      await expect(period).toHaveValue('never');
      await expect(scope).toBeDisabled();

      await period.selectOption({ label: '90 days' });
      await expect(
        page.getByText(
          'The audio of meetings older than 90 days will be permanently deleted. Transcripts and summaries stay.',
        ),
      ).toBeVisible();
      await scope.selectOption({ label: 'Whole meeting' });
      await expect(
        page.getByText(
          'Meetings older than 90 days will be permanently deleted: the audio, the transcript, the summary, the meeting notes and the exports.',
        ),
      ).toBeVisible();
      await page.screenshot({ path: join(userData, 'settings-auto-delete.png') });
      keep('settings-auto-delete.png', join(userData, 'settings-auto-delete.png'));

      // Discard puts it back and nothing is saved.
      await page.getByRole('button', { name: 'Discard' }).click();
      await expect(period).toHaveValue('never');

      // Save asks first, and Cancel saves nothing.
      await period.selectOption({ label: '90 days' });
      await scope.selectOption({ label: 'Whole meeting' });
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      const confirm = page.getByRole('dialog', { name: 'Turn on auto-delete?' });
      await expect(confirm).toContainText('This cannot be undone.');
      await page.screenshot({ path: join(userData, 'settings-confirm.png') });
      keep('settings-confirm.png', join(userData, 'settings-confirm.png'));
      await confirm.getByRole('button', { name: 'Cancel' }).click();
      const stored = () =>
        page.evaluate(() => window.scribeBridge?.invoke('getSettings', undefined));
      expect(await stored()).toMatchObject({
        ok: true,
        value: { autoDelete: { period: 'never' } },
      });

      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await page
        .getByRole('dialog', { name: 'Turn on auto-delete?' })
        .getByRole('button', { name: 'Save and turn on' })
        .click();
      await expect
        .poll(async () => JSON.stringify(await stored()))
        .toContain('"autoDelete":{"period":"90d","scope":"wholeMeeting"}');
      await app.close();

      // After a restart the screen shows what was saved.
      app = await launch(userData);
      page = await app.firstWindow();
      await ready(page);
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await expect(page.getByLabel('Auto-delete meetings after')).toHaveValue('90d');
      await expect(page.getByLabel('What to delete')).toHaveValue('wholeMeeting');
    } finally {
      await app.close().catch(() => undefined);
    }
  });
});
