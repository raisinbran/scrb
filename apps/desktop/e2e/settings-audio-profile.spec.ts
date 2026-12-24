import { _electron as electron, expect, test } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const evidenceDir = '/private/tmp/scrb-settings-audio-20261116';

test('keeps Test mic, the switches and the source pickers in order, with no input profiles', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'scrb-settings-audio-'));
  writeFileSync(
    join(userData, 'library-location.json'),
    JSON.stringify({ root: join(userData, 'library') }),
  );
  mkdirSync(evidenceDir, { recursive: true });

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
  try {
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.evaluate(() =>
      window.scribeBridge!.invoke('updateSettings', { location: { country: 'US', usState: 'NY' } }),
    );
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Live' })).toBeVisible();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();

    const audio = page.getByRole('region', { name: 'Audio' });
    await expect(audio.getByRole('checkbox', { name: /Echo cancellation/ })).toBeDisabled();
    await expect(audio.getByRole('radio')).toHaveCount(0);

    const boxes = await page.evaluate(() => {
      const named = (name: string) => {
        const all = [...document.querySelectorAll<HTMLElement>('label,fieldset,button')];
        return all.find((element) => element.innerText.includes(name))?.getBoundingClientRect();
      };
      const switchNames = [
        'Echo cancellation',
        'Automatic gain control',
        'Bypass system audio input processing',
        'No audio detected warning',
        'Audio device suggestions',
      ];
      const rects = (names: string[]) => names.map((name) => named(name)).filter(Boolean);
      return {
        switches: rects(switchNames),
        mic: named('Microphone'),
        meeting: named('Meeting app'),
        testMic: named('Test mic'),
        viewport: { width: innerWidth, height: innerHeight },
        horizontalOverflow: document.documentElement.scrollWidth > innerWidth + 1,
      };
    });
    expect(boxes.switches).toHaveLength(5);
    expect(boxes.testMic!.bottom).toBeLessThan(boxes.switches[0]!.top + 1);
    const lastSwitch = Math.max(...boxes.switches.map((box) => box!.bottom));
    expect(Math.min(boxes.mic!.top, boxes.meeting!.top)).toBeGreaterThan(lastSwitch);
    expect(boxes.horizontalOverflow).toBe(false);
    await page.screenshot({
      path: join(evidenceDir, 'settings-audio-normal-1280x720.png'),
      fullPage: true,
    });

    await app.evaluate(async ({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0]!;
      window.webContents.setZoomFactor(1.25);
    });
    await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThan(1280);
    await expect(audio).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
    await page.screenshot({ path: join(evidenceDir, 'settings-audio-zoom-125.png') });
  } finally {
    await app.close();
  }
});
