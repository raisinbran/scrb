import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QuitQuestion } from '@scrb/contracts';
import { BackendProvider } from '../lib/backend-context.tsx';
import { MockBackend } from '../mocks/index.ts';
import { QuitDialog } from './QuitDialog.tsx';

const idle = { recording: false, finalPass: false, importing: false, recovering: false };

describe('QuitDialog', () => {
  let backend: MockBackend;
  beforeEach(() => {
    backend = new MockBackend();
    render(
      <BackendProvider backend={backend}>
        <QuitDialog />
      </BackendProvider>,
    );
  });
  afterEach(() => {
    cleanup();
    backend.dispose();
  });
  const ask = async (work: Partial<QuitQuestion>) => {
    const call = vi.spyOn(backend, 'call');
    await act(async () => backend.emit('quitAsked', { id: 'q1', ...idle, ...work }));
    return call;
  };

  it.each([
    ['recording', 'Stop recording and quit?', 'Keep recording', 'Stop and quit'],
    ['importing', 'Quit while importing?', 'Keep importing', 'Quit'],
    ['finalPass', 'Quit while Scribe is transcribing?', 'Keep transcribing', 'Quit'],
    ['recovering', 'Quit while Scribe is starting?', 'Keep Scribe open', 'Quit'],
  ])('asks about %s with the safe button focused', async (work, title, keep, quit) => {
    const call = await ask({ [work]: true });
    expect(call).toHaveBeenCalledWith('answerQuit', { id: 'q1', answer: 'shown' });
    screen.getByRole('dialog', { name: title });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: keep }));
    fireEvent.click(screen.getByRole('button', { name: quit }));
    expect(call).toHaveBeenLastCalledWith('answerQuit', { id: 'q1', answer: 'quit' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('stays on the safe button and on Escape', async () => {
    const call = await ask({ finalPass: true });
    fireEvent.click(screen.getByRole('button', { name: 'Keep transcribing' }));
    expect(call).toHaveBeenLastCalledWith('answerQuit', { id: 'q1', answer: 'stay' });
    await ask({ finalPass: true });
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(call).toHaveBeenLastCalledWith('answerQuit', { id: 'q1', answer: 'stay' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says what happens to everything that is running', async () => {
    await ask({ recording: true, finalPass: true });
    const dialog = screen.getByRole('dialog', { name: 'Stop recording and quit?' });
    expect(dialog.textContent).toContain('the recording ends here');
    expect(dialog.textContent).toContain('the step in progress starts over');
    screen.getByRole('button', { name: 'Keep Scribe open' });
  });

  it('shows nothing when the system box already asks', async () => {
    vi.spyOn(backend, 'call').mockRejectedValue(new Error('closed'));
    await act(async () => backend.emit('quitAsked', { id: 'q1', ...idle, finalPass: true }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
