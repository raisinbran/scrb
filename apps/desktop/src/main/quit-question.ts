import { randomUUID } from 'node:crypto';
import { ContractError, type QuitAnswer, type QuitQuestion } from '@scrb/contracts';
import type { QuitActivity } from './quit.ts';

/** A healthy window answers in milliseconds; one that has not by now is loading or hung. */
const SHOWN_WITHIN_MS = 2_000;

export interface QuitQuestionOptions {
  /** Sends the question to the main window; false when there is none to show it. */
  send(question: QuitQuestion): boolean;
  /** The system message box, for when the app window cannot ask. */
  askNatively(activity: QuitActivity): Promise<boolean>;
  shownWithinMs?: number;
}

/** Asks "quit now?" in the app's own dialog and falls back to the system one, so it is always asked. */
export function createQuitQuestion(options: QuitQuestionOptions) {
  let open: { id: string; settle(quit: boolean): void; giveUp(): void; shown(): void } | null =
    null;

  return {
    /** Resolves true to quit. One question at a time, which the quit guard ensures. */
    ask(activity: QuitActivity): Promise<boolean> {
      return new Promise<boolean>((resolve) => {
        const id = randomUUID();
        const close = (): void => {
          clearTimeout(limit);
          open = null;
        };
        const giveUp = (): void => {
          close();
          resolve(options.askNatively(activity));
        };
        const limit = setTimeout(giveUp, options.shownWithinMs ?? SHOWN_WITHIN_MS);
        open = {
          id,
          giveUp,
          shown: () => clearTimeout(limit),
          settle: (quit) => {
            close();
            resolve(quit);
          },
        };
        if (!options.send({ id, ...activity })) giveUp();
      });
    },

    /** The window reports that it shows the question, then what the person chose. */
    answer({ id, answer }: { id: string; answer: QuitAnswer }): void {
      if (open?.id !== id) {
        throw new ContractError({ code: 'conflict', message: 'This question is closed.' });
      }
      if (answer === 'shown') open.shown();
      else open.settle(answer === 'quit');
    },

    /** The window that was asked closed, reloaded or crashed. */
    windowLost(): void {
      open?.giveUp();
    },
  };
}
