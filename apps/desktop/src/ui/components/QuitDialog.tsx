import { useEffect, useState } from 'react';
import type { QuitAnswer, QuitQuestion } from '@scrb/contracts';
import { useBackend } from '../lib/backend-context.tsx';
import { Button } from './Button.tsx';
import { Dialog, DialogActions } from './Dialog.tsx';
import styles from './QuitDialog.module.css';

type Work = Exclude<keyof QuitQuestion, 'id'>;

interface WorkText {
  title: string;
  lead?: string;
  note: string;
  keep: string;
  quit: string;
}

/** What quitting does to each kind of work. The first one that runs names the dialog. */
const WORK_TEXT: Record<Work, WorkText> = {
  recording: {
    title: 'Stop recording and quit?',
    lead: 'Scribe is still recording.',
    note: 'If you quit now, the recording ends here. The audio so far is saved, and the final transcript is made the next time you open Scribe.',
    keep: 'Keep recording',
    quit: 'Stop and quit',
  },
  importing: {
    title: 'Quit while importing?',
    note: 'The import is not finished. If you quit now, it is cancelled and you will need to import the file again.',
    keep: 'Keep importing',
    quit: 'Quit',
  },
  finalPass: {
    title: 'Quit while Scribe is transcribing?',
    lead: 'Your recording is saved.',
    note: 'The final transcript is not finished. If you quit now, the step in progress starts over the next time you open Scribe.',
    keep: 'Keep transcribing',
    quit: 'Quit',
  },
  recovering: {
    title: 'Quit while Scribe is starting?',
    note: 'Scribe is still checking your library. If you quit now, the check starts over the next time you open Scribe.',
    keep: 'Keep Scribe open',
    quit: 'Quit',
  },
};
const WORK_ORDER = Object.keys(WORK_TEXT) as Work[];

/** Asks before a quit that would interrupt work. The main process sends it and waits for the answer. */
export function QuitDialog() {
  const backend = useBackend();
  const [question, setQuestion] = useState<QuitQuestion | null>(null);

  useEffect(
    () =>
      backend.on('quitAsked', (asked) => {
        // Refused when this window was too slow and the system box asks instead.
        backend.call('answerQuit', { id: asked.id, answer: 'shown' }).then(
          () => setQuestion(asked),
          () => undefined,
        );
      }),
    [backend],
  );

  const running = WORK_ORDER.filter((work) => question?.[work]).map((work) => WORK_TEXT[work]);
  const main = running[0];
  if (!question || !main) return null;

  const answer = (choice: QuitAnswer) => {
    setQuestion(null);
    backend.call('answerQuit', { id: question.id, answer: choice }).catch(() => undefined);
  };
  const several = running.length > 1;

  return (
    <Dialog key={question.id} title={main.title} onClose={() => answer('stay')}>
      <div className={styles.body}>
        {!several && main.lead && <p>{main.lead}</p>}
        {running.map(({ note }) => (
          <p key={note} className={styles.note}>
            {note}
          </p>
        ))}
      </div>
      <DialogActions>
        <Button onClick={() => answer('quit')}>{main.quit}</Button>
        <Button variant="primary" data-autofocus onClick={() => answer('stay')}>
          {several ? 'Keep Scribe open' : main.keep}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
