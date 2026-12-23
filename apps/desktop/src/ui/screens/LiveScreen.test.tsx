import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TranscriptSegment } from '@scrb/contracts';
import { forgetSources } from '../lib/sources-cache.ts';
import { BackendProvider } from '../lib/backend-context.tsx';
import { createHybridBackend } from '../lib/hybrid-backend.ts';
import { MockBackend } from '../mocks/index.ts';
import { DEV_TRIGGERS } from '../mocks/dev-triggers.ts';
import { LiveScreen } from './LiveScreen.tsx';
import { resetTranscriptDensity } from '../lib/transcript-density.ts';
import { clearTranscriptViews } from './live/transcript-view-memory.ts';

let backend: MockBackend;

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const trigger = (id: string) => {
  act(() => DEV_TRIGGERS.find((item) => item.id === id)?.run(backend));
  return advance(0);
};
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const transcript = () => screen.getByTestId('transcript');
const words = () => [...document.querySelectorAll<HTMLElement>('[data-word-id]')];
const selected = () => [...document.querySelectorAll('[data-selected]')].map((w) => w.textContent);

async function renderLive() {
  render(
    <BackendProvider backend={backend}>
      <LiveScreen />
    </BackendProvider>,
  );
  await advance(0);
}

async function startMeeting(seconds = 3) {
  await renderLive();
  fireEvent.click(button('Start'));
  await advance(seconds * 1000);
}

function clickWord(word: HTMLElement) {
  fireEvent.mouseDown(word, { detail: 1 });
  fireEvent.mouseUp(word, { detail: 1 });
}

function dragAcross(from: HTMLElement, to: HTMLElement) {
  fireEvent.mouseDown(from, { clientX: 0, clientY: 0 });
  fireEvent.mouseMove(to, { clientX: 40, clientY: 0 });
  fireEvent.mouseUp(to, { clientX: 40, clientY: 0 });
}

describe('LiveScreen', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
    backend = new MockBackend();
  });

  afterEach(() => {
    cleanup();
    backend.dispose();
    clearTranscriptViews();
    window.localStorage.removeItem('scribe.transcriptDensity');
    resetTranscriptDensity();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  describe('card spacing', () => {
    it('has one notice stack in the transcript card, so a recording warning and a transcript notice cannot overlap', async () => {
      await startMeeting();
      await trigger('low-disk');
      const frame = document.querySelector('[class*="frame"]') as HTMLElement;
      const slots = frame.querySelectorAll('[class*="alertsSlot"]');
      expect(slots).toHaveLength(1);
      expect(slots[0]?.querySelectorAll('[class*="alerts"]').length).toBeGreaterThan(0);
      expect(frame.querySelector('[class*="layer"]')).toBeNull();
      expect(within(frame).getByRole('alert').textContent).toContain('disk');
    });

    it('shows the stopped notice in the same in-card stack, never in a second slot above the toolbar', async () => {
      await startMeeting();
      fireEvent.click(button('Stop'));
      await advance(1000);
      const notice = screen.getByText(/Recording stopped/);
      const frame = document.querySelector('[class*="frame"]') as HTMLElement;
      expect(frame.contains(notice)).toBe(true);
      expect(document.querySelectorAll('[class*="alertsSlot"]')).toHaveLength(1);
    });

    it('stacks a recording warning and the stopped notice together without a second layer', async () => {
      await startMeeting();
      await trigger('low-disk');
      fireEvent.click(button('Stop'));
      await advance(1000);
      const frame = document.querySelector('[class*="frame"]') as HTMLElement;
      expect(frame.querySelectorAll('[class*="alertsSlot"]')).toHaveLength(1);
      expect(frame.querySelector('[class*="layer"]')).toBeNull();
      expect(within(frame).getByText(/Recording stopped/)).toBeTruthy();
    });

    it('shows a recording warning and a stopped-transcription notice at once in the one in-card stack', async () => {
      await startMeeting();
      await trigger('permission-lost');
      await trigger('transcription-failed');
      const frame = document.querySelector('[class*="frame"]') as HTMLElement;
      const slots = frame.querySelectorAll('[class*="alertsSlot"]');
      expect(slots).toHaveLength(1);
      const alerts = within(slots[0] as HTMLElement).getAllByRole('alert');
      expect(alerts.length).toBeGreaterThanOrEqual(2);
      expect(new Set(alerts.map((alert) => alert.parentElement)).size).toBe(1);
    });

    it('keeps the notice slot inside the transcript card, so it adds no card gap and covers no toolbar button', async () => {
      await startMeeting();
      const slot = document.querySelector('[class*="alertsSlot"]') as HTMLElement;
      expect(slot.parentElement?.className).toContain('frame');
    });

    it('needs no negative margin overrides to hold the standard card gap', () => {
      const css = readFileSync(join(__dirname, 'LiveScreen.module.css'), 'utf8');
      expect(css).not.toMatch(/margin-block-(start|end):\s*calc\(-1/);
    });
  });

  describe('transcript density', () => {
    const canvas = () => document.querySelector('[data-density]') as HTMLElement;

    it('starts Default and switches to Compact and back with one button', async () => {
      await startMeeting();
      expect(canvas().dataset['density']).toBe('default');
      fireEvent.click(button('Transcript density'));
      expect(canvas().dataset['density']).toBe('compact');
      expect(button('Transcript density').getAttribute('aria-pressed')).toBe('true');
      fireEvent.click(button('Transcript density'));
      expect(canvas().dataset['density']).toBe('default');
    });

    it('remembers Compact for the next transcript view', async () => {
      await startMeeting();
      fireEvent.click(button('Transcript density'));
      cleanup();
      await renderLive();
      await advance(100);
      expect(canvas().dataset['density']).toBe('compact');
    });
  });

  describe('source pickers while recording', () => {
    it.each(['darwin', 'win32'])('stay usable while recording on %s', async (platform) => {
      document.documentElement.dataset['platform'] = platform;
      try {
        await startMeeting();
        expect((screen.getByLabelText('Microphone') as HTMLSelectElement).disabled).toBe(false);
        expect((screen.getByLabelText('Meeting app') as HTMLSelectElement).disabled).toBe(false);
      } finally {
        delete document.documentElement.dataset['platform'];
      }
    });
  });

  describe('recording controls', () => {
    it('moves through idle, recording, paused and stopped', async () => {
      await renderLive();
      expect(screen.getByText('Not recording')).toBeTruthy();

      fireEvent.click(button('Start'));
      await advance(2000);
      expect(screen.getByText('00:02')).toBeTruthy();

      fireEvent.click(button('Pause'));
      await advance(3000);
      expect(screen.getByText('Paused')).toBeTruthy();
      expect(screen.getByText('00:02')).toBeTruthy();

      fireEvent.click(button('Resume'));
      await advance(1000);
      expect(screen.getByText('00:03')).toBeTruthy();

      fireEvent.click(button('Stop'));
      await advance(0);
      expect(button('Start')).toBeTruthy();
      expect(screen.getByText(/final pass is running/)).toBeTruthy();
      expect(words().length).toBeGreaterThan(0);
    });

    it('shows why a start was refused', async () => {
      await renderLive();
      await trigger('start-denied');
      fireEvent.click(button('Start'));
      await advance(0);
      expect(screen.getByRole('alert').textContent).toContain('permission');
      expect(button('Start')).toBeTruthy();
    });

    it('has keyboard shortcuts for start, pause and stop', async () => {
      await renderLive();
      fireEvent.keyDown(window, { key: 'S', ctrlKey: true, shiftKey: true });
      await advance(1000);
      expect(button('Pause')).toBeTruthy();
      fireEvent.keyDown(window, { key: 'P', metaKey: true, shiftKey: true });
      await advance(0);
      expect(button('Resume')).toBeTruthy();
      fireEvent.keyDown(window, { key: 'S', ctrlKey: true, shiftKey: true });
      await advance(0);
      expect(button('Start')).toBeTruthy();
    });
  });

  describe('sources', () => {
    it('holds the pickers in place but hidden until the device lists arrive', async () => {
      forgetSources();
      const real = backend.call.bind(backend) as (name: string, ...args: unknown[]) => unknown;
      let release!: () => void;
      const gate = new Promise<void>((done) => (release = done));
      vi.spyOn(backend, 'call').mockImplementation(((name: string, ...args: unknown[]) =>
        name === 'listInputDevices'
          ? gate.then(() => real(name, ...args))
          : real(name, ...args)) as never);
      await renderLive();
      expect(screen.getByLabelText('Microphone')).toBeTruthy();
      expect(document.querySelector('[class*="pickersPending"]')).not.toBeNull();
      release();
      await advance(0);
      expect(document.querySelector('[class*="pickersPending"]')).toBeNull();
    });

    it('restores the saved sources and always offers the fallback', async () => {
      await renderLive();
      const app = screen.getByLabelText<HTMLSelectElement>('Meeting app');
      expect(app.value).toBe('app-teams');
      expect(within(app).getByText('Whole computer audio')).toBeTruthy();
      expect(screen.getByLabelText<HTMLSelectElement>('Microphone').value).toBe('');
    });

    it('offers the fallback when the chosen app is not running', async () => {
      await renderLive();
      const app = screen.getByLabelText<HTMLSelectElement>('Meeting app');
      fireEvent.change(app, { target: { value: 'app-zoom' } });
      await advance(0);
      const note = button('This app isn’t running.');
      expect(note.closest('[data-note="warning"]')?.contains(app)).toBe(true);
      fireEvent.pointerEnter(note.parentElement!);
      fireEvent.click(button('Use Whole computer audio'));
      await advance(0);
      expect(app.value).toBe('whole-computer');
      expect((await backend.call('getSettings')).audio.meetingAppId).toBe('whole-computer');
    });

    it('shows the Bluetooth quality note as information, not a warning', async () => {
      await renderLive();
      fireEvent.change(screen.getByLabelText('Microphone'), { target: { value: 'mic-bt' } });
      await advance(0);
      const note = button('Hands-free Bluetooth lowers the audio quality.');
      expect(note.getAttribute('data-tone')).toBe('info');
    });

    it('keeps the pickers enabled while recording and applies a change', async () => {
      await startMeeting();
      const mic = screen.getByLabelText<HTMLSelectElement>('Microphone');
      expect(mic.disabled).toBe(false);
      fireEvent.change(mic, { target: { value: 'mic-usb' } });
      expect(mic.disabled).toBe(true);
      expect(screen.getByText('Switching…')).toBeTruthy();
      await advance(0);
      expect(mic.disabled).toBe(false);
      expect(mic.value).toBe('mic-usb');
      expect((await backend.call('getSettings')).audio.micDeviceId).toBe('mic-usb');
    });

    it('reverts the picker and shows the reason when the switch is refused', async () => {
      await startMeeting();
      const app = screen.getByLabelText<HTMLSelectElement>('Meeting app');
      fireEvent.change(app, { target: { value: 'app-zoom' } });
      await advance(0);
      expect(screen.getByText(/not playing audio yet/)).toBeTruthy();
      expect(app.value).toBe('app-teams');
      expect(app.disabled).toBe(false);
    });

    it('warns that browser capture takes every tab', async () => {
      await renderLive();
      fireEvent.change(screen.getByLabelText('Meeting app'), { target: { value: 'app-browser' } });
      await advance(0);
      expect(screen.getByText(/including other tabs/)).toBeTruthy();
    });

    it('offers a new device, then switches to it', async () => {
      await startMeeting();
      await trigger('device-changed');
      fireEvent.click(button('Use USB Conference Headset'));
      await advance(0);
      expect(screen.getByLabelText<HTMLSelectElement>('Microphone').value).toBe('mic-usb');
      expect(screen.queryByText(/was connected/)).toBeNull();
    });

    it('lets the device notice be closed, and fades it away by itself', async () => {
      await startMeeting();
      await trigger('mic-removed');
      fireEvent.click(button('Dismiss'));
      expect(screen.queryByText(/Using Built-in Microphone/)).toBeNull();
      await trigger('mic-removed');
      expect(screen.getByText(/Using Built-in Microphone/)).toBeTruthy();
      await advance(8_100);
      expect(screen.queryByText(/Using Built-in Microphone/)).toBeNull();
    });

    it('collapses five source switches into one closable notice and restarts its quiet timer', async () => {
      await startMeeting();
      const switchWarning = (track: 'microphone' | 'meeting', atMs: number) => ({
        kind: 'deviceChanged' as const,
        track,
        message:
          track === 'microphone'
            ? 'Switched the microphone. About a second of audio may be missing.'
            : 'Switched the meeting app. About a second of audio may be missing.',
        atMs,
      });
      const initialSwitch = switchWarning('microphone', 5000);
      const switchesAfterDismissal = [
        switchWarning('microphone', 9000),
        switchWarning('meeting', 13_000),
        switchWarning('microphone', 17_000),
        switchWarning('meeting', 21_000),
        switchWarning('microphone', 25_000),
      ];
      const emitSwitches = (warnings: ReturnType<typeof switchWarning>[]) =>
        act(() =>
          backend.emit('recordingHealth', {
            level: 'warning',
            diskFreeBytes: 180_000_000_000,
            warnings,
          }),
        );

      emitSwitches([initialSwitch]);
      const notice = screen.getByText(/^Switched the microphone/);
      expect(notice.textContent).not.toMatch(/Device changed|This affects|Check which/);
      fireEvent.click(button('Dismiss'));
      expect(screen.queryByText(/^Switched the microphone/)).toBeNull();
      expect(screen.queryByText('Sources switched 1 time.')).toBeNull();
      emitSwitches([initialSwitch, ...switchesAfterDismissal]);
      expect(screen.getAllByText(/^Switched sources 5 times/)).toHaveLength(1);
      expect(screen.getByText('Sources switched 5 times.')).toBeTruthy();
      await advance(7_000);
      emitSwitches([initialSwitch, ...switchesAfterDismissal, switchWarning('meeting', 29_000)]);
      expect(screen.getAllByText(/^Switched sources 6 times/)).toHaveLength(1);
      await advance(7_999);
      expect(screen.getByText(/^Switched sources 6 times/)).toBeTruthy();
      await advance(1);
      expect(screen.queryByText(/^Switched sources/)).toBeNull();
    });

    it('names both sources when each changes once within the notice window', async () => {
      await startMeeting();
      act(() =>
        backend.emit('recordingHealth', {
          level: 'warning',
          diskFreeBytes: 180_000_000_000,
          warnings: [
            {
              kind: 'deviceChanged',
              track: 'microphone',
              message: 'Switched the microphone. About a second of audio may be missing.',
              atMs: 5000,
            },
            {
              kind: 'deviceChanged',
              track: 'meeting',
              message: 'Switched the meeting app. About a second of audio may be missing.',
              atMs: 6000,
            },
          ],
        }),
      );
      expect(
        screen.getByText(
          'Switched the microphone and meeting app. Each switch may lose about a second of audio.',
        ),
      ).toBeTruthy();
      expect(screen.getAllByText(/^Switched/)).toHaveLength(1);
    });

    it('keeps audio warnings track-specific and preserves critical causes and corrective guidance', async () => {
      await startMeeting();
      act(() =>
        backend.emit('recordingHealth', {
          level: 'warning',
          diskFreeBytes: 180_000_000_000,
          warnings: [
            {
              kind: 'micSilent',
              track: 'microphone',
              message: 'No sound from your microphone.',
              atMs: 1000,
            },
            {
              kind: 'audioMissing',
              track: 'microphone',
              message: 'The microphone track stopped. Reconnecting.',
              atMs: 1500,
            },
            {
              kind: 'audioMissing',
              track: 'meeting',
              message: 'The meeting track stopped. Reconnecting.',
              atMs: 2000,
            },
          ],
        }),
      );
      expect(screen.getByText('Microphone is silent.')).toBeTruthy();
      expect(screen.getByText('Microphone audio is missing.')).toBeTruthy();
      expect(screen.getByText('Meeting audio is missing.')).toBeTruthy();
      expect(screen.queryByText(/No sound from your microphone/)).toBeNull();

      act(() =>
        backend.emit('recordingHealth', {
          level: 'warning',
          diskFreeBytes: 180_000_000_000,
          warnings: [
            {
              kind: 'audioMissing',
              track: 'meeting',
              message:
                'The meeting app is playing sound but the meeting track is silent. Stop, then pick Whole computer audio.',
              atMs: 3000,
            },
          ],
        }),
      );
      expect(screen.getByRole('alert').textContent).toContain(
        'Stop, then pick Whole computer audio.',
      );
      expect(screen.queryByText('Meeting audio is missing.')).toBeNull();

      act(() =>
        backend.emit('recordingHealth', {
          level: 'failed',
          diskFreeBytes: 180_000_000_000,
          warnings: [
            {
              kind: 'audioMissing',
              track: 'microphone',
              message: 'The microphone track is not being saved.',
              atMs: 4000,
            },
          ],
        }),
      );
      const criticalWarning = screen.getByRole('alert').textContent ?? '';
      expect(criticalWarning).toContain('The microphone track is not being saved.');
      expect(criticalWarning).toContain('This affects the microphone.');
      expect(criticalWarning).not.toContain('Check that the meeting app');
      expect(criticalWarning).not.toContain('Recording has failed.');
    });

    it('keeps a notice that offers an action, and the start-up fallback warning, until closed', async () => {
      await startMeeting();
      await trigger('device-changed');
      act(() =>
        backend.emit('recordingHealth', {
          level: 'warning',
          diskFreeBytes: 180_000_000_000,
          warnings: [
            {
              kind: 'deviceChanged',
              track: 'microphone',
              message:
                'The chosen microphone is not connected, so the system default is recording.',
              atMs: 0,
            },
          ],
        }),
      );
      await advance(20_000);
      expect(screen.getByRole('button', { name: 'Use USB Conference Headset' })).toBeTruthy();
      expect(screen.getByText(/chosen microphone is not connected/)).toBeTruthy();
    });

    it('says which device took over from a removed one', async () => {
      await startMeeting();
      await trigger('mic-removed');
      expect(screen.getByText(/Using Built-in Microphone/)).toBeTruthy();
    });
  });

  describe('after Stop', () => {
    const notice = () => screen.getByText(/^Recording stopped\./).textContent;

    it('follows the final pass instead of claiming it still runs', async () => {
      await startMeeting();
      fireEvent.click(button('Stop'));
      await advance(0);
      expect(notice()).toContain('final pass is running');
      await trigger('finish-final-pass');
      // A final transcript needs no notice, and the old "ready" message is gone for good.
      expect(screen.queryByText(/^Recording stopped\./)).toBeNull();
      expect(screen.queryByText(/final transcript is ready/)).toBeNull();
    });

    it('can be dismissed with an X', async () => {
      await startMeeting();
      fireEvent.click(button('Stop'));
      await advance(0);
      expect(notice()).toContain('final pass is running');
      fireEvent.click(button('Dismiss'));
      expect(screen.queryByText(/^Recording stopped\./)).toBeNull();
    });

    it('says when the transcript could not be finished', async () => {
      await startMeeting();
      const meetingId = (await backend.call('getRecordingSnapshot')).state.meetingId as string;
      fireEvent.click(button('Stop'));
      await advance(0);
      const item = (await backend.call('listMeetings', {})).find((m) => m.id === meetingId);
      act(() =>
        backend.emit('meetingChanged', {
          ...(item as NonNullable<typeof item>),
          status: 'transcriptionFailed',
        }),
      );
      expect(notice()).toContain('audio is saved');
    });
  });

  it('writes levels without re-rendering', async () => {
    await startMeeting();
    const [mic] = screen.getAllByRole('meter');
    act(() => backend.emit('levelMeter', { micDb: -30, meetingDb: -12 }));
    expect((mic as HTMLElement).style.getPropertyValue('--level')).toBe('0.5');
    expect(mic?.getAttribute('aria-valuenow')).toBe('-30');
  });

  it('ignores levels while paused or stopped and resumes only when recording', async () => {
    await startMeeting();
    const [mic, meeting] = screen.getAllByRole('meter');
    act(() => backend.emit('levelMeter', { micDb: -24, meetingDb: -12 }));
    expect(mic?.getAttribute('aria-valuenow')).toBe('-24');
    expect(meeting?.getAttribute('aria-valuenow')).toBe('-12');

    fireEvent.click(button('Pause'));
    await advance(0);
    act(() => backend.emit('levelMeter', { micDb: -6, meetingDb: -3 }));
    expect(mic?.getAttribute('aria-valuenow')).toBe('-100');
    expect(meeting?.getAttribute('aria-valuenow')).toBe('-100');

    fireEvent.click(button('Resume'));
    await advance(0);
    act(() => backend.emit('levelMeter', { micDb: -30, meetingDb: -18 }));
    expect(mic?.getAttribute('aria-valuenow')).toBe('-30');
    expect(meeting?.getAttribute('aria-valuenow')).toBe('-18');

    fireEvent.click(button('Stop'));
    await advance(0);
    act(() => backend.emit('levelMeter', { micDb: -9, meetingDb: -9 }));
    expect(mic?.getAttribute('aria-valuenow')).toBe('-100');
    expect(meeting?.getAttribute('aria-valuenow')).toBe('-100');
  });

  it('clears both meter fills after Stop', async () => {
    await startMeeting();
    const [mic, meeting] = screen.getAllByRole('meter');
    act(() => backend.emit('levelMeter', { micDb: -24, meetingDb: -12 }));
    expect((mic as HTMLElement).style.getPropertyValue('--level')).toBe('0.6');
    expect((meeting as HTMLElement).style.getPropertyValue('--level')).toBe('0.8');

    fireEvent.click(button('Stop'));
    await advance(0);
    expect((mic as HTMLElement).style.getPropertyValue('--level')).toBe('0');
    expect((meeting as HTMLElement).style.getPropertyValue('--level')).toBe('0');
    expect(mic?.getAttribute('aria-valuenow')).toBe('-100');
    expect(meeting?.getAttribute('aria-valuenow')).toBe('-100');
  });

  describe('recording dot and timer tooltips', () => {
    const tipAfterFocus = (element: HTMLElement) => {
      fireEvent.keyDown(window, { key: 'Tab' });
      fireEvent.focus(element);
      return screen.getByRole('tooltip').textContent;
    };

    it('explain the dot by keyboard focus, naming transcription only when it runs', async () => {
      const real = new MockBackend();
      try {
        render(
          <BackendProvider backend={createHybridBackend(real, backend)}>
            <LiveScreen />
          </BackendProvider>,
        );
        await advance(0);
        fireEvent.click(button('Start'));
        await advance(0);
        act(() => real.emit('transcriptionLag', { status: 'off', lagMs: 0 }));
        const dot = screen.getByRole('img', { name: 'Recording in progress' });
        expect(dot.tabIndex).toBe(0);
        expect(tipAfterFocus(dot)).toBe('Recording in progress');
        fireEvent.blur(dot);

        act(() => real.emit('transcriptionLag', { status: 'ok', lagMs: 0 }));
        const live = screen.getByRole('img', { name: 'Recording and transcription in progress' });
        expect(tipAfterFocus(live)).toBe('Recording and transcription in progress');
      } finally {
        real.dispose();
      }
    });

    it('name the elapsed timer', async () => {
      await startMeeting();
      expect(tipAfterFocus(screen.getByText('00:03'))).toBe('Elapsed recording time');
    });

    it('fade the dot only while recording, and never with reduced motion', () => {
      const css = readFileSync(
        join(__dirname, '..', 'components', 'RecordingDot.module.css'),
        'utf8',
      );
      expect(css).toMatch(/\.pulse \{[^}]*animation: recording-fade/);
      expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.pulse \{\s*animation: none/);
    });
  });

  describe('fixed layout', () => {
    it('gives the pickers fixed widths and keeps notes inside the boxes', async () => {
      const css = readFileSync(join(__dirname, 'LiveScreen.module.css'), 'utf8');
      const rule = (name: string) => css.match(new RegExp(`\\.${name} \\{([^}]*)\\}`))?.[1] ?? '';
      expect(rule('appPicker')).toMatch(/width: \d+px/);
      expect(rule('micPicker')).toMatch(/width: \d+px/);
      expect(rule('picker')).toMatch(/flex: none/);
      expect(rule('pickersRoom')).toMatch(/flex: 0 1 calc\(260px \* 2/);
      expect(rule('meter')).toMatch(/width: \d+px/);
      expect(rule('meterLabel')).toMatch(/width: \d+ch/);
      expect(rule('levels')).toMatch(/flex: none/);
      // Levels to Mic and Mic to Meeting use the one gap.
      expect(rule('levels')).toMatch(/gap: var\(--meter-gap\)/);
      expect(rule('meters')).toMatch(/gap: var\(--meter-gap\)/);
      expect(rule('sources')).toMatch(/padding-block: var\(--space-4\)/);
    });

    it('adds nothing under a picker when a note shows', async () => {
      await renderLive();
      const app = screen.getByLabelText('Meeting app');
      const picker = app.closest('[class*="appPicker"]')!;
      expect(picker.children).toHaveLength(2);
      fireEvent.change(app, { target: { value: 'app-zoom' } });
      await advance(0);
      expect(button('This app isn’t running.')).toBeTruthy();
      expect(picker.children).toHaveLength(2);
    });
  });

  describe('warnings', () => {
    it('shows real live and failed transcript states', async () => {
      const real = new MockBackend();
      try {
        render(
          <BackendProvider backend={createHybridBackend(real, backend)}>
            <LiveScreen />
          </BackendProvider>,
        );
        await advance(0);
        fireEvent.click(button('Start'));
        await advance(0);
        expect(button('Pause')).toBeTruthy();

        act(() => real.emit('transcriptionLag', { status: 'ok', lagMs: 0 }));
        expect(screen.queryByRole('alert')).toBeNull();

        act(() => real.emit('transcriptionLag', { status: 'failed', lagMs: 0 }));
        expect(screen.getByRole('alert').textContent).toContain('Live transcription stopped');
      } finally {
        real.dispose();
      }
    });

    it.each([
      ['low-disk', 'Low disk'],
      ['permission-lost', 'Permission lost'],
    ])('shows %s as a banner', async (id, title) => {
      await startMeeting();
      await trigger(id);
      expect(screen.getByRole('alert').textContent).toContain(title);
      expect(screen.getByRole('alert').textContent).toMatch(/Check|Allow|Free up/);
    });

    it.each([
      ['mic-silent', 'Microphone is silent.'],
      ['audio-missing', 'Meeting audio is missing.'],
    ])('shows recurring %s inline', async (id, note) => {
      await startMeeting();
      await trigger(id);
      expect(screen.getByText(note)).toBeTruthy();
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('keeps a transcription failure apart from recording health', async () => {
      await startMeeting();
      await trigger('transcription-failed');
      const alerts = screen.getAllByRole('alert');
      expect(alerts).toHaveLength(1);
      expect(alerts[0]?.textContent).toContain('Live transcription stopped');
      expect(alerts[0]?.textContent).not.toMatch(/recorded|nothing is lost/);
    });

    it('shows nothing about recording or transcript when idle or healthy', async () => {
      render(
        <BackendProvider backend={backend}>
          <LiveScreen />
        </BackendProvider>,
      );
      await advance(0);
      expect(screen.queryByText(/Recording: |Transcript: /)).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('keeps both banners truthful when recording and transcription fail together', async () => {
      await startMeeting();
      await trigger('permission-lost');
      act(() =>
        backend.emit('recordingHealth', {
          level: 'failed',
          warnings: [
            {
              kind: 'audioMissing',
              track: 'microphone',
              message: 'The microphone track is not being saved.',
              atMs: 1000,
            },
          ],
          diskFreeBytes: 1e9,
        }),
      );
      await trigger('transcription-failed');
      const text = screen.getAllByRole('alert').map((alert) => alert.textContent ?? '');
      expect(text.some((t) => t.includes('microphone track is not being saved'))).toBe(true);
      expect(screen.queryByText('Meeting audio is missing.')).toBeNull();
      const transcript = text.find((t) => t.includes('Live transcription stopped')) ?? '';
      expect(transcript).not.toMatch(/recorded|nothing is lost|not affected/);
    });

    it('says what is wrong when transcription restarts', async () => {
      await startMeeting();
      await trigger('transcription-restarting');
      expect(screen.getByText(/Live transcription is restarting/)).toBeTruthy();
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('says "Catching up" only once the delay has reached 10 seconds', async () => {
      await startMeeting();
      await trigger('lagging');
      expect(screen.getByText(/Transcript is catching up/)).toBeTruthy();
      act(() => backend.emit('transcriptionLag', { status: 'lagging', lagMs: 9_000 }));
      // A dip below the line does not blink the notice off; it goes after the hold time.
      expect(screen.getByText(/Transcript is catching up/)).toBeTruthy();
      await advance(7_000);
      expect(screen.queryByText(/Transcript is catching up/)).toBeNull();
    });

    it('shows the delay inline beside the timer, not as a banner', async () => {
      await startMeeting();
      await trigger('lagging');
      const note = screen.getByText(/Transcript is catching up/);
      expect(note.textContent).toMatch(/~\d+ seconds behind/);
      expect(note.closest('[class*="banner"]')).toBeNull();
      expect(note.querySelector('strong')).toBeNull();
    });

    it('does not flicker when the delay hovers around 10 seconds', async () => {
      await startMeeting();
      await trigger('lagging');
      for (const lagMs of [9_000, 11_000, 8_000, 12_000]) {
        act(() => backend.emit('transcriptionLag', { status: 'lagging', lagMs }));
        await advance(1_000);
        expect(screen.getByText(/Transcript is catching up/)).toBeTruthy();
      }
    });

    it('shows the privacy banner until dismissed, and again at the next recording', async () => {
      await backend.call('updateSettings', { location: { usState: 'IL' } });
      await startMeeting();
      expect(screen.getAllByText(/Voice profiles are being built/)).toHaveLength(1);
      fireEvent.click(button(/^Dismiss/));
      expect(screen.queryByText(/Voice profiles are being built/)).toBeNull();

      fireEvent.click(button('Stop'));
      await advance(0);
      fireEvent.click(button('Start'));
      await advance(0);
      expect(screen.getByText(/Voice profiles are being built/)).toBeTruthy();
    });
  });

  describe('transcript', () => {
    it('renders real transcript events in Live', async () => {
      const real = new MockBackend();
      try {
        render(
          <BackendProvider backend={createHybridBackend(real, backend)}>
            <LiveScreen />
          </BackendProvider>,
        );
        await advance(0);
        fireEvent.click(button('Start'));
        await advance(1000);

        const meetingId = (await real.call('getRecordingSnapshot')).state.meetingId as string;
        const page = await real.call('getTranscript', { meetingId, offset: 0, limit: 1 });
        const original = page.segments[0] as TranscriptSegment;
        const startMs = original.endMs + 1;
        const endMs = startMs + 100;
        expect(words().some((word) => word.textContent === 'routedword')).toBe(false);

        act(() =>
          real.emit('transcriptChanged', {
            meetingId,
            revision: page.revision + 1,
            change: {
              kind: 'append',
              segments: [
                {
                  ...original,
                  id: 'real-routed-segment',
                  startMs,
                  endMs,
                  words: [
                    {
                      ...original.words[0]!,
                      id: 'real-routed-word',
                      text: 'routedword',
                      startMs,
                      endMs,
                    },
                  ],
                },
              ],
            },
            speakers: [],
          }),
        );
        await advance(0);

        expect(words().some((word) => word.textContent === 'routedword')).toBe(true);
      } finally {
        real.dispose();
      }
    });
    it('offsets each row slot, so no slot lies over the rows above it', async () => {
      await startMeeting(3);
      const slots = [...document.querySelectorAll<HTMLElement>('[data-row-index]')];
      expect(slots.length).toBeGreaterThan(1);
      expect(slots.every((slot) => slot.style.transform.startsWith('translateY('))).toBe(true);
    });

    it('styles provisional and final text differently', async () => {
      await startMeeting(8);
      const states = new Set(words().map((word) => word.dataset['state']));
      expect(states).toEqual(new Set(['provisional', 'final']));
    });

    it('renders a small window of an 8-hour transcript and keeps it live', async () => {
      await renderLive();
      await trigger('start-8-hours');
      await advance(2000);
      expect(document.querySelectorAll('[data-segment-id]').length).toBeLessThan(40);
      expect(words().length).toBeGreaterThan(0);
      const page = await backend.call('getTranscript', {
        meetingId: (await backend.call('getRecordingSnapshot')).state.meetingId as string,
        offset: 0,
        limit: 1,
      });
      expect(page.totalWords).toBeGreaterThanOrEqual(80_000);
      const tail = page.totalSegments - 1;
      expect(document.querySelector(`[data-segment-id$="-seg-${tail}"]`)).toBeTruthy();
    });

    it('plays the matching audio on click, and stops it', async () => {
      await startMeeting();
      const seek = vi.spyOn(backend, 'call');
      const word = words()[3] as HTMLElement;
      clickWord(word);
      await advance(300);
      expect(seek).toHaveBeenCalledWith(
        'seekAudio',
        expect.objectContaining({ positionMs: expect.any(Number) as number }),
      );
      expect(screen.getByText(/^Playing/)).toBeTruthy();
      fireEvent.click(button('Stop audio'));
      await advance(0);
      expect(screen.queryByText(/^Playing/)).toBeNull();
    });

    it('does not play on a double-click, which selects the word instead', async () => {
      await startMeeting();
      const seek = vi.spyOn(backend, 'call');
      const word = words()[2] as HTMLElement;
      fireEvent.mouseDown(word, { detail: 2 });
      fireEvent.mouseUp(word, { detail: 2 });
      fireEvent.doubleClick(word, { detail: 2 });
      await advance(300);
      expect(seek).not.toHaveBeenCalledWith('seekAudio', expect.anything());
      expect(selected()).toEqual([word.textContent]);
      expect(screen.getByRole('form', { name: 'Correct transcript' })).toBeTruthy();
    });

    it('stays on the live edge in one step when the layout changes, without sweeping from the top', async () => {
      vi.stubGlobal('matchMedia', () => ({ matches: false }));
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(100);
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600);
      await startMeeting(60);
      const element = transcript();
      expect(element.dataset['following']).toBe('true');
      // A hidden window can leave the scroller at the top; a layout change must not animate from there.
      element.scrollTop = 0;
      fireEvent.click(button(/Transcript density/));
      expect(element.scrollTop).toBeGreaterThan(0);
    });

    it('pauses auto-scroll on a selection and offers Jump to Live', async () => {
      // This test exercises reduced-motion completion; eased movement has separate coverage.
      vi.stubGlobal('matchMedia', () => ({ matches: true }));
      await startMeeting();
      expect(screen.queryByRole('button', { name: 'Jump to Live' })).toBeNull();
      dragAcross(words()[0] as HTMLElement, words()[1] as HTMLElement);
      expect(transcript().dataset['following']).toBe('false');
      fireEvent.click(button('Jump to Live'));
      await advance(0);
      expect(transcript().dataset['following']).toBe('true');
      expect(selected()).toEqual([]);
    });

    it('clears the selection when the editor is cancelled or applied', async () => {
      await startMeeting();
      fireEvent.doubleClick(words()[0] as HTMLElement);
      expect(selected()).toHaveLength(1);
      fireEvent.click(button('Cancel'));
      expect(selected()).toEqual([]);
      fireEvent.doubleClick(words()[0] as HTMLElement);
      const form = screen.getByRole('form', { name: 'Correct transcript' });
      fireEvent.change(within(form).getByRole('textbox'), { target: { value: 'Zebra' } });
      fireEvent.click(button('Save'));
      await advance(0);
      expect(selected()).toEqual([]);
    });

    it('clears the selection on an outside click and when focus leaves the transcript', async () => {
      await startMeeting();
      fireEvent.doubleClick(words()[0] as HTMLElement);
      expect(selected()).toHaveLength(1);
      fireEvent.pointerDown(document.body);
      expect(selected()).toEqual([]);
      expect(screen.queryByRole('form', { name: 'Correct transcript' })).toBeNull();
      fireEvent.doubleClick(words()[0] as HTMLElement);
      fireEvent.focusIn(document.body);
      expect(selected()).toEqual([]);
    });

    it('right-click offers Copy and Correct text for the word under the pointer', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
      await startMeeting();
      const word = words()[1] as HTMLElement;
      fireEvent.contextMenu(word);
      expect(selected()).toEqual([word.textContent]);
      fireEvent.click(screen.getByRole('menuitem', { name: 'Copy' }));
      expect(writeText).toHaveBeenCalledWith(word.textContent);
      fireEvent.contextMenu(word);
      fireEvent.click(screen.getByRole('menuitem', { name: 'Correct text' }));
      expect(screen.getByRole('form', { name: 'Correct transcript' })).toBeTruthy();
      expect(selected()).toEqual([word.textContent]);
    });

    it('keeps following after a click on a word or on blank space', async () => {
      await startMeeting();
      clickWord(words()[0] as HTMLElement);
      fireEvent.pointerDown(transcript());
      fireEvent.mouseDown(transcript());
      fireEvent.mouseUp(transcript());
      expect(transcript().dataset['following']).toBe('true');
      expect(screen.queryByRole('button', { name: 'Jump to Live' })).toBeNull();
    });

    it('treats a tiny movement across words as a click, not a selection', async () => {
      await startMeeting();
      const [first, second] = words() as [HTMLElement, HTMLElement];
      fireEvent.mouseDown(first, { clientX: 10, clientY: 10, detail: 1 });
      fireEvent.mouseMove(second, { clientX: 12, clientY: 11 });
      fireEvent.mouseUp(second, { clientX: 12, clientY: 11, detail: 1 });
      expect(selected()).toEqual([]);
      expect(transcript().dataset['following']).toBe('true');
      expect(screen.queryByRole('button', { name: 'Jump to Live' })).toBeNull();
    });

    it('comes back to the same place after the page is left and reopened', async () => {
      await startMeeting();
      fireEvent.wheel(transcript());
      expect(transcript().dataset['following']).toBe('false');
      cleanup();
      await renderLive();
      await advance(100);
      expect(transcript().dataset['following']).toBe('false');
      expect(button('Jump to Live')).toBeTruthy();
    });

    it('comes back following the live text when it was following', async () => {
      await startMeeting();
      cleanup();
      await renderLive();
      await advance(100);
      expect(transcript().dataset['following']).toBe('true');
      expect(screen.queryByRole('button', { name: 'Jump to Live' })).toBeNull();
    });

    it('stops following on a wheel scroll', async () => {
      await startMeeting();
      fireEvent.wheel(transcript());
      expect(transcript().dataset['following']).toBe('false');
      expect(button('Jump to Live')).toBeTruthy();
    });

    it('keeps a selection and its draft through 60 seconds of incoming text', async () => {
      await startMeeting();
      const [first, second] = words() as [HTMLElement, HTMLElement];
      const expected = [first.textContent, second.textContent];
      dragAcross(first, second);
      const input = screen.getByLabelText<HTMLInputElement>('Correct text');
      fireEvent.change(input, { target: { value: 'typed while recording' } });

      await advance(60_000);

      expect(selected()).toEqual(expected);
      expect(input.isConnected).toBe(true);
      expect(input.value).toBe('typed while recording');
    });

    it('keeps a mouse selection and the scroll position through 60 seconds of text', async () => {
      await startMeeting();
      const [first, second] = words() as [HTMLElement, HTMLElement];
      const expected = [first.textContent, second.textContent];
      dragAcross(first, second);
      const view = transcript();
      view.scrollTop = 40;

      await advance(60_000);

      expect(selected()).toEqual(expected);
      expect(view.scrollTop).toBe(40);
    });

    it('applies a correction, then undoes and redoes it', async () => {
      await startMeeting();
      dragAcross(words()[0] as HTMLElement, words()[1] as HTMLElement);
      fireEvent.change(screen.getByLabelText('Correct text'), {
        target: { value: 'Halden Depot' },
      });
      fireEvent.click(screen.getByRole('checkbox', { name: 'Remember correction' }));
      fireEvent.click(button('Save'));
      await advance(0);

      expect(words()[0]?.textContent).toBe('Halden');
      expect(words()[0]?.dataset['state']).toBe('corrected');
      expect((await backend.call('listTerms')).at(-1)?.term).toBe('Halden Depot');

      expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
      fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
      await advance(0);
      expect(words()[0]?.dataset['state']).not.toBe('corrected');

      fireEvent.keyDown(window, { key: 'z', ctrlKey: true, shiftKey: true });
      await advance(0);
      expect(words()[0]?.textContent).toBe('Halden');
    });

    it('keeps the editor open and shows the reason when a correction fails', async () => {
      await startMeeting();
      dragAcross(words()[0] as HTMLElement, words()[1] as HTMLElement);
      const call = backend.call;
      backend.call = vi.fn().mockRejectedValue(new Error('That text is frozen.'));
      fireEvent.change(screen.getByLabelText('Correct text'), { target: { value: 'x' } });
      fireEvent.click(button('Save'));
      await advance(0);
      backend.call = call;
      expect(screen.getByRole('alert').textContent).toBe('That text is frozen.');
      expect(screen.getByLabelText<HTMLInputElement>('Correct text').value).toBe('x');
    });

    it('selects and corrects by keyboard alone', async () => {
      await startMeeting();
      transcript().focus();
      fireEvent.keyDown(transcript(), { key: 'Home' });
      fireEvent.keyDown(transcript(), { key: 'ArrowRight', shiftKey: true });
      expect(selected().length).toBe(2);

      fireEvent.keyDown(transcript(), { key: 'Enter' });
      const input = screen.getByLabelText<HTMLInputElement>('Correct text');
      expect(document.activeElement).toBe(input);
      fireEvent.keyDown(input, { key: 'Escape' });
      expect(screen.queryByRole('form', { name: 'Correct transcript' })).toBeNull();
      expect(document.activeElement).toBe(transcript());
      expect(selected()).toEqual([]);
    });

    it('plays from the cursor with Space', async () => {
      await startMeeting();
      fireEvent.keyDown(transcript(), { key: 'ArrowRight' });
      fireEvent.keyDown(transcript(), { key: ' ' });
      await advance(0);
      expect(screen.getByText(/^Playing/)).toBeTruthy();
    });

    it('resizes the text and saves the size', async () => {
      await startMeeting();
      fireEvent.click(button('Larger transcript text'));
      await advance(0);
      expect((await backend.call('getSettings')).transcriptFontPx).toBe(16);
    });

    it('stays on the text being read when a row above it goes away', async () => {
      await renderLive();
      await trigger('start-8-hours');
      await advance(2000);
      const element = transcript();
      Object.defineProperty(element, 'scrollHeight', { value: 10_000_000 });
      fireEvent.scroll(element);
      element.scrollTop = 200_000;
      fireEvent.scroll(element);
      // A reader scroll overrides an in-flight follow animation, even without a wheel event.
      expect(element.dataset['following']).toBe('false');
      await advance(1000);
      const id = document.querySelectorAll('[data-segment-id]')[8]?.getAttribute('data-segment-id');
      const screenTop = () => {
        const row = document.querySelector(`[data-segment-id="${id}"]`);
        const slot = row?.parentElement as HTMLElement;
        return Number(/translateY\((.+)px\)/.exec(slot.style.transform)?.[1]) - element.scrollTop;
      };
      const before = screenTop();

      const meetingId = (await backend.call('getRecordingSnapshot')).state.meetingId as string;
      const { revision } = await backend.call('getTranscript', { meetingId, offset: 0, limit: 1 });
      const above = document.querySelector('[data-segment-id]')?.getAttribute('data-segment-id');
      act(() =>
        backend.emit('transcriptChanged', {
          meetingId,
          revision: revision + 1,
          change: { kind: 'replace', segments: [], removedSegmentIds: [above as string] },
          speakers: [],
        }),
      );
      await advance(0);

      expect(screenTop()).toBeCloseTo(before, 0);
      expect(element.dataset['following']).toBe('false');
    });

    it('keeps following off while a selection is open, even near the end', async () => {
      await startMeeting();
      fireEvent.doubleClick(words().at(-1) as HTMLElement);
      fireEvent.scroll(transcript());
      fireEvent.scroll(transcript());
      await advance(0);
      expect(transcript().dataset['following']).toBe('false');
    });

    it('applies a realigned or replaced segment without losing the selection', async () => {
      await startMeeting();
      const word = words()[0] as HTMLElement;
      const { state } = await backend.call('getRecordingSnapshot');
      const meetingId = state.meetingId as string;
      const page = await backend.call('getTranscript', { meetingId, offset: 0, limit: 1 });
      const segment = page.segments[0] as TranscriptSegment;
      fireEvent.doubleClick(word);

      act(() =>
        backend.emit('transcriptChanged', {
          meetingId,
          revision: page.revision + 1,
          change: {
            kind: 'replace',
            segments: [{ ...segment, id: 'rewritten' }],
            removedSegmentIds: [segment.id],
          },
          speakers: [],
        }),
      );
      await advance(0);

      expect(selected()).toEqual([word.textContent]);
    });
  });
});

describe('Live row alignment', () => {
  it('gives the dropdowns and the meters one shared height', () => {
    const css = readFileSync(join(import.meta.dirname, 'LiveScreen.module.css'), 'utf8').replace(
      /\r\n/g,
      '\n',
    );
    const heightOf = (selector: string) =>
      new RegExp(`${selector.replace(/[.]/g, '\\.')}\\s*\\{[^}]*height:\\s*([^;]+);`).exec(
        css,
      )?.[1];
    expect(heightOf('.picker select')).toBe('var(--control-height)');
    expect(heightOf('.button,\n.startButton,\n.stopButton')).toBe('var(--control-height)');
    expect(heightOf('.meters')).toBe('var(--control-height)');
  });

  it('moves the Levels group as one unit while preserving its internal gaps', () => {
    const css = readFileSync(join(import.meta.dirname, 'LiveScreen.module.css'), 'utf8').replace(
      /\r\n/g,
      '\n',
    );
    const rule = (name: string) => css.match(new RegExp(`\\.${name} \\{([^}]*)\\}`))?.[1] ?? '';
    expect(rule('levels')).toMatch(/transform: translateY\(calc\(-1 \* var\(--space-5\)\)\)/);
    expect(rule('levels')).toMatch(/gap: var\(--meter-gap\)/);
    expect(rule('meters')).toMatch(/gap: var\(--meter-gap\)/);
    expect(rule('meterRow')).not.toMatch(/transform|margin-block-start/);
    expect(css).toMatch(/@media \(max-width: 840px\)[\s\S]*?\.levels \{\s*transform: none/);
  });
});

describe('Live text styles help', () => {
  it('explains the three styles through a named info button', async () => {
    const backend = new MockBackend();
    await backend.call('startRecording', {});
    render(
      <BackendProvider backend={backend}>
        <LiveScreen />
      </BackendProvider>,
    );
    const info = await screen.findByRole('button', { name: 'Text styles' });
    expect(screen.queryByText('Provisional')).toBeNull();
    info.focus();
    fireEvent.keyDown(window, { key: 'Tab' });
    fireEvent.focus(info);
    const tip = await screen.findByRole('tooltip');
    expect(tip.textContent).toContain('Provisional: text just heard');
    expect(tip.textContent).toContain('Final: text that has settled');
    expect(tip.textContent).toContain('Corrected: words you edited');
    // Each line is set in the style of the transcript text it describes.
    expect(
      within(tip)
        .getByText(/^Provisional:/)
        .getAttribute('data-state'),
    ).toBe('provisional');
    expect(
      within(tip)
        .getByText(/^Final:/)
        .getAttribute('data-state'),
    ).toBe('final');
    expect(
      within(tip)
        .getByText(/^Corrected:/)
        .getAttribute('data-state'),
    ).toBe('corrected');
    cleanup();
  });
});
