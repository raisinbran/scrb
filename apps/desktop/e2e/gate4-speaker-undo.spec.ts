import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Library } from '@scrb/storage';

// Gate 4 hand check, step 1: rename a speaker on the Speakers tab, then Undo from the Transcript tab.
// Invented data, isolated profile. Set SCRB_GATE4_OUT to keep screenshots.
const outDir = process.env['SCRB_GATE4_OUT'];

const ready = (page: Page) =>
  expect.poll(() => page.evaluate(() => Boolean(window.scribeBridge))).toBe(true);

test('a rename on the Speakers tab can be undone from the Transcript tab', async () => {
  test.setTimeout(180_000);
  const userData = mkdtempSync(join(tmpdir(), 'scrb-gate4-'));
  const root = join(mkdtempSync(join(tmpdir(), 'scrb-gate4-library-')), 'library');
  mkdirSync(root, { recursive: true });
  writeFileSync(join(userData, 'library-location.json'), JSON.stringify({ root }));
  const library = await Library.open({ root });
  const { id } = await library.createMeeting({
    title: 'Invented gate four meeting',
    date: '2026-11-03T10:00:00Z',
    source: 'imported',
    status: 'ready',
    durationMs: 60_000,
  });
  const speakers = [
    { id: 'a', label: 'Speaker 1', name: null },
    { id: 'b', label: 'Speaker 2', name: null },
  ].map((s) => ({ ...s, profileId: null, userNamed: false, mergedInto: null }));
  const words = 'We approved the lantern purchase for Tuesday'.split(' ');
  await library.appendSegments(
    id,
    Array.from({ length: 6 }, (_, i) => ({
      id: `s${i}`,
      speakerId: ['a', 'b'][i % 2]!,
      track: 'meeting' as const,
      pass: 'final' as const,
      words: words.map((text, w) => ({
        id: `w${i}-${w}`,
        text,
        startMs: i * 5000 + w * 300,
        endMs: i * 5000 + w * 300 + 250,
      })),
    })),
    speakers,
  );
  await library.close();

  const app = await electron.launch({
    args: ['.', '--scrb-isolated-test-profile', `--user-data-dir=${userData}`],
    env: { ...process.env, SCRB_DEV_AUTO_LOCATION: '1' },
  });
  try {
    const page = await app.firstWindow();
    await ready(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    const shot = async (name: string) => {
      if (!outDir) return;
      mkdirSync(outDir, { recursive: true });
      await page.screenshot({ path: join(outDir, name) });
    };
    await page.getByRole('button', { name: 'Recordings', exact: true }).click();
    await page.getByRole('button', { name: /^Invented gate four meeting/ }).click();
    await page.getByRole('tab', { name: 'Transcript' }).click();
    const undo = page.getByRole('button', { name: 'Undo', exact: true });
    await expect(undo).toBeDisabled();

    await page.getByRole('tab', { name: 'Speakers' }).click();
    await page
      .getByRole('button', { name: /^Rename / })
      .first()
      .click();
    const form = page.getByRole('dialog', { name: 'Rename speaker' });
    await form.getByRole('textbox').fill('Renamed by check');
    await form.getByRole('button', { name: 'Rename', exact: true }).click();
    await expect(page.getByText('Renamed by check').first()).toBeVisible();
    await shot('1-renamed.png');

    await page.getByRole('tab', { name: 'Transcript' }).click();
    await expect(undo).toBeEnabled();
    await undo.click();
    await page.getByRole('tab', { name: 'Speakers' }).click();
    await expect(page.getByText('Renamed by check')).toHaveCount(0);
    await shot('2-after-undo.png');
  } finally {
    await app.close();
  }
});
