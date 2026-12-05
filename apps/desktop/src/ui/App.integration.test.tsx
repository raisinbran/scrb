import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App.tsx';
import { BackendProvider } from './lib/backend-context.tsx';
import { MockBackend } from './mocks/index.ts';
import { MOCK_SPEAKERS } from './mocks/transcript.ts';
import { ThemeProvider } from './theme/ThemeProvider.tsx';

let backend: MockBackend;

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const goTo = async (name: string) => {
  const nav = screen.getByRole('navigation', { name: 'Main' });
  fireEvent.click(within(nav).getByRole('button', { name: new RegExp(`^${name}`) }));
  await advance(0);
};
const firstWord = () => document.querySelector<HTMLElement>('[data-word-id]') as HTMLElement;

async function renderApp(usState: string | null = null) {
  await backend.call('updateSettings', { location: { country: 'US', usState } });
  render(
    <BackendProvider backend={backend}>
      <ThemeProvider>
        <App />
      </ThemeProvider>
    </BackendProvider>,
  );
  await advance(0);
}

async function startRecording(seconds = 3) {
  fireEvent.click(screen.getByRole('button', { name: 'Start' }));
  await advance(seconds * 1000);
}

async function correctFirstWord(text: string) {
  const word = firstWord();
  fireEvent.mouseDown(word, { detail: 1 });
  fireEvent.mouseUp(word, { detail: 1 });
  fireEvent.doubleClick(word, { detail: 2 });
  await advance(0);
  fireEvent.change(screen.getByLabelText('Correct text'), { target: { value: text } });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Remember correction' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Apply to all identical misspellings' }));
  const form = screen.getByRole('form', { name: 'Correct transcript' });
  fireEvent.submit(form);
  await advance(0);
}

async function openMeeting(title: RegExp) {
  await goTo('Recordings');
  await advance(0);
  fireEvent.click(screen.getByRole('button', { name: title }));
  await advance(0);
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
});

afterEach(() => vi.unstubAllGlobals());

describe('screens working together on the mock', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
    backend = new MockBackend();
  });

  afterEach(() => {
    cleanup();
    backend.dispose();
    vi.useRealTimers();
  });

  it('preserves editor focus through incoming live text', async () => {
    await renderApp();
    await startRecording();
    fireEvent.doubleClick(firstWord(), { detail: 2 });
    await advance(0);
    const editor = screen.getByLabelText('Correct text');
    editor.focus();
    fireEvent.change(editor, { target: { value: 'Invented correction' } });
    await advance(3000);
    expect(document.activeElement).toBe(editor);
    expect((editor as HTMLInputElement).value).toBe('Invented correction');
  });

  it('shows a Live correction in Recordings and Vocabulary, also after the final pass', async () => {
    await renderApp();
    await startRecording();
    await correctFirstWord('Halden');

    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await advance(0);
    await openMeeting(/Scripted live meeting/);
    expect(screen.getAllByText(/final transcript/i).length).toBeGreaterThan(0);

    act(() => backend.finishFinalPass());
    await advance(3000);
    expect(screen.queryAllByText(/final transcript/i)).toHaveLength(0);
    expect(screen.getByText('Halden')).toBeTruthy();

    await goTo('Vocabulary');
    expect(screen.getByText('Halden')).toBeTruthy();
  });

  it('flags a Recordings summary as outdated after a transcript edit', async () => {
    await renderApp();
    const meetingId = 'meeting-8h';
    await goTo('Recordings');
    expect(screen.getAllByText('May be outdated')).toHaveLength(1);

    const { segments } = await backend.call('getTranscript', { meetingId, offset: 0, limit: 1 });
    const wordId = segments[0]?.words[0]?.id as string;
    await act(() =>
      backend.call('applyCorrection', {
        meetingId,
        range: { firstWordId: wordId, lastWordId: wordId },
        text: 'Halden',
        remember: false,
      }),
    );
    await advance(0);
    expect(screen.getAllByText('May be outdated')).toHaveLength(2);
  });

  it('shows one privacy banner on every screen, and a dismissal lasts across screens', async () => {
    await renderApp('IL');
    await startRecording(1);
    const banner = () => screen.queryAllByText(/Voice profiles are being built/);
    expect(banner()).toHaveLength(1);

    await goTo('Recordings');
    expect(banner()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /^Dismiss/ }));
    await goTo('Live');
    expect(banner()).toHaveLength(0);
  });

  it('shows a meeting speaker rename in the Recordings transcript', async () => {
    await renderApp();
    await act(() =>
      backend.call('renameSpeaker', {
        target: {
          kind: 'meetingSpeaker',
          meetingId: 'meeting-outdated',
          speakerId: MOCK_SPEAKERS[0]?.id as string,
        },
        name: 'Renamed Person',
      }),
    );
    await openMeeting(/Weekly project sync/);
    await advance(0);
    expect(screen.getAllByText('Renamed Person').length).toBeGreaterThan(0);
  });

  it('returns to the Recordings list when the Recordings tab is pressed again', async () => {
    await renderApp();
    await openMeeting(/Weekly project sync/);
    await advance(0);
    expect(screen.getByRole('tab', { name: 'Transcript' })).toBeTruthy();
    await goTo('Recordings');
    expect(screen.queryByRole('tab', { name: 'Transcript' })).toBeNull();
    expect(screen.getByRole('button', { name: /Weekly project sync/ })).toBeTruthy();
    // On the list already, pressing it again changes nothing.
    await goTo('Recordings');
    expect(screen.getByRole('button', { name: /Weekly project sync/ })).toBeTruthy();
  });

  it('stops a Recordings import when Live starts recording', async () => {
    await renderApp();
    await goTo('Recordings');
    const { importId } = await backend.call('importAudioFile', {
      fileToken: 'file-1',
      buildVoiceProfiles: false,
    });
    expect(importId).toBeTruthy();
    await goTo('Live');
    await startRecording(1);
    await goTo('Recordings');
    expect(screen.getByText(/A recording started, so this import stopped/)).toBeTruthy();
  });
});

describe('leaving a tab and coming back', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
    backend = new MockBackend();
  });

  afterEach(() => {
    cleanup();
    backend.dispose();
    vi.useRealTimers();
  });

  it('keeps the Recordings search and the workspace scroll position', async () => {
    await renderApp();
    await goTo('Recordings');
    const search = screen.getByRole('searchbox') as HTMLInputElement;
    fireEvent.change(search, { target: { value: 'budget' } });
    await advance(500);
    const workspace = screen.getByRole('main');
    fireEvent.wheel(workspace);
    workspace.scrollTop = 120;
    fireEvent.scroll(workspace);
    await goTo('Vocabulary');
    expect(workspace.scrollTop).toBe(0);
    await goTo('Recordings');
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('budget');
    expect(screen.getByRole('main').scrollTop).toBe(120);
  });

  describe('scroll position', () => {
    // jsdom does no layout, so the workspace is given a height that can change and clamps like a browser.
    function limitScroll(workspace: HTMLElement) {
      const state = { height: 1000, top: 0 };
      Object.defineProperty(workspace, 'scrollHeight', { get: () => state.height });
      Object.defineProperty(workspace, 'clientHeight', { get: () => 400 });
      Object.defineProperty(workspace, 'scrollTop', {
        configurable: true,
        get: () => state.top,
        set: (value: number) => {
          state.top = Math.min(Math.max(0, value), Math.max(0, state.height - 400));
        },
      });
      return state;
    }
    const readerScrollsTo = (workspace: HTMLElement, top: number) => {
      fireEvent.wheel(workspace);
      workspace.scrollTop = top;
      fireEvent.scroll(workspace);
    };
    const grow = async (workspace: HTMLElement) => {
      workspace.appendChild(document.createElement('div'));
      await advance(0);
    };

    it('waits for a slow screen to become tall enough, also after F1', async () => {
      await renderApp();
      await goTo('Recordings');
      const workspace = screen.getByRole('main');
      const state = limitScroll(workspace);
      readerScrollsTo(workspace, 120);
      fireEvent.keyDown(window, { key: 'F1' });
      await advance(0);
      expect(screen.getByRole('heading', { level: 1, name: 'Help' })).toBeTruthy();
      state.height = 300;
      await goTo('Recordings');
      expect(state.top).toBe(0);
      state.height = 1000;
      await grow(workspace);
      expect(state.top).toBe(120);
    });

    it('stops placing once the reader scrolls', async () => {
      await renderApp();
      await goTo('Recordings');
      const workspace = screen.getByRole('main');
      const state = limitScroll(workspace);
      readerScrollsTo(workspace, 120);
      await goTo('Vocabulary');
      state.height = 300;
      await goTo('Recordings');
      readerScrollsTo(workspace, 0);
      state.height = 1000;
      await grow(workspace);
      expect(state.top).toBe(0);
    });
  });

  it('returns to the open meeting and its tab', async () => {
    await renderApp();
    await openMeeting(/Budget review/);
    fireEvent.click(screen.getByRole('tab', { name: 'Summary' }));
    await goTo('Vocabulary');
    await goTo('Recordings');
    expect(screen.getByRole('tab', { name: 'Summary' }).getAttribute('aria-selected')).toBe('true');
  });

  it('opens Settings > Models from the Summary tab when the optional model is absent', async () => {
    backend.setSummaryModelInstalled(false);
    await renderApp();
    await openMeeting(/Budget review/);
    fireEvent.click(screen.getByRole('tab', { name: 'Summary' }));
    await advance(0);

    expect(screen.getByText('Summary model not installed')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Generate Summary' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open Settings > Models' }));
    await advance(0);

    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Models' })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2, name: 'Models' }));
  });
});

describe('recording dot in the sidebar', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
    backend = new MockBackend();
  });

  afterEach(() => {
    cleanup();
    backend.dispose();
    vi.useRealTimers();
  });

  it('shows on the Live tab from every screen while recording, and goes when it stops', async () => {
    await renderApp();
    expect(
      screen.queryByRole('img', { name: /^Recording( and transcription)? in progress$/ }),
    ).toBeNull();
    await startRecording();
    await goTo('Vocabulary');
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(
      within(nav).getByRole('img', { name: /^Recording( and transcription)? in progress$/ }),
    ).toBeTruthy();
    await goTo('Live');
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await advance(0);
    expect(
      screen.queryByRole('img', { name: /^Recording( and transcription)? in progress$/ }),
    ).toBeNull();
  });
});
