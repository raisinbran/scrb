import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  Backend,
  ChatNotes,
  NotesLayout,
  NotesPrompt,
  NotesPromptPart,
} from '@scrb/contracts';
import { Button } from '../../components/Button.tsx';
import { Greyed } from '../../components/Greyed.tsx';
import { useBackend } from '../../lib/backend-context.tsx';
import { useBackendData } from '../../lib/use-backend-data.ts';
import { DataView } from '../Screen.tsx';
import { isReadableReply, NOTES_FORMATS } from './chat-notes.ts';
import { writeClipboardText } from './clipboard.ts';
import { Modal } from './Modal.tsx';
import styles from './recordings.module.css';

const UNREADABLE =
  "Scribe couldn't find the notes in this reply. Choose the file the AI made, or copy its whole answer and paste it again.";
/** Stands in for the first part while no format is picked, so the steps show greyed. */
const NO_PART: NotesPromptPart = {
  part: 1,
  total: 1,
  firstLine: 1,
  lastLine: 1,
  level: 'instant',
  message: '',
};
const NOT_USED = {
  unreadable: (name: string) =>
    `Scribe can't read ${name}. Use a Word, PDF, email, web page or text file.`,
  empty: (name: string) => `${name} has no text. A scanned PDF has only pictures of text.`,
  tooLong: (name: string) => `${name} is too long.`,
};
const OUTDATED =
  'You changed the format or agenda after adding this reply, so it no longer fits. Change it back, or copy the new message and add a new reply.';
const TYPING_MS = 400;
const NOTHING_USABLE =
  "Nothing in this reply matches this part of the transcript. Check that it is the AI's reply to this part.";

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
    <Modal title="Meeting notes with your AI chat" onClose={onClose}>
      <div className={`${styles.bannerWarning} ${styles.notesWarning}`}>
        <p>
          The transcript, with speaker names, leaves this computer when you attach it to an AI chat.
          Only share meetings you are allowed to share.
        </p>
        <ul>
          <li>
            <strong>Recommended: ChatGPT Business</strong> (once called Team). It doesn&apos;t train
            AI on your chats by default. Claude Team doesn&apos;t either.
          </li>
          <li>
            <strong>Personal accounts don&apos;t have that protection.</strong> ChatGPT Free, Plus
            and Pro, Claude and Gemini may train AI on your chats unless you turn that off in their
            settings.
          </li>
        </ul>
      </div>
      {changed && (
        <p role="alert" className={styles.notesError}>
          The transcript changed, so the file no longer matches. No notes were added. Save the file
          and start again.
        </p>
      )}
      <DataView state={state}>
        {(prompt) => (
          <Steps
            key={prompt.revision}
            initial={prompt}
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

const minutesAgenda = ({ format, agenda }: NotesLayout) =>
  format === 'minutes' ? agenda.trim() : '';

function Steps({
  initial,
  onAdded,
  onClose,
  onChanged,
}: {
  initial: NotesPrompt;
  onAdded(notes: ChatNotes): void;
  onClose(): void;
  onChanged(): void;
}) {
  const backend = useBackend();
  const { meetingId, revision } = initial;
  const [prompt, setPrompt] = useState(initial);
  const [layout, setLayout] = useState(initial.layout);
  const parts = layout && prompt.parts.length > 0 ? prompt.parts : [NO_PART];
  /** What the message is made from. A reply only fits the layout it was added under. */
  const layoutKey = layout && `${layout.format}\n${minutesAgenda(layout)}`;
  const [added, setAdded] = useState<{ text: string; layoutKey: string | null }[]>([]);
  const replies = parts.map((_, i) => added[i]?.text ?? '');
  const outdated = replies.map((text, i) => text !== '' && added[i]!.layoutKey !== layoutKey);
  const [files, setFiles] = useState<Record<number, string>>({});
  const [agendaFile, setAgendaFile] = useState<string | null>(null);
  const [replyFiles, setReplyFiles] = useState<Record<number, string>>({});
  const [copied, setCopied] = useState<number[]>([]);
  /** The part whose rows the backend could not use, until its reply changes. */
  const [refused, setRefused] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const minutes = layout?.format === 'minutes';
  const done = replies.map((text, i) => isReadableReply(text) && !outdated[i]);
  const ready = layout !== null && done.every(Boolean);
  /** The one step to do next, so the dialog has a single primary button. */
  const next = parts
    .flatMap(({ part }) => [
      { part, step: 'save', done: part in files },
      { part, step: 'copy', done: copied.includes(part) },
      { part, step: 'reply', done: done[part - 1] ?? false },
    ])
    .find(({ done }) => !done);
  const variant = (part: number, step: string) =>
    layout && !ready && next?.part === part && next.step === step ? 'primary' : 'secondary';

  /** The layout the backend has. Null while the first one is not saved yet. */
  const saved = useRef({ layout: initial.layout, prompt: initial });
  /** Hands the shown layout to the backend, if it has another one, and returns the message for it. */
  const keepLayout = useCallback(async (): Promise<NotesPrompt | null> => {
    if (!layout || layout === saved.current.layout) return saved.current.prompt;
    const next = await backend.call('setNotesLayout', { meetingId, layout });
    if (next.revision !== revision) {
      onChanged();
      return null;
    }
    saved.current = { layout, prompt: next };
    setPrompt(next);
    setCopied([]);
    return next;
  }, [backend, layout, meetingId, onChanged, revision]);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      keepLayout().catch(() => setError('The format could not be saved.'));
    }, TYPING_MS);
    return () => window.clearTimeout(timer);
  }, [keepLayout]);
  const change = (next: Partial<NotesLayout>) =>
    setLayout((before) => ({ format: 'minutes', agenda: '', ...before, ...next }));

  const save = async (part: number) => {
    setError(null);
    setSaving(true);
    try {
      if (!(await keepLayout())) return;
      const result = await backend.call('saveNotesFile', { meetingId, revision, part });
      if (result.ok) setFiles((before) => ({ ...before, [part]: result.fileName }));
      else onChanged();
    } catch {
      setError('The file could not be saved. Check that the library folder is available.');
    } finally {
      setSaving(false);
    }
  };

  const pick = async (purpose: 'agenda' | 'reply', accept: (text: string) => void) => {
    setError(null);
    try {
      const picked = await backend.call('pickNotesDocument', { purpose });
      if (!picked) return null;
      if (picked.ok) {
        accept(picked.text);
        return picked.fileName;
      }
      setError(NOT_USED[picked.reason](picked.fileName));
    } catch {
      setError('The file could not be opened.');
    }
    return null;
  };

  const pickAgenda = async () => {
    const name = await pick('agenda', (agenda) => change({ agenda }));
    if (name) setAgendaFile(name);
  };
  const pickReply = async (index: number) => {
    const name = await pick('reply', (text) => setReply(index, text));
    if (name) setReplyFiles((before) => ({ ...before, [index]: name }));
  };
  const setReply = (index: number, text: string) => {
    setAdded((before) =>
      parts.map((_, i) =>
        i === index ? { text, layoutKey } : (before[i] ?? { text: '', layoutKey }),
      ),
    );
    if (refused === index + 1) setRefused(null);
  };

  const copy = async (part: number) => {
    setError(null);
    try {
      const message = (await keepLayout())?.parts[part - 1]?.message;
      if (message === undefined) return;
      await writeClipboardText(message);
      setCopied((before) => [...before, part]);
    } catch {
      setError('The message could not be copied. Open "See the message" to copy it by hand.');
    }
  };

  const add = async () => {
    setSaving(true);
    setError(null);
    try {
      if (!(await keepLayout())) return;
      const result = await backend.call('addChatNotes', {
        meetingId,
        revision,
        replies,
      });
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
      <fieldset className={styles.fieldset}>
        <legend className={styles.legend}>Notes format</legend>
        {NOTES_FORMATS.map(({ value, label, hint }) => (
          <label key={value} className={`${styles.check} ${styles.notesFormat}`}>
            <input
              type="radio"
              name="notes-format"
              checked={layout?.format === value}
              onChange={() => change({ format: value })}
            />
            <span>
              {label}
              <span className={styles.notesHint}>{hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <fieldset className={`${styles.fieldset} ${styles.notesPart}`}>
        <legend className={styles.legend}>Agenda</legend>
        <Greyed
          reason={minutes ? '' : 'Unused: only Agenda minutes follow an agenda.'}
          name="Agenda file and text"
        >
          <div className={styles.inlineActions}>
            <Button disabled={!minutes} onClick={() => void pickAgenda()}>
              Choose agenda file
            </Button>
            <span className={styles.muted} role="status">
              {agendaFile ? `From ${agendaFile}` : 'Word, PDF, email or text'}
            </span>
          </div>
          <textarea
            className={styles.input}
            rows={5}
            maxLength={20_000}
            disabled={!minutes}
            aria-label="Agenda"
            placeholder="The agenda shows here for you to check. You can also type or paste it."
            value={layout?.agenda ?? ''}
            onChange={(event) => change({ agenda: event.target.value })}
          />
        </Greyed>
        <span className={styles.notesHint}>
          The notes keep its wording and order. Scribe adds Action Items and Open Discussion at the
          end if they are missing. The notes use initials, so name the speakers first.
        </span>
      </fieldset>
      {parts.map(({ part, total, firstLine, lastLine, level }, index) => {
        const reply = replies[index] ?? '';
        const unreadable = reply.trim() !== '' && !isReadableReply(reply);
        const problem = unreadable
          ? UNREADABLE
          : outdated[index]
            ? OUTDATED
            : refused === part
              ? NOTHING_USABLE
              : null;
        const of = total > 1 ? ` to part ${part}` : '';
        return (
          <fieldset key={part} className={`${styles.fieldset} ${styles.notesPart}`}>
            <legend className={styles.legend}>
              AI chat{total > 1 && `, part ${part} of ${total}`}
            </legend>
            <div className={styles.inlineActions}>
              <Button
                variant={variant(part, 'save')}
                disabled={saving || !layout}
                onClick={() => void save(part)}
              >
                {total > 1 ? `Save file ${part}` : 'Save transcript file'}
              </Button>
              <span className={styles.muted} role="status">
                {files[part]
                  ? `Saved: ${files[part]}`
                  : total > 1
                    ? `Lines ${firstLine} to ${lastLine}`
                    : 'Opens its folder when saved'}
              </span>
            </div>
            <div className={styles.inlineActions}>
              <Button
                variant={variant(part, 'copy')}
                disabled={!layout}
                onClick={() => void copy(part)}
              >
                {total > 1 ? `Copy message ${part}` : 'Copy message'}
              </Button>
              <span className={styles.muted} role="status">
                {copied.includes(part) ? 'Copied' : ''}
              </span>
            </div>
            <p className={styles.muted}>
              Start a new chat, attach the file, paste the message and send. In ChatGPT, use{' '}
              {level === 'instant' ? 'Instant' : 'Medium'} level or higher. If no answer comes, try
              again in another new chat.
            </p>
            <div className={styles.inlineActions}>
              <Button
                variant={variant(part, 'reply')}
                disabled={!layout}
                onClick={() => void pickReply(index)}
              >
                {total > 1 ? `Choose reply file ${part}` : 'Choose reply file'}
              </Button>
              <span className={styles.muted} role="status">
                {replyFiles[index] ? `From ${replyFiles[index]}` : 'The file the AI made for you'}
              </span>
            </div>
            <textarea
              className={styles.input}
              rows={3}
              disabled={!layout}
              aria-label={`AI reply${of}`}
              aria-invalid={problem !== null}
              placeholder={`No file? Paste the reply${of} here.`}
              value={reply}
              onChange={(event) => setReply(index, event.target.value)}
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
        <summary className={styles.muted}>See the message</summary>
        <pre className={styles.notesPreview} tabIndex={0}>
          {parts.map(({ message }) => message).join('\n\n')}
        </pre>
      </details>
      {error && (
        <p role="alert" className={styles.notesError}>
          {error}
        </p>
      )}
      <div className={styles.modalActions}>
        <Button onClick={onClose}>Cancel</Button>
        <Greyed
          name="Add notes"
          placement="above"
          reason={
            ready
              ? ''
              : !layout
                ? 'Waiting: pick a notes format first.'
                : outdated.some(Boolean)
                  ? 'Outdated: the reply was made for another format or agenda.'
                  : parts.length > 1
                    ? 'Waiting: add a readable reply for every part.'
                    : 'Waiting: add the AI reply first.'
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
        </Greyed>
      </div>
    </>
  );
}
