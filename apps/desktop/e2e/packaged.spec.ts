import { _electron as electron, expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Library } from '@scrb/storage';

const executable = process.env['SCRB_PACKAGED_APP'];

// Runs the built Scribe.app against an invented HOME. Set SCRB_PACKAGED_APP to
// .../Scribe.app/Contents/MacOS/Scribe (macOS) or ...\win-unpacked\Scribe.exe (Windows).
test.skip(!executable, 'set SCRB_PACKAGED_APP to run');

// Both platforms' refusals start with this; macOS also names its install command.
const refusal = process.platform === 'darwin' ? '--install-models' : 'Scribe cannot record yet';

test('packaged benchmark includes the pinned clip bytes and the matching source credit', () => {
  const resources =
    process.platform === 'darwin'
      ? join(dirname(dirname(executable!)), 'Resources')
      : join(dirname(executable!), 'resources');
  const clip = readFileSync(join(resources, 'benchmark', 'clip.wav'));
  const credit = readFileSync(join(resources, 'benchmark', 'CREDITS.md'));
  expect(clip.length).toBe(1_120_044);
  expect(createHash('sha256').update(clip).digest('hex')).toBe(
    'cf6685325bb800669ff1eec3003347ac948a88a4b377bc1fafe003bdbc4ad0f9',
  );
  expect(
    credit.equals(readFileSync(new URL('../assets/benchmark/CREDITS.md', import.meta.url))),
  ).toBe(true);
});

test('fresh packaged profile asks for location once and remembers it after relaunch', async () => {
  const packagedAppRoot =
    process.platform === 'darwin'
      ? join(dirname(dirname(executable!)), 'Resources', 'app')
      : join(dirname(executable!), 'resources', 'app');
  const packagedMain = readFileSync(join(packagedAppRoot, 'dist-electron', 'main.cjs'), 'utf8');
  // Refuse stale candidates that lack the fail-closed profile guard before launching them.
  expect(packagedMain).toContain('scrb-isolated-test-profile');

  const home = mkdtempSync(join(tmpdir(), 'scrb-packaged-location-'));
  const userData = join(home, 'profile');
  const library = join(home, 'library');
  mkdirSync(userData, { recursive: true });
  mkdirSync(library, { recursive: true });
  writeFileSync(join(userData, 'library-location.json'), JSON.stringify({ root: library }));
  const canonicalLibrary = realpathSync(library);
  const launch = () =>
    electron.launch({
      executablePath: executable!,
      args: ['--scrb-isolated-test-profile', `--user-data-dir=${userData}`],
      env: { ...process.env, HOME: home, LOCALAPPDATA: join(home, 'AppData', 'Local') } as Record<
        string,
        string
      >,
    });

  const first = await launch();
  try {
    const firstPage = await first.firstWindow();
    await expect(firstPage.getByRole('dialog', { name: 'Where are you based?' })).toBeVisible();
    expect(
      await firstPage.evaluate(() => window.scribeBridge?.invoke('getSetupStatus', undefined)),
    ).toMatchObject({ ok: true, value: { locationSet: false } });
    // Prove the active backend is using only the disposable library before changing settings.
    expect(
      await firstPage.evaluate(() => window.scribeBridge?.invoke('getSettings', undefined)),
    ).toMatchObject({ ok: true, value: { storageLocation: canonicalLibrary } });
    // Save through the backend API; this test never operates the blocking location dialog.
    expect(
      await firstPage.evaluate(() =>
        window.scribeBridge?.invoke('updateSettings', {
          location: { country: 'US', usState: 'NY' },
        }),
      ),
    ).toMatchObject({ ok: true });
  } finally {
    await first.close();
  }

  const second = await launch();
  try {
    const secondPage = await second.firstWindow();
    await expect(secondPage.getByRole('button', { name: 'Recordings', exact: true })).toBeVisible();
    expect(
      await secondPage.evaluate(() => window.scribeBridge?.invoke('getSetupStatus', undefined)),
    ).toMatchObject({ ok: true, value: { locationSet: true } });
    expect(
      await secondPage.evaluate(() => window.scribeBridge?.invoke('getSettings', undefined)),
    ).toMatchObject({
      ok: true,
      value: { location: { country: 'US', usState: 'NY' }, storageLocation: canonicalLibrary },
    });
    await expect(secondPage.getByRole('dialog', { name: 'Where are you based?' })).toHaveCount(0);
  } finally {
    await second.close();
  }
});

test('packaged app keeps the saved library, is named Scribe, and refuses to record without models', async () => {
  const home = mkdtempSync(join(tmpdir(), 'scrb-home-'));
  // Electron ignores HOME for its application-data folder, so an explicit one keeps this off the
  // real profile; the pin itself is covered by unit tests.
  const userData = join(home, 'userData');
  const library = join(home, 'chosen-library');
  mkdirSync(userData, { recursive: true });
  writeFileSync(join(userData, 'library-location.json'), JSON.stringify({ root: library }));
  const app = await electron.launch({
    executablePath: executable!,
    args: [`--user-data-dir=${userData}`],
    env: { ...process.env, HOME: home, LOCALAPPDATA: join(home, 'AppData', 'Local') } as Record<
      string,
      string
    >,
  });
  const page = await app.firstWindow();
  const call = (name: string, request?: unknown) =>
    page.evaluate(([n, r]) => window.scribeBridge?.invoke(n as never, r as never), [name, request]);

  expect(page.url()).toMatch(/^scribe:\/\/app\//);
  // The window refuses to leave the app address.
  await page.evaluate(() => {
    location.href = 'file:///etc/hosts';
  });
  await page.waitForTimeout(500);
  expect(page.url()).toMatch(/^scribe:\/\/app\//);

  expect(await call('getSettings')).toMatchObject({
    ok: true,
    value: { storageLocation: library },
  });
  expect(await call('getAppInfo')).toMatchObject({ ok: true, value: { name: 'Scribe' } });
  expect(await call('getSetupStatus')).toMatchObject({ ok: true, value: { complete: false } });
  expect(await call('startRecording', {})).toMatchObject({
    ok: false,
    error: { message: expect.stringContaining(refusal) },
  });
  // Through the UI's hybrid backend: the Live screen must show the refusal, not simulate recording.
  await page.evaluate(() =>
    window.scribeBridge?.invoke('updateSettings', { location: { country: 'US', usState: 'NY' } }),
  );
  await page.reload();
  await page.getByRole('button', { name: 'Live', exact: true }).click();
  const start = page.getByRole('button', { name: 'Start' });
  await expect(start).toBeDisabled();
  await expect(start).not.toHaveAttribute('title');
  await expect(page.locator('#start-blocked-reason')).toHaveText(
    'Download the speech models first',
  );
  await start.locator('..').hover();
  await expect(page.locator('[role="tooltip"][data-open="true"]')).toHaveText(
    'Download the speech models first',
  );
  await expect(start).toHaveAttribute('aria-describedby', /start-blocked-reason .+/);
  await expect(page.getByTestId('recording-indicator')).toHaveCount(0);
  await app.close();
});

test('packaged app exposes Copy transcript and copies the complete invented transcript', async () => {
  test.setTimeout(90_000);
  const home = mkdtempSync(join(tmpdir(), 'scrb-packaged-copy-'));
  const userData = join(home, 'userData');
  const libraryRoot = join(home, 'test-library');
  mkdirSync(userData, { recursive: true });
  writeFileSync(join(userData, 'library-location.json'), JSON.stringify({ root: libraryRoot }));
  const library = await Library.open({ root: libraryRoot });
  const { id } = await library.createMeeting({
    title: 'Invented packaged clipboard check',
    date: '2026-11-20T12:00:00.000Z',
    source: 'recorded',
    status: 'ready',
    durationMs: 120_000,
  });
  const segments = Array.from({ length: 80 }, (_, index) => ({
    id: `invented-segment-${index}`,
    speakerId: 'invented-speaker',
    track: 'meeting' as const,
    pass: 'final' as const,
    words: [
      {
        id: `invented-word-${index}`,
        text: `invented line ${index.toString().padStart(2, '0')}`,
        startMs: index * 1000,
        endMs: index * 1000 + 500,
      },
    ],
  }));
  await library.appendSegments(id, segments, [
    {
      id: 'invented-speaker',
      label: 'Invented Speaker',
      name: null,
      profileId: null,
      userNamed: false,
      mergedInto: null,
    },
  ]);
  await library.close();

  const app = await electron.launch({
    executablePath: executable!,
    args: [`--user-data-dir=${userData}`],
    env: { ...process.env, HOME: home, LOCALAPPDATA: join(home, 'AppData', 'Local') } as Record<
      string,
      string
    >,
  });
  try {
    const page = await app.firstWindow();
    const settings = await page.evaluate(() =>
      window.scribeBridge?.invoke('getSettings', undefined),
    );
    expect(settings).toMatchObject({ ok: true, value: { storageLocation: libraryRoot } });
    await page.evaluate(() =>
      window.scribeBridge?.invoke('updateSettings', { location: { country: 'US', usState: 'CA' } }),
    );
    await page.reload();
    await page.getByRole('button', { name: 'Recordings', exact: true }).click();
    await page.getByText('Invented packaged clipboard check').first().click();
    const copy = page.getByRole('button', { name: 'Copy transcript' });
    await expect(copy).toBeVisible();
    await expect(copy).toBeEnabled();
    await copy.click();
    await expect(page.getByText('Transcript copied.', { exact: true })).toBeVisible();
    const clipboard = await app.evaluate(({ clipboard }) => clipboard.readText());
    const expected = segments
      .map(
        (segment, index) => `Invented Speaker: invented line ${index.toString().padStart(2, '0')}`,
      )
      .join('\n');
    expect(clipboard).toBe(expected);
    expect(clipboard).toContain('Invented Speaker: invented line 79');
  } finally {
    await app.close();
  }
});
