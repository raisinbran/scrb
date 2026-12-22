import { _electron as electron, expect, test } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Library } from '@scrb/storage';
import { APPROVED_PROFILE_MODEL } from '@scrb/app-core';

// Gate 4 hand check, step 2: rename and merge voice profiles on the Speakers screen, each undone with the
// Undo button beside the title. Invented profiles, isolated profile. Set SCRB_GATE4_OUT to keep screenshots.
const outDir = process.env['SCRB_GATE4_OUT'];

test('a profile rename and a profile merge can each be undone on the Speakers screen', async () => {
  test.setTimeout(180_000);
  const userData = mkdtempSync(join(tmpdir(), 'scrb-gate4-prof-'));
  const root = join(mkdtempSync(join(tmpdir(), 'scrb-gate4-prof-lib-')), 'library');
  mkdirSync(root, { recursive: true });
  writeFileSync(join(userData, 'library-location.json'), JSON.stringify({ root }));
  const library = await Library.open({ root });
  const make = (name: string, embedding: number[]) =>
    library.voiceProfiles.create({
      name,
      embedding: new Float32Array(embedding),
      sampleCount: 10,
      modelId: APPROVED_PROFILE_MODEL,
    });
  make('Invented Ada', [1, 0]);
  make('Invented Bruno', [0, 1]);
  await library.close();

  const app = await electron.launch({
    args: ['.', '--scrb-isolated-test-profile', `--user-data-dir=${userData}`],
    env: { ...process.env, SCRB_DEV_AUTO_LOCATION: '1' },
  });
  try {
    const page = await app.firstWindow();
    await expect.poll(() => page.evaluate(() => Boolean(window.scribeBridge))).toBe(true);
    await page.setViewportSize({ width: 1280, height: 800 });
    const shot = async (name: string) => {
      if (!outDir) return;
      mkdirSync(outDir, { recursive: true });
      await page.screenshot({ path: join(outDir, name) });
    };
    await page.getByRole('button', { name: 'Speakers', exact: true }).click();
    const undo = page.getByRole('button', { name: 'Undo profile change' });
    await expect(undo).toBeDisabled();
    const rows = page.getByRole('list', { name: 'Voice profiles' });

    await rows.getByRole('button', { name: /Invented Ada/ }).click();
    await page.getByRole('button', { name: 'Rename Invented Ada' }).click();
    await page.getByRole('textbox', { name: 'Name' }).fill('Renamed Ada');
    await page.getByRole('button', { name: 'Rename', exact: true }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Renamed Ada' })).toBeVisible();
    await shot('3-profile-renamed.png');
    await expect(undo).toBeEnabled();
    await undo.click();
    await expect(page.getByRole('heading', { level: 2, name: 'Invented Ada' })).toBeVisible();
    await shot('4-profile-rename-undone.png');

    await rows.getByRole('button', { name: /Invented Bruno/ }).click();
    await page.getByRole('button', { name: 'Merge Invented Bruno into another voice' }).click();
    await page.getByRole('button', { name: 'Merge', exact: true }).click();
    await expect(rows.getByRole('button', { name: /Invented Bruno/ })).toHaveCount(0);
    await shot('5-profile-merged.png');
    await expect(undo).toBeEnabled();
    await undo.click();
    await expect(rows.getByRole('button', { name: /Invented Bruno/ })).toHaveCount(1);
    await shot('6-profile-merge-undone.png');
  } finally {
    await app.close();
  }
});
