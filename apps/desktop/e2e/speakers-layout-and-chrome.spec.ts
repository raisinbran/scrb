import { _electron as electron, expect, test, type Locator, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Library } from '@scrb/storage';

const evidenceDir = '/private/tmp/scrb-ui-evidence-20261116';

function testUserData(prefix: string): string {
  const userData = mkdtempSync(join(tmpdir(), prefix));
  writeFileSync(
    join(userData, 'library-location.json'),
    JSON.stringify({ root: join(userData, 'library') }),
  );
  mkdirSync(evidenceDir, { recursive: true });
  return userData;
}

async function openMockApp(userData: string) {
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
  return { app, page };
}

async function inspectSplit(page: Page, width: number) {
  const result = await page.evaluate(() => {
    const split = document.querySelector<HTMLElement>('[data-split]');
    const content = document.querySelector<HTMLElement>('[data-split-content]');
    if (!split || !content) return null;
    const column = split.firstElementChild as HTMLElement;
    const box = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    };
    return {
      viewportWidth: innerWidth,
      pageOverflow: document.documentElement.scrollWidth > innerWidth + 1,
      column: box(column),
      content: box(content),
      columnScroll: column.scrollWidth - column.clientWidth,
      contentScroll: content.scrollWidth - content.clientWidth,
    };
  });
  expect(result).not.toBeNull();
  expect(result!.viewportWidth).toBeLessThanOrEqual(width + 1);
  expect(result!.pageOverflow).toBe(false);
  expect(result!.columnScroll).toBeLessThanOrEqual(1);
  expect(result!.contentScroll).toBeLessThanOrEqual(1);
  expect(result!.content.x).toBeGreaterThan(result!.column.x + result!.column.width - 1);
  return result!;
}

/** Real boxes: heading and first list text share a left edge; list card and detail card share a top. */
async function expectAligned(page: Page, firstListText: Locator) {
  await expect(page.getByRole('heading', { level: 1, name: 'Speakers' })).toBeVisible();
  await expect(firstListText).toBeVisible();
  // Measure in one renderer turn. Separate boundingBox calls can straddle
  // the responsive sidebar's React commit and compare different layouts.
  const result = await firstListText.evaluate((text) => {
    const split = text.closest('[data-split]');
    const column = split?.firstElementChild;
    const heading = column?.querySelector('h1');
    const card = split?.querySelector(
      '[data-testid="speaker-detail"] section, [data-testid="speaker-detail"] [data-testid="speaker-empty"]',
    );
    if (!column || !heading || !card) return null;
    return {
      leftDelta: Math.abs(text.getBoundingClientRect().x - heading.getBoundingClientRect().x),
      topDelta: Math.abs(card.getBoundingClientRect().y - column.getBoundingClientRect().y),
    };
  });
  expect(result).not.toBeNull();
  expect(result!.leftDelta).toBeLessThanOrEqual(1);
  expect(result!.topDelta).toBeLessThanOrEqual(1);
}

async function tooltipBounds(page: Page, label: string) {
  const button = page.getByRole('button', { name: label, exact: true });
  // A bubble opens on pointerenter, which needs a pointer that moves onto the button from outside it.
  // Start from a spot that is on no sidebar control, so a pointer left over the button (or on a
  // control that just remounted) from an earlier step cannot swallow the enter.
  await page.mouse.move(640, 360);
  await button.hover();
  await expect.poll(() => button.evaluate((element) => element.matches(':hover'))).toBe(true);
  const tip = page.locator('[role="tooltip"]').filter({ hasText: new RegExp(`^${label}$`) });
  await expect(tip).toHaveAttribute('data-open', 'true');
  const bounds = await tip.boundingBox();
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  expect(bounds).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.y).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport.width + 1);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height + 1);
  return { button, tip, bounds: bounds!, viewport };
}

async function focusByTab(page: Page, target: Locator) {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  for (let index = 0; index < 80; index++) {
    await page.keyboard.press('Tab');
    if (await target.evaluate((element) => element === document.activeElement)) return;
  }
  throw new Error('The target was not reachable by keyboard Tab');
}

test('Speakers shows its empty state in the list column and fits at 760px', async () => {
  const { app, page } = await openMockApp(testUserData('scrb-speakers-layout-'));
  try {
    await page.getByRole('button', { name: 'Speakers', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Speakers' })).toBeVisible();
    await expect(page.getByText('Profiles appear after your first recording.')).toBeVisible();
    await inspectSplit(page, 1280);
    await expectAligned(page, page.getByText('No voice profiles yet', { exact: true }).first());
    await expect(page.getByText('Voices will appear here')).toBeVisible();
    await page.setViewportSize({ width: 760, height: 720 });
    // The media-query listener updates the sidebar asynchronously after resizing.
    await expect(page.getByRole('button', { name: 'Expand sidebar', exact: true })).toBeDisabled();
    await inspectSplit(page, 760);
    await expectAligned(page, page.getByText('No voice profiles yet', { exact: true }).first());
    await page.screenshot({ path: join(evidenceDir, 'after-speakers-narrow.png') });
  } finally {
    await app.close();
  }
});

for (const width of [900, 720]) {
  test(`keeps populated voice-profile actions inside the detail card at ${width}px`, async () => {
    const userData = testUserData(`scrb-speakers-profile-${width}-`);
    const library = await Library.open({ root: join(userData, 'library') });
    library.voiceProfiles.create({
      modelId: 'invented-test-model',
      embedding: new Float32Array([1, 0]),
      name: 'Invented Profile One',
    });
    library.voiceProfiles.create({
      modelId: 'invented-test-model',
      embedding: new Float32Array([0, 1]),
      name: 'Invented Profile Two',
    });
    await library.close();
    const { app, page } = await openMockApp(userData);
    try {
      await page.setViewportSize({ width, height: 720 });
      await page.getByRole('button', { name: 'Speakers', exact: true }).click();
      await expect(page.getByRole('list', { name: 'Voice profiles' })).toBeVisible();
      await inspectSplit(page, width);
      await page
        .getByRole('list', { name: 'Voice profiles' })
        .getByRole('button', { name: /Invented Profile One/ })
        .click();
      const card = page.getByRole('region', { name: 'Invented Profile One' });
      await expect(card).toBeVisible();
      const cardBounds = await card.boundingBox();
      expect(cardBounds).not.toBeNull();
      for (const name of [
        'Play sample of Invented Profile One',
        'Rename Invented Profile One',
        'Merge Invented Profile One into another voice',
        'Split Invented Profile One into two voices',
        'Delete Invented Profile One',
      ]) {
        const button = card.getByRole('button', { name, exact: true });
        await expect(button).toBeVisible();
        const bounds = await button.boundingBox();
        expect(bounds).not.toBeNull();
        expect(bounds!.x).toBeGreaterThanOrEqual(cardBounds!.x - 1);
        expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(
          cardBounds!.x + cardBounds!.width + 1,
        );
        expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(
          cardBounds!.y + cardBounds!.height + 1,
        );
      }
      await page.screenshot({
        path: join(evidenceDir, `after-speakers-${width}-populated-profile.png`),
      });
    } finally {
      await app.close();
    }
  });
}

test('places Live meters beside the source pickers and Settings Test mic above the switches', async () => {
  const { app, page } = await openMockApp(testUserData('scrb-audio-layout-'));
  try {
    const micPicker = page.getByRole('combobox', { name: 'Microphone', exact: true });
    const meetingPicker = page.getByRole('combobox', { name: 'Meeting app', exact: true });
    const micMeter = page.getByRole('meter', { name: 'Mic level' });
    const meetingMeter = page.getByRole('meter', { name: 'Meeting level' });
    await expect(micPicker).toBeVisible();
    await expect(meetingPicker).toBeVisible();
    await expect(micMeter).toBeVisible();
    await expect(meetingMeter).toBeVisible();
    await expect(page.getByText('Levels', { exact: true })).toBeVisible();

    const [micPickerBox, meetingPickerBox, micMeterBox, meetingMeterBox] = await Promise.all([
      micPicker.boundingBox(),
      meetingPicker.boundingBox(),
      micMeter.boundingBox(),
      meetingMeter.boundingBox(),
    ]);
    expect(micPickerBox).not.toBeNull();
    expect(meetingPickerBox).not.toBeNull();
    expect(micMeterBox).not.toBeNull();
    expect(meetingMeterBox).not.toBeNull();
    const pickersRight = Math.max(
      micPickerBox!.x + micPickerBox!.width,
      meetingPickerBox!.x + meetingPickerBox!.width,
    );
    expect(micMeterBox!.x).toBeGreaterThan(pickersRight);
    expect(meetingMeterBox!.x).toBe(micMeterBox!.x);
    expect(micMeterBox!.y).toBeLessThan(meetingMeterBox!.y);

    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const testMic = page.getByRole('button', { name: 'Test mic', exact: true });
    const micOnlyMeter = page.getByRole('meter', { name: 'Mic level' });
    const firstSwitch = page.getByRole('checkbox', { name: /Echo cancellation/ });
    await expect(testMic).toBeVisible();
    await expect(micOnlyMeter).toBeVisible();
    await expect(firstSwitch).toBeVisible();
    await expect(page.getByRole('meter', { name: 'Meeting level' })).toHaveCount(0);
    const [testMicBox, compactMeterBox, switchBox] = await Promise.all([
      testMic.boundingBox(),
      micOnlyMeter.boundingBox(),
      firstSwitch.boundingBox(),
    ]);
    expect(testMicBox).not.toBeNull();
    expect(compactMeterBox).not.toBeNull();
    expect(switchBox).not.toBeNull();
    expect(testMicBox!.y + testMicBox!.height).toBeLessThan(switchBox!.y + 1);
    expect(Math.abs(compactMeterBox!.y - testMicBox!.y)).toBeLessThanOrEqual(20);
  } finally {
    await app.close();
  }
});

test('the sidebar toggle and every icon stay in the same spot when toggled', async () => {
  const { app, page } = await openMockApp(testUserData('scrb-sidebar-toggle-'));
  try {
    // Whole numbers would hide a small shift, so the boxes are compared to a hundredth of a pixel.
    const spots = () =>
      page
        .getByRole('navigation', { name: 'Main' })
        .locator('button')
        .evaluateAll((buttons) =>
          buttons.map((button) => {
            const box = button.getBoundingClientRect();
            const icon = button.querySelector('svg')!.getBoundingClientRect();
            // The icon's centre, because the Recordings disc turns while something is processing.
            return [
              box.x,
              box.y,
              box.height,
              icon.x + icon.width / 2,
              icon.y + icon.height / 2,
            ].map((value) => value.toFixed(2));
          }),
        );
    const open = await spots();
    expect(open).toHaveLength(7);
    const box = (await page
      .getByRole('button', { name: 'Collapse sidebar', exact: true })
      .boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.getByRole('button', { name: 'Expand sidebar', exact: true })).toBeVisible();
    expect(await spots()).toEqual(open);
    // The pointer has not moved, so a second click there must undo the first.
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.getByRole('button', { name: 'Collapse sidebar', exact: true })).toBeVisible();
    expect(await spots()).toEqual(open);
  } finally {
    await app.close();
  }
});

test('scroll bars show only under the pointer or while a key scrolls, and move nothing', async () => {
  const { app, page } = await openMockApp(testUserData('scrb-scroll-bars-'));
  try {
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    const panel = page.getByRole('region', { name: 'Help chapters' });
    const thumb = () =>
      panel.evaluate(
        (element) => getComputedStyle(element, '::-webkit-scrollbar-thumb').backgroundColor,
      );
    const hidden = 'rgba(0, 0, 0, 0)';
    const top = () => panel.evaluate((element) => element.scrollTop);
    const cardWidth = () =>
      panel
        .locator('section')
        .first()
        .evaluate((card) => card.getBoundingClientRect().width);

    await page.mouse.move(640, 15);
    await expect.poll(thumb).toBe(hidden);
    const width = await cardWidth();
    await panel.hover();
    await expect.poll(thumb).not.toBe(hidden);
    expect(await cardWidth()).toBe(width);
    expect(
      await panel.evaluate((element) => (element as HTMLElement).offsetWidth - element.clientWidth),
    ).toBe(8);
    await page.mouse.move(640, 15);
    await expect.poll(thumb).toBe(hidden);

    // Page Down right after choosing a chapter reads on, and shows the bar for a moment.
    const chapter = page.getByRole('button', { name: '1. Before you start' });
    await focusByTab(page, chapter);
    await expect(panel).not.toHaveAttribute('data-scroll-bar', '');
    // The mark lasts one second, which a slow machine can miss, so the page itself watches for it.
    const bar = await panel.evaluateHandle((element) => {
      const seen = { shown: false };
      new MutationObserver(() => {
        if (element.hasAttribute('data-scroll-bar')) seen.shown = true;
      }).observe(element, { attributeFilter: ['data-scroll-bar'] });
      return seen;
    });
    await page.keyboard.press('PageDown');
    await expect.poll(top).toBeGreaterThan(0);
    await expect.poll(() => bar.evaluate((seen) => seen.shown)).toBe(true);
    await expect(panel).not.toHaveAttribute('data-scroll-bar', '');
    await expect.poll(thumb).toBe(hidden);

    await focusByTab(page, panel);
    const before = await top();
    await page.keyboard.press('PageDown');
    await expect.poll(top).toBeGreaterThan(before);
  } finally {
    await app.close();
  }
});

test('coming back to the window opens no tooltip until the person points or tabs', async () => {
  const { app, page } = await openMockApp(testUserData('scrb-window-return-'));
  try {
    const openTips = page.locator('[role="tooltip"][data-open="true"]');
    const toggle = page.getByRole('button', { name: 'Collapse sidebar', exact: true });
    await focusByTab(page, toggle);
    await expect(openTips).toHaveCount(1);
    // The browser's own sequence on Alt+Tab away and back: the window and its focused control lose
    // focus, then both get it back.
    await page.evaluate(() => {
      const control = document.activeElement as HTMLElement;
      window.dispatchEvent(new FocusEvent('blur'));
      control.blur();
      window.dispatchEvent(new FocusEvent('focus'));
      control.focus();
    });
    await expect(toggle).toBeFocused();
    await expect(openTips).toHaveCount(0);
    await page.mouse.move(640, 360);
    await toggle.hover();
    await expect(openTips).toHaveCount(1);
  } finally {
    await app.close();
  }
});

test('keeps sidebar tooltips visible and information buttons rounded rectangles in both themes', async () => {
  const { app, page } = await openMockApp(testUserData('scrb-button-polish-'));
  try {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const info = page.getByRole('button', { name: /Terms are saved but not used/ });
    // Open, Settings and Help show their labels; icons only, they show tooltips.
    await page.getByRole('button', { name: 'Collapse sidebar', exact: true }).click();

    for (const theme of ['Light', 'Dark']) {
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await page.getByRole('radio', { name: theme, exact: true }).check();
      await expect
        .poll(() => page.evaluate(() => document.documentElement.dataset['theme']))
        .toBe(theme.toLowerCase());

      const selectedButton = page.getByRole('button', { name: 'Settings', exact: true });
      await expect(selectedButton).toHaveAttribute('aria-current', 'page');
      const selected = await tooltipBounds(page, 'Settings');
      const selectedStyle = await selected.button.evaluate((element) => {
        const style = getComputedStyle(element);
        return {
          background: style.backgroundColor,
          shadow: style.boxShadow,
          underline: style.textDecorationLine,
          borderBottom: style.borderBottomWidth,
        };
      });
      const selectedToken = await page.evaluate(() => {
        const probe = document.createElement('div');
        probe.style.background = 'var(--color-surface-selected)';
        document.body.append(probe);
        const color = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return color;
      });
      expect(selectedStyle.background).toBe(selectedToken);
      expect(selectedStyle.shadow).toBe('none');
      expect(selectedStyle.underline).toBe('none');
      expect(selectedStyle.borderBottom).toBe('0px');
      await expect(selected.button).not.toHaveAttribute('title');
      const settingsBox = (await selected.button.boundingBox())!;
      expect(selected.bounds.x).toBeGreaterThanOrEqual(settingsBox.x + settingsBox.width);
      await expect(selected.tip).toHaveAttribute('data-side', 'right');
      await page.screenshot({
        path: join(evidenceDir, `after-settings-hover-${theme.toLowerCase()}.png`),
      });

      const unselected = await tooltipBounds(page, 'Help');
      const unselectedStyle = await unselected.button.evaluate((element) => {
        const style = getComputedStyle(element);
        return {
          background: style.backgroundColor,
          shadow: style.boxShadow,
          underline: style.textDecorationLine,
          borderBottom: style.borderBottomWidth,
        };
      });
      const hoverToken = await page.evaluate(() => {
        const probe = document.createElement('div');
        probe.style.background = 'var(--color-surface-hover)';
        document.body.append(probe);
        const color = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return color;
      });
      // Reposition after the tooltip layout settles so the pointer remains over the button in both
      // Windows and macOS Chromium runs.
      await unselected.button.hover();
      await expect
        .poll(() =>
          unselected.button.evaluate((element) => ({
            hovered: element.matches(':hover'),
            background: getComputedStyle(element).backgroundColor,
          })),
        )
        .toEqual({ hovered: true, background: hoverToken });
      expect(unselectedStyle.shadow).toBe('none');
      expect(unselectedStyle.underline).toBe('none');
      expect(unselectedStyle.borderBottom).toBe('0px');
      await expect(unselected.button).not.toHaveAttribute('title');
      await page.screenshot({
        path: join(evidenceDir, `after-help-hover-${theme.toLowerCase()}.png`),
      });

      await page.getByRole('button', { name: 'Vocabulary', exact: true }).click();
      await expect(info).toBeVisible();
      const infoStyle = await info.evaluate((element) => {
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        // Whole pixels, as the browser paints and hit-tests them.
        const corner = document.elementFromPoint(
          Math.round(rect.left) + 0.5,
          Math.round(rect.top) + 0.5,
        );
        return {
          width: rect.width,
          height: rect.height,
          radius: style.borderRadius,
          borderWidth: style.borderWidth,
          background: style.backgroundColor,
          cornerHitsButton: corner === element || element.contains(corner),
        };
      });
      expect(infoStyle.width).toBe(30);
      expect(infoStyle.height).toBe(30);
      expect(infoStyle.radius).toBe('6px');
      expect(infoStyle.borderWidth).toBe('0px');
      expect(infoStyle.cornerHitsButton).toBe(false);
      // Park the pointer elsewhere first so entering the button always raises a fresh pointer
      // event, even when layout changes left the pointer already resting over it. The parking
      // spot is inside the page (not the top-left corner, which on Windows is the title-bar
      // drag area that does not report pointer events), and the whole move-and-hover is retried
      // until the page reports the hover, because one lost pointer event is not a product fault.
      await expect
        .poll(
          async () => {
            await page.mouse.move(40, 400);
            await info.hover();
            return info.evaluate((element) => element.matches(':hover'));
          },
          { timeout: 15_000 },
        )
        .toBe(true);
      const infoHover = await info.evaluate((element) => getComputedStyle(element).backgroundColor);
      expect(infoHover).toBe(hoverToken);
      const openTip = page.locator('[role="tooltip"][data-open="true"]');
      await expect(openTip).toHaveCount(1);
      const tipColors = await openTip.evaluate((node) => {
        const tip = getComputedStyle(node);
        const sample = document.createElement('span');
        sample.style.backgroundColor = 'var(--color-surface-raised)';
        sample.style.color = 'var(--color-text)';
        document.body.append(sample);
        const tokens = getComputedStyle(sample);
        const result = {
          // The bubble has no border: its pointer is part of the same fill, with one shadow around both.
          actual: [tip.backgroundColor, tip.color],
          expected: [tokens.backgroundColor, tokens.color],
        };
        sample.remove();
        return result;
      });
      expect(tipColors.actual).toEqual(tipColors.expected);
      await page.screenshot({
        path: join(evidenceDir, `after-info-hover-${theme.toLowerCase()}.png`),
      });

      await focusByTab(page, info);
      const infoFocusStyle = await info.evaluate((element) => {
        const style = getComputedStyle(element);
        return {
          outlineStyle: style.outlineStyle,
          boxShadow: style.boxShadow,
          borderRadius: style.borderRadius,
        };
      });
      expect(infoFocusStyle.outlineStyle).toBe('none');
      expect(infoFocusStyle.boxShadow).not.toBe('none');
      expect(infoFocusStyle.borderRadius).toBe('6px');
      await expect(page.locator('[role="tooltip"][data-open="true"]')).toHaveCount(1);
      await page.screenshot({
        path: join(evidenceDir, `after-info-keyboard-focus-${theme.toLowerCase()}.png`),
      });

      await focusByTab(page, selectedButton);
      const focusStyle = await selectedButton.evaluate((element) => {
        const style = getComputedStyle(element);
        return {
          outlineStyle: style.outlineStyle,
          outlineWidth: style.outlineWidth,
          outlineOffset: style.outlineOffset,
        };
      });
      expect(focusStyle).toEqual({
        outlineStyle: 'solid',
        outlineWidth: '2px',
        outlineOffset: '2px',
      });
      await expect(
        page.locator('[role="tooltip"]').filter({ hasText: 'Settings' }),
      ).toHaveAttribute('data-open', 'true');

      // Suppressing pointer-only outlines must not obscure keyboard focus on either selector.
      for (const target of [
        unselected.button,
        page.getByRole('button', { name: 'Live', exact: true }),
      ]) {
        await focusByTab(page, target);
        await expect(target).toBeFocused();
        const keyboardFocus = await target.evaluate((element) => {
          const style = getComputedStyle(element);
          return {
            focusVisible: element.matches(':focus-visible'),
            outlineStyle: style.outlineStyle,
            outlineWidth: style.outlineWidth,
            outlineOffset: style.outlineOffset,
          };
        });
        expect(keyboardFocus).toEqual({
          focusVisible: true,
          outlineStyle: 'solid',
          outlineWidth: '2px',
          outlineOffset: '2px',
        });
      }
    }

    await page.getByRole('button', { name: 'Live', exact: true }).click();
    await page.keyboard.press('Control+Shift+Alt+D');
    await page.locator('[data-trigger="start"]').click();
    await page.keyboard.press('Control+Shift+Alt+D');
    const textStyles = page.getByRole('button', { name: 'Text styles', exact: true });
    await expect(textStyles).toBeVisible();
    const textStyleShape = await textStyles.evaluate((element) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      // The button can sit at a fraction of a pixel; the browser paints and hit-tests it on whole ones.
      const corner = document.elementFromPoint(
        Math.round(rect.left) + 0.5,
        Math.round(rect.top) + 0.5,
      );
      return {
        width: rect.width,
        height: rect.height,
        radius: style.borderRadius,
        borderWidth: style.borderWidth,
        cornerHitsButton: corner === element || element.contains(corner),
      };
    });
    expect(textStyleShape).toEqual({
      width: 30,
      height: 30,
      radius: '6px',
      borderWidth: '0px',
      cornerHitsButton: false,
    });
  } finally {
    await app.close();
  }
});
