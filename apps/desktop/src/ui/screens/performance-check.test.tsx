import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendProvider } from '../lib/backend-context.tsx';
import { MockBackend } from '../mocks/index.ts';
import { ThemeProvider } from '../theme/ThemeProvider.tsx';
import { SettingsScreen } from './SettingsScreen.tsx';
import { describeCheck } from './settings/PerformanceCheck.tsx';

function renderSettings(backend: MockBackend) {
  return render(
    <BackendProvider backend={backend}>
      <ThemeProvider>
        <SettingsScreen />
      </ThemeProvider>
    </BackendProvider>,
  );
}

describe('computer benchmark in Settings', () => {
  let backend: MockBackend;
  beforeEach(() => {
    window.localStorage.clear();
    backend = new MockBackend();
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
  });
  afterEach(() => {
    cleanup();
    backend.dispose();
    vi.unstubAllGlobals();
  });

  it('offers the first run, then shows the result and marks the recommended preset', async () => {
    renderSettings(backend);
    fireEvent.click(await screen.findByRole('button', { name: 'Run computer benchmark' }));
    expect(await screen.findByRole('progressbar', { name: 'Computer benchmark' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(screen.getByText('0.0%')).toBeTruthy();
    expect(
      await screen.findByText(/Balanced recommended, live text on, graphics card used/, undefined, {
        timeout: 3000,
      }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Re-run computer benchmark' })).toBeTruthy();
    expect(
      screen.getByRole('option', { name: 'Balanced (default, recommended for this PC)' }),
    ).toBeTruthy();
  });

  it('says a slow PC gets Light with live text off', async () => {
    backend.arm('slowPc');
    renderSettings(backend);
    fireEvent.click(await screen.findByRole('button', { name: 'Run computer benchmark' }));
    expect(
      await screen.findByText(/This computer is slow, so Light is recommended/, undefined, {
        timeout: 3000,
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole('option', { name: 'Light (no live text, recommended for this PC)' }),
    ).toBeTruthy();
  });

  it('shows the plain refusal text and keeps the button when a run is refused', async () => {
    const original = backend.call.bind(backend);
    vi.spyOn(backend, 'call').mockImplementation(((name: string, ...rest: unknown[]) =>
      name === 'runPerformanceCheck'
        ? Promise.reject(new Error('Finish recording, processing and importing first.'))
        : (original as (n: string, ...r: unknown[]) => unknown)(name, ...rest)) as never);
    renderSettings(backend);
    fireEvent.click(await screen.findByRole('button', { name: 'Run computer benchmark' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Finish recording');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Run computer benchmark' })).toBeTruthy(),
    );
  });

  it('keeps focus on the same button through run and cancel, and says Stopped', async () => {
    renderSettings(backend);
    const button = await screen.findByRole('button', { name: 'Run computer benchmark' });
    button.focus();
    fireEvent.click(button);
    const cancel = await screen.findByRole('button', { name: 'Cancel' });
    expect(cancel).toBe(button);
    fireEvent.click(cancel);
    expect(await screen.findByText(/Stopped\. Nothing was changed\./)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Run computer benchmark' })).toBe(button);
    expect(document.activeElement).toBe(button);
  });

  it('keeps the earlier result beside Stopped after cancelling a re-run', async () => {
    renderSettings(backend);
    fireEvent.click(await screen.findByRole('button', { name: 'Run computer benchmark' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Re-run computer benchmark' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText(/Stopped\. Nothing was changed\. Checked/)).toBeTruthy();
  });

  it('shows Re-run on first load when a result is saved', async () => {
    await backend.call('runPerformanceCheck');
    renderSettings(backend);
    expect(await screen.findByRole('button', { name: 'Re-run computer benchmark' })).toBeTruthy();
  });

  it('cancels a running check when Settings is left', async () => {
    const view = renderSettings(backend);
    fireEvent.click(await screen.findByRole('button', { name: 'Run computer benchmark' }));
    await screen.findByRole('button', { name: 'Cancel' });
    const spy = vi.spyOn(backend, 'call');
    view.unmount();
    expect(spy).toHaveBeenCalledWith('cancelPerformanceCheck');
  });

  it('describes a result in one plain sentence', () => {
    expect(
      describeCheck({
        checkedAt: '2026-12-01T10:00:00.000Z',
        outcome: 'ready',
        recommendedQuality: 'balanced',
        liveText: false,
        gpu: null,
        finalThreads: null,
      }),
    ).toMatch(/Balanced recommended, live text off\.$/);
  });
});
