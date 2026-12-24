import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QuitQuestion } from '@scrb/contracts';
import { createQuitQuestion } from './quit-question.ts';

const activity = { recording: false, finalPass: true, importing: false, recovering: false };

describe('createQuitQuestion', () => {
  const sent: QuitQuestion[] = [];
  const askNatively = vi.fn(async () => true);
  const start = (send = true) =>
    createQuitQuestion({
      send: (question) => {
        sent.push(question);
        return send;
      },
      askNatively,
    });
  const lastId = () => sent.at(-1)!.id;

  beforeEach(() => {
    vi.useFakeTimers();
    sent.length = 0;
    askNatively.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it.each([
    ['quit', true],
    ['stay', false],
  ] as const)('sends what is running and takes "%s" from the window', async (answer, quit) => {
    const question = start();
    const result = question.ask(activity);
    expect(sent).toEqual([{ id: lastId(), ...activity }]);
    question.answer({ id: lastId(), answer: 'shown' });
    // The person may think for as long as they like.
    await vi.advanceTimersByTimeAsync(600_000);
    question.answer({ id: lastId(), answer });
    expect(await result).toBe(quit);
    expect(askNatively).not.toHaveBeenCalled();
  });

  it('asks with the system box when there is no window', async () => {
    expect(await start(false).ask(activity)).toBe(true);
    expect(askNatively).toHaveBeenCalledExactlyOnceWith(activity);
  });

  it('asks with the system box when the window never shows it, and refuses a late window', async () => {
    const question = start();
    const result = question.ask(activity);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await result).toBe(true);
    expect(askNatively).toHaveBeenCalledOnce();
    expect(() => question.answer({ id: lastId(), answer: 'shown' })).toThrow('closed');
  });

  it('asks with the system box when the window is lost while asking', async () => {
    const question = start();
    const result = question.ask(activity);
    question.answer({ id: lastId(), answer: 'shown' });
    question.windowLost();
    expect(await result).toBe(true);
    expect(askNatively).toHaveBeenCalledOnce();
  });

  it('ignores an answer to an earlier question', async () => {
    const question = start();
    const first = question.ask(activity);
    const firstId = lastId();
    question.answer({ id: firstId, answer: 'stay' });
    expect(await first).toBe(false);
    const second = question.ask(activity);
    expect(() => question.answer({ id: firstId, answer: 'quit' })).toThrow('closed');
    question.answer({ id: lastId(), answer: 'stay' });
    expect(await second).toBe(false);
  });
});
