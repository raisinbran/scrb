import { useEffect, useRef, useState } from 'react';
import { Progress } from '../../components/Progress.tsx';
import { Modal } from './Modal.tsx';
import type { AudioExportRequest } from '@scrb/contracts';
import type { AudioExportCommands } from './audio-export-draft.ts';
import styles from './recordings.module.css';

const choices = [
  ['microphone', 'Microphone track'],
  ['meeting', 'Meeting track'],
  ['mixed', 'Also save a mixed file'],
] as const;

type State =
  | { step: 'options'; error?: string }
  | { step: 'working'; fraction?: number; cancelling?: boolean }
  | { step: 'saved'; fileNames: string[]; error?: string };

export function AudioExportDialog({
  meetingId,
  commands,
  onClose,
}: {
  meetingId: string;
  commands: AudioExportCommands;
  onClose(): void;
}) {
  const [options, setOptions] = useState<
    Pick<AudioExportRequest, 'microphone' | 'meeting' | 'mixed'>
  >({
    microphone: true,
    meeting: true,
    mixed: false,
  });
  const [state, setState] = useState<State>({ step: 'options' });
  const current = useRef<string | null>(null);
  const saved = useRef<string | null>(null);
  const primaryAction = useRef<HTMLButtonElement>(null);
  const { step } = state;

  useEffect(() => {
    primaryAction.current?.focus();
  }, [step]);

  useEffect(() => {
    const unsubscribe = commands.onAudioExportProgress(({ exportId, fraction }) => {
      if (current.current === exportId) {
        setState((previous) =>
          previous.step === 'working' ? { ...previous, fraction } : previous,
        );
      }
    });
    return () => {
      unsubscribe();
      const exportId = current.current;
      current.current = null;
      if (exportId) void commands.cancelAudioExport({ exportId }).catch(() => undefined);
    };
  }, [commands]);

  async function start() {
    if (current.current) return;
    const exportId = crypto.randomUUID();
    current.current = exportId;
    setState({ step: 'working' });
    try {
      const result = await commands.exportAudio({ exportId, meetingId, format: 'wav', ...options });
      if (current.current !== exportId) return;
      if (result.status === 'saved') {
        saved.current = exportId;
        setState({ step: 'saved', fileNames: result.fileNames });
      } else {
        setState(
          result.status === 'failed'
            ? { step: 'options', error: result.message }
            : { step: 'options' },
        );
      }
    } catch {
      if (current.current === exportId)
        setState({ step: 'options', error: 'The audio export could not start.' });
    } finally {
      if (current.current === exportId) current.current = null;
    }
  }

  if (state.step === 'working') {
    const cancel = () => {
      const exportId = current.current;
      if (!exportId || state.cancelling) return;
      setState({ ...state, cancelling: true });
      void commands.cancelAudioExport({ exportId }).catch(() => {
        setState((previous) =>
          previous.step === 'working' ? { ...previous, cancelling: false } : previous,
        );
      });
    };
    return (
      <Modal title="Export audio">
        <p role="status">
          {state.cancelling
            ? 'Cancelling…'
            : state.fraction === undefined
              ? 'Choose where to save…'
              : 'Saving audio…'}
        </p>
        <Progress label="Audio export progress" fraction={state.fraction} />
        <div className={styles.modalActions}>
          <button
            type="button"
            className={styles.button}
            onClick={cancel}
            disabled={state.cancelling}
            ref={primaryAction}
            data-autofocus
          >
            Cancel
          </button>
        </div>
      </Modal>
    );
  }

  if (state.step === 'saved') {
    return (
      <Modal title="Export audio" onClose={onClose}>
        <p role="status">Saved {state.fileNames.join(', ')}.</p>
        {state.error && <p role="alert">{state.error}</p>}
        <div className={styles.modalActions}>
          <button type="button" className={styles.button} onClick={onClose}>
            Close
          </button>
          <button
            type="button"
            className={styles.primary}
            ref={primaryAction}
            data-autofocus
            onClick={() => {
              if (!saved.current) return;
              void commands.revealAudioExport({ exportId: saved.current }).catch(() => {
                setState({ ...state, error: 'The folder could not be opened.' });
              });
            }}
          >
            Show in folder
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Export audio" onClose={onClose}>
      {state.error && (
        <p role="alert" className={styles.bannerDanger}>
          {state.error}
        </p>
      )}
      <div className={styles.exportGrid}>
        <fieldset className={styles.fieldset}>
          <legend className={styles.legend}>Format</legend>
          <label className={styles.check}>
            <input type="radio" name="audio-format" checked readOnly /> WAV
          </label>
        </fieldset>
        <fieldset className={styles.fieldset}>
          <legend className={styles.legend}>Files</legend>
          {choices.map(([key, label]) => (
            <label key={key} className={styles.check}>
              <input
                type="checkbox"
                checked={options[key]}
                onChange={(event) => {
                  setOptions({ ...options, [key]: event.target.checked });
                }}
              />
              {label}
            </label>
          ))}
        </fieldset>
      </div>
      <div className={styles.modalActions}>
        <button type="button" className={styles.button} onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className={styles.primary}
          ref={primaryAction}
          data-autofocus
          disabled={!choices.some(([key]) => options[key])}
          onClick={() => void start()}
        >
          Choose folder
        </button>
      </div>
    </Modal>
  );
}
