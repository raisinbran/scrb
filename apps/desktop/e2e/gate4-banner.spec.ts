import { _electron as electron, expect, test } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Gate 4 hand check, steps 3 and 4: the privacy banner shows on each new recording in a listed state, and
// with the Notifications switch off it still shows briefly. Real capture helper, isolated profile, no owner data.
// Needs the built capture helper and an audio device, so it runs by hand. Set SCRB_GATE4_OUT to keep screenshots.
const outDir = process.env['SCRB_GATE4_OUT'];
test.skip(!process.env['SCRB_GATE4_RECORDING'], 'set SCRB_GATE4_RECORDING=1 to run');

test('the banner returns on each recording, and shows briefly with the switch off', async () => {
  test.setTimeout(180_000);
  const userData = mkdtempSync(join(tmpdir(), 'scrb-gate4-banner-'));
  const root = join(mkdtempSync(join(tmpdir(), 'scrb-gate4-banner-lib-')), 'library');
  mkdirSync(root, { recursive: true });
  writeFileSync(join(userData, 'library-location.json'), JSON.stringify({ root }));
  const app = await electron.launch({
    args: ['.', '--scrb-isolated-test-profile', `--user-data-dir=${userData}`],
    env: { ...process.env, SCRB_DEV_AUTO_LOCATION: '1' },
  });
  try {
    const page = await app.firstWindow();
    await expect.poll(() => page.evaluate(() => Boolean(window.scribeBridge))).toBe(true);
    await page.evaluate(() =>
      window.scribeBridge?.invoke('updateSettings', { location: { country: 'US', usState: 'IL' } }),
    );
    await page.reload();
    await page.setViewportSize({ width: 1280, height: 800 });
    const shot = async (name: string) => {
      if (!outDir) return;
      mkdirSync(outDir, { recursive: true });
      await page.screenshot({ path: join(outDir, name) });
    };
    const banner = page.getByRole('status').filter({ hasText: 'biometric-privacy law' });
    const dismiss = page.getByRole('button', {
      name: 'Dismiss voice-profile privacy reminder for this recording',
    });
    await page.getByRole('button', { name: 'Live', exact: true }).click();

    for (const round of [1, 2]) {
      await page.getByRole('button', { name: 'Start' }).click();
      await expect(banner).toBeVisible({ timeout: 15_000 });
      await shot(`banner-recording-${round}.png`);
      await dismiss.click();
      await expect(banner).toHaveCount(0);
      await page.waitForTimeout(1500);
      await page.getByRole('button', { name: 'Stop' }).click();
      await expect(page.getByRole('button', { name: 'Start' })).toBeVisible({ timeout: 15_000 });
    }

    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page
      .getByRole('checkbox', { name: /Recording consent and privacy reminder/ })
      .first()
      .uncheck();
    await page.getByRole('button', { name: 'Live', exact: true }).click();
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(banner).toBeVisible({ timeout: 15_000 });
    await shot('banner-switch-off.png');
    await expect(banner).toHaveCount(0, { timeout: 15_000 });
    await page.getByRole('button', { name: 'Stop' }).click();
  } finally {
    await app.close();
  }
});
