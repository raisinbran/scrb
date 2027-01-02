import { _electron as electron, expect, test, type Locator, type Page } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CLEAR = 'rgba(0, 0, 0, 0)';

async function openPlayer() {
  const userData = mkdtempSync(join(tmpdir(), 'scrb-transport-'));
  writeFileSync(
    join(userData, 'library-location.json'),
    JSON.stringify({ root: join(userData, 'library') }),
  );
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  for (const key of [
    'ELECTRON_RUN_AS_NODE',
    'SCRB_CAPTURE_HELPER',
    'SCRB_FINAL_PASS_CONFIG',
    'SCRB_LIVE_CONFIG',
    'SCRB_DEV_SERVER_URL',
  ])
    delete env[key];
  const app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`], env });
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() =>
    window.scribeBridge!.invoke('updateSettings', { location: { country: 'US', usState: 'NY' } }),
  );
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Live' })).toBeVisible();
  // The real backend can show the shared-library notice (on Windows); it floats over the controls.
  await page.addLocatorHandler(
    page.getByRole('button', { name: 'Dismiss shared library permissions notice' }),
    (dismiss) => dismiss.click(),
  );
  await page.getByRole('button', { name: 'Recordings', exact: true }).click();
  await page.getByRole('button', { name: /Weekly project sync/ }).click();
  const player = page.getByRole('group', { name: 'Audio player' });
  await expect(player).toBeVisible();
  return { app, page, player };
}

const fill = (button: Locator) =>
  button.evaluate((element) => getComputedStyle(element).backgroundColor);

/** The button's fill at rest, under the pointer, held down and disabled. */
async function fills(page: Page, button: Locator) {
  await page.mouse.move(640, 5);
  await expect.poll(() => button.evaluate((element) => element.matches(':hover'))).toBe(false);
  const idle = await fill(button);
  await button.hover();
  const hover = await fill(button);
  await page.mouse.down();
  await expect.poll(() => button.evaluate((element) => element.matches(':active'))).toBe(true);
  const pressed = await fill(button);
  // Released elsewhere, so the button's action does not run.
  await page.mouse.move(640, 5);
  await page.mouse.up();
  const disabled = await button.evaluate((element) => {
    const target = element as HTMLButtonElement;
    target.disabled = true;
    const color = getComputedStyle(target).backgroundColor;
    target.disabled = false;
    return color;
  });
  return { idle, hover, pressed, disabled };
}

test('Play and the skip buttons differ from other buttons only while idle', async () => {
  const { app, page, player } = await openPlayer();
  try {
    for (const size of [
      { width: 1280, other: 'Mute', compact: false },
      { width: 760, other: 'Volume', compact: true },
    ]) {
      await page.setViewportSize({ width: size.width, height: 720 });
      const other = player.getByRole('button', { name: size.other, exact: true });
      await expect(other).toBeVisible();
      expect(
        await player.evaluate((element) => 'compact' in (element as HTMLElement).dataset),
      ).toBe(size.compact);
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme });
        await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
        const expected = await fills(page, other);
        expect(expected.hover).not.toBe(expected.idle);
        for (const name of ['Play', 'Skip back 15 seconds', 'Skip forward 15 seconds']) {
          const actual = await fills(page, player.getByRole('button', { name, exact: true }));
          expect(actual, `${name}, ${colorScheme}, ${size.width}px`).toEqual({
            ...expected,
            idle: CLEAR,
          });
        }
      }
    }
  } finally {
    await app.close();
  }
});
