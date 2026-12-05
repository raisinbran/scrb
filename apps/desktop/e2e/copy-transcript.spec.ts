import { _electron as electron, expect, test } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('copies an invented saved transcript through the Electron clipboard', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'scrb-copy-transcript-'));
  const library = join(userData, 'library');
  const folder = join(library, 'meetings', 'Invented copy meeting');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(userData, 'library-location.json'), JSON.stringify({ root: library }));
  const now = '2026-11-15T00:00:00.000Z';
  writeFileSync(
    join(folder, 'meeting.json'),
    JSON.stringify({
      schemaVersion: 1,
      id: 'invented-copy-meeting',
      title: 'Invented copy meeting',
      date: now,
      createdAt: now,
      durationMs: 10_000,
      source: 'recorded',
      status: 'ready',
      audioDeletedAt: null,
      buildVoiceProfiles: false,
    }),
  );
  writeFileSync(
    join(folder, 'transcript.json'),
    JSON.stringify({
      schemaVersion: 2,
      meetingId: 'invented-copy-meeting',
      revision: 1,
      speakers: [
        {
          id: 'invented-speaker',
          label: 'Invented speaker',
          name: null,
          profileId: null,
          userNamed: false,
          mergedInto: null,
        },
      ],
      segments: [
        {
          id: 'invented-segment',
          speakerId: 'invented-speaker',
          track: 'meeting',
          pass: 'final',
          words: [
            { id: 'invented-word', text: 'invented corrected text', startMs: 1000, endMs: 2500 },
          ],
        },
      ],
      gaps: [],
      corrections: [],
      speakerOverrides: [],
      undoStack: [],
      redoStack: [],
    }),
  );

  const app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`] });
  try {
    const page = await app.firstWindow();
    // Reload after direct IPC setup: the first-launch dialog caches getSetupStatus
    // and does not observe an out-of-band updateSettings write.
    await page.evaluate(() =>
      window.scribeBridge?.invoke('updateSettings', { location: { country: 'US', usState: 'NY' } }),
    );
    await page.reload();
    await expect(page.getByRole('dialog', { name: 'Where are you based?' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Recordings', exact: true }).click();
    await page.getByText('Invented copy meeting').first().click();
    await expect(page.getByRole('button', { name: 'Copy transcript' })).toBeEnabled();
    // A shared icon action in the existing meeting header, not a new transcript-control row.
    const copy = page.getByRole('button', { name: 'Copy transcript' });
    const header = page.locator('header').filter({
      has: page.getByRole('button', { name: 'Export', exact: true }),
    });
    await expect(header.getByRole('button', { name: 'Copy transcript' })).toBeVisible();
    // Delete alone sits at the far right end; Copy transcript is the action just before it.
    const actionButtons = header.locator('[class*="actions"] button');
    await expect(actionButtons.last()).toHaveAttribute('aria-label', 'Delete');
    await expect(actionButtons.nth(-2)).toHaveAttribute('aria-label', 'Copy transcript');
    await expect(
      page.locator('#meeting-panel').getByRole('button', { name: 'Copy transcript' }),
    ).toHaveCount(0);
    await expect(copy.locator('svg path')).toHaveAttribute('d', /^M10 8h10/);
    const exportBox = await header
      .getByRole('button', { name: 'Export', exact: true })
      .boundingBox();
    const copyBox = await copy.boundingBox();
    expect(copyBox?.y).toBe(exportBox?.y);
    await copy.hover();
    await expect(page.getByRole('tooltip', { name: 'Copy transcript' })).toBeVisible();

    // Avoid the browser's normal mouse-focus change so the assertion covers only
    // whether native keyboard selection and copying still work after this action.
    await page
      .getByRole('button', { name: 'Copy transcript' })
      .evaluate((button) => (button as HTMLButtonElement).click());
    await expect(page.getByRole('status').filter({ hasText: 'Transcript copied.' })).toHaveText(
      'Transcript copied.',
    );
    const clipboardText = await app.evaluate(({ clipboard }) => clipboard.readText());
    expect(clipboardText).toBe('Invented speaker: invented corrected text');

    // Native select-all here covers rendered page text only. It does not stand in for
    // the dedicated action's full-transcript copy, which reads TranscriptData directly.
    const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
    await page.keyboard.press(`${modifier}+A`);
    const selectedText = await page.evaluate(() => window.getSelection()?.toString() ?? '');
    expect(selectedText).toContain('invented corrected text');
    await page.keyboard.press(`${modifier}+C`);
    const nativeClipboardText = await app.evaluate(({ clipboard }) => clipboard.readText());
    expect(nativeClipboardText).toContain('invented corrected text');

    // Both notices must keep their own status role; dismissal is a native keyboard action.
    const sharedNotice = page.getByRole('status').filter({ hasText: 'The library folder may be' });
    await expect(sharedNotice).toBeVisible();
    const dismiss = sharedNotice.getByRole('button', {
      name: 'Dismiss shared library permissions notice',
    });
    await dismiss.focus();
    await page.keyboard.press('Enter');
    await expect(sharedNotice).toHaveCount(0);
    await page.reload();
    await expect(sharedNotice).toHaveCount(0);
  } finally {
    await app.close();
  }
});
