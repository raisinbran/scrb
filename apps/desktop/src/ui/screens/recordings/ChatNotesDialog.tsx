import { useCallback, useState } from 'react';
import type { Backend, ChatNotes, NotesPrompt } from '@scrb/contracts';
import { Button } from '../../components/Button.tsx';
import { Tooltip } from '../../components/Tooltip.tsx';
import { useBackend } from '../../lib/backend-context.tsx';
import { useBackendData } from '../../lib/use-backend-data.ts';
import { DataView } from '../Screen.tsx';
import { isReadableReply } from './chat-notes.ts';
import { writeClipboardText } from './clipboard.ts';
import { Modal } from './Modal.tsx';
import styles from './recordings.module.css';

const UNREADABLE =
  "Scribe couldn't read this reply. Copy the whole code block from ChatGPT and paste it again.";
const NOTHING_USABLE =
  "Nothing in this reply matches this part of the transcript. Check that it is ChatGPT's reply to this part.";

interface DialogProps {
  meetingId: string;
  onAdded(notes: ChatNotes): void;
  onClose(): void;
}

export function ChatNotesDialog({ meetingId, onAdded, onClose }: DialogProps) {
  const load = useCallback(
    (client: Backend) => client.call('getNotesPrompt', { meetingId }),
    [meetingId],
  );
  const { state, reload } = useBackendData(load);
  const [changed, setChanged] = useState(false);
  return (
    <Modal title="Meeting notes with your ChatGPT" onClose={onClose}>
      <p className={`${styles.bannerWarning} ${styles.notesWarning}`}>
        The transcript, with speaker names, leaves this computer when you paste it: it goes to
        OpenAI. Check your ChatGPT data controls, and only share meetings you are allowed to share.
      </p>
      {changed && (
        <p role="alert" className={styles.notesError}>
          The transcript changed since you copied it. Nothing was saved. Copy the text again.
        </p>
      )}
      <DataView state={state}>
        {(prompt) => (
          <Parts
            key={prompt.revision}
            prompt={prompt}
            onAdded={onAdded}
            onClose={onClose}
            onChanged={() => {
              setChanged(true);
              reload();
            }}
          />
        )}
      </DataView>
      {state.status !== 'ready' && (
        <div className={styles.modalActions}>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      )}
    </Modal>
  );
}

function Parts({
  prompt,
  onAdded,
  onClose,
  onChanged,
}: {
  prompt: NotesPrompt;
  onAdded(notes: ChatNotes): void;
  onClose(): void;
  onChanged(): void;
}) {
  const backend = useBackend();
  const { meetingId, revision, parts } = prompt;
  const [replies, setReplies] = useState(() => parts.map(() => ''));
  const [copied, setCopied] = useState<number[]>([]);
  /** The part whose rows the backend could not use, until its reply changes. */
  const [refused, setRefused] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const ready = replies.every(isReadableReply);
  const next = parts.find(({ part }) => !copied.includes(part))?.part;

  const copy = async (part: number, text: string) => {
    setError(null);
    try {
      await writeClipboardText(text);
      setCopied((before) => [...before, part]);
    } catch {
      setError(
        'The text could not be copied. Open "See exactly what gets copied" to copy it by hand.',
      );
    }
  };

  const add = async () => {
    setSaving(true);
    setError(null);
    try {
      const result = await backend.call('addChatNotes', { meetingId, revision, replies });
      if (result.ok) onAdded(result.notes);
      else if (result.reason === 'transcriptChanged') onChanged();
      else setRefused(result.part);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The notes could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {parts.map(({ part, total, firstLine, lastLine, text }, index) => {
        const reply = replies[index]!;
        const unreadable = reply.trim() !== '' && !isReadableReply(reply);
        const problem = unreadable ? UNREADABLE : refused === part ? NOTHING_USABLE : null;
        const of = total > 1 ? ` to part ${part}` : '';
        return (
          <fieldset key={part} className={`${styles.fieldset} ${styles.notesPart}`}>
            {total > 1 && (
              <legend className={styles.legend}>
                Part {part} of {total}
              </legend>
            )}
            <div className={styles.inlineActions}>
              <Button
                variant={part === next && !ready ? 'primary' : 'secondary'}
                onClick={() => void copy(part, text)}
              >
                {total > 1 ? `Copy part ${part}` : 'Copy'}
              </Button>
              <span className={styles.muted} role="status">
                Lines {firstLine} to {lastLine}
                {copied.includes(part) ? ' · Copied' : ''}
              </span>
            </div>
            <textarea
              className={styles.input}
              rows={3}
              aria-label={`ChatGPT's reply${of}`}
              aria-invalid={problem !== null}
              placeholder={`Paste ChatGPT's reply${of} here`}
              value={reply}
              onChange={(event) => {
                setReplies(replies.with(index, event.target.value));
                if (refused === part) setRefused(null);
              }}
            />
            {problem && (
              <p role="alert" className={styles.notesError}>
                {problem}
              </p>
            )}
          </fieldset>
        );
      })}
      <details>
        <summary className={styles.muted}>See exactly what gets copied</summary>
        <pre className={styles.notesPreview} tabIndex={0}>
          {parts.map(({ text }) => text).join('\n\n')}
        </pre>
      </details>
      {error && (
        <p role="alert" className={styles.notesError}>
          {error}
        </p>
      )}
      <div className={styles.modalActions}>
        <Button onClick={onClose}>Cancel</Button>
        <Tooltip
          label={
            ready
              ? ''
              : parts.length > 1
                ? 'Waiting: paste a readable reply for every part.'
                : 'Waiting: paste a readable reply.'
          }
        >
          {/* A greyed primary button keeps the accent fill and looks pressable. */}
          <Button
            variant={ready ? 'primary' : 'secondary'}
            disabled={!ready || saving}
            onClick={() => void add()}
          >
            Add notes
          </Button>
        </Tooltip>
      </div>
    </>
  );
}
