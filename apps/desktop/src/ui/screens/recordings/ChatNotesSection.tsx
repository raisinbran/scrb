import { useCallback, useEffect, useRef, useState } from 'react';
import type { Backend, ChatNotes, ChatNotesLine, NotesDetails } from '@scrb/contracts';
import { Button } from '../../components/Button.tsx';
import { ActionDialog } from '../../components/Dialog.tsx';
import { DismissButton } from '../../components/DismissButton.tsx';
import { Greyed } from '../../components/Greyed.tsx';
import { Tooltip } from '../../components/Tooltip.tsx';
import { useBackend } from '../../lib/backend-context.tsx';
import { useAction } from '../../lib/use-action.ts';
import { useBackendData } from '../../lib/use-backend-data.ts';
import { DataView } from '../Screen.tsx';
import {
  distributionOf,
  marksOf,
  missingText,
  notesAsHtml,
  notesAsText,
  splitLabel,
  type NotesHeading,
} from './chat-notes.ts';
import { ChatNotesDialog } from './ChatNotesDialog.tsx';
import { writeClipboardText } from './clipboard.ts';
import { NotesHeader } from './NotesHeader.tsx';
import { TimeLink } from './TimeLink.tsx';
import styles from './recordings.module.css';

interface SectionProps {
  meetingId: string;
  heading: NotesHeading;
  /** The final transcript is still being made, so there is nothing settled to copy. */
  unfinished: boolean;
  onPlay(ms: number): void;
}

/** Meeting notes the user carries to and from their own AI chat. */
export function ChatNotesSection({ meetingId, heading, unfinished, onPlay }: SectionProps) {
  const backend = useBackend();
  const load = useCallback(
    (client: Backend) => client.call('getChatNotes', { meetingId }),
    [meetingId],
  );
  const { state, reload } = useBackendData(load);
  const [dialog, setDialog] = useState<'prepare' | 'delete' | null>(null);
  /** Details typed since the notes were loaded. */
  const typed = useRef<NotesDetails | null>(null);
  const [savedAs, setSavedAs] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const { busy, error, run } = useAction();

  // An edited transcript makes the notes outdated.
  useEffect(
    () =>
      backend.on('transcriptChanged', (event) => {
        if (event.meetingId === meetingId) reload();
      }),
    [backend, meetingId, reload],
  );
  useEffect(() => {
    if (!copied) return undefined;
    const timer = window.setTimeout(() => setCopied(false), 2600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const prepare = (label: string, variant: 'primary' | 'secondary') => (
    <Greyed
      reason={unfinished ? "Waiting: the final transcript isn't ready yet." : ''}
      name={label}
    >
      <Button
        variant={unfinished ? 'secondary' : variant}
        disabled={unfinished}
        onClick={() => setDialog('prepare')}
      >
        {label}
      </Button>
    </Greyed>
  );
  const remove = (noteId: string) =>
    void run(async () => {
      await backend.call('removeChatNote', { meetingId, noteId });
      reload();
    });

  return (
    <section className={`${styles.summarySection} ${styles.notesSection}`}>
      <DataView state={state}>
        {(notes) => (
          <>
            <div className={styles.summaryBar}>
              <h3 className={styles.sectionTitle}>Meeting notes from your AI chat</h3>
              {notes && <span className={styles.badgeWarning}>Unchecked draft</span>}
              {notes?.outdated && (
                <Tooltip label="The transcript changed after these notes were added.">
                  <span className={styles.badgeWarning} tabIndex={0}>
                    May be outdated
                  </span>
                </Tooltip>
              )}
              <span className={styles.spacer} />
              {notes && (
                <>
                  <Button
                    disabled={notes.lines.length === 0}
                    onClick={() =>
                      void run(async () => {
                        const shown = { ...notes, details: typed.current ?? notes.details };
                        await writeClipboardText(
                          notesAsText(heading, shown),
                          notesAsHtml(heading, shown),
                        ).catch(() => {
                          throw new Error('The notes could not be copied.');
                        });
                        setCopied(true);
                      })
                    }
                  >
                    {copied ? 'Copied' : 'Copy notes'}
                  </Button>
                  <Button
                    disabled={busy || notes.lines.length === 0}
                    onClick={() =>
                      void run(async () => {
                        const file = await backend.call('saveNotesDocument', { meetingId });
                        if (file) setSavedAs(file.fileName);
                      })
                    }
                  >
                    Save as Word
                  </Button>
                  {prepare('Replace', 'secondary')}
                  <Button variant="danger" onClick={() => setDialog('delete')}>
                    Delete notes
                  </Button>
                </>
              )}
            </div>
            {notes && savedAs && (
              <p role="status" className={styles.muted}>
                Saved: {savedAs}
              </p>
            )}
            {notes ? (
              <Notes
                key={notes.addedAt}
                meetingId={meetingId}
                heading={heading}
                notes={notes}
                busy={busy}
                onTyped={(details) => (typed.current = details)}
                onRemove={remove}
                onPlay={onPlay}
              />
            ) : (
              <>
                <p className={styles.muted}>
                  Scribe saves a transcript file. You attach it in your own AI chat, such as
                  ChatGPT, then give Scribe the reply.
                </p>
                {prepare('Prepare for AI chat', 'primary')}
              </>
            )}
          </>
        )}
      </DataView>
      {error && (
        <p role="alert" className={styles.notesError}>
          {error}
        </p>
      )}
      {dialog === 'prepare' && (
        <ChatNotesDialog
          meetingId={meetingId}
          onClose={() => setDialog(null)}
          onAdded={() => {
            typed.current = null;
            setDialog(null);
            reload();
          }}
        />
      )}
      {dialog === 'delete' && (
        <ActionDialog
          title="Delete these notes?"
          confirmLabel="Delete notes"
          danger
          onCancel={() => setDialog(null)}
          onConfirm={async () => {
            await backend.call('deleteChatNotes', { meetingId });
            setDialog(null);
            reload();
          }}
        >
          <p>
            This removes the notes from the AI chat and the details you typed above them. The
            agenda, the recording, the transcript and the summary stay.
          </p>
        </ActionDialog>
      )}
    </section>
  );
}

interface NotesProps {
  meetingId: string;
  heading: NotesHeading;
  notes: ChatNotes;
  busy: boolean;
  onTyped(details: NotesDetails): void;
  onRemove(id: string): void;
  onPlay(ms: number): void;
}

function Notes({ meetingId, heading, notes, busy, onTyped, onRemove, onPlay }: NotesProps) {
  const backend = useBackend();
  const { skipped, format } = notes;
  const [details, setDetails] = useState(notes.details);
  const [failed, setFailed] = useState(false);
  const save = (next: NotesDetails) => {
    setDetails(next);
    onTyped(next);
    backend.call('updateNotesDetails', { meetingId, details: next }).then(
      () => setFailed(false),
      () => setFailed(true),
    );
  };
  const minutes = format === 'minutes';
  return (
    <>
      <p className={styles.muted}>
        AI can be wrong or miss things. Check each line against the recording.
        {skipped > 0 &&
          ` Scribe left out ${skipped} ${skipped === 1 ? 'line' : 'lines'} it couldn't match to the transcript.`}
      </p>
      {minutes && <NotesHeader heading={heading} details={details} onChange={save} />}
      {failed && (
        <p role="alert" className={styles.notesError}>
          Your last change to these details could not be saved.
        </p>
      )}
      {minutes && <h4 className={styles.narrativeHeading}>Discussion Summary:</h4>}
      <Outline notes={notes} busy={busy} onRemove={onRemove} onPlay={onPlay} />
      {minutes && (
        <p className={styles.notesText}>
          <strong>Distribution:</strong> {distributionOf(details.attendees)}
        </p>
      )}
    </>
  );
}

function Outline({
  notes: { lines, format },
  busy,
  onRemove,
  onPlay,
}: Pick<NotesProps, 'notes' | 'busy' | 'onRemove' | 'onPlay'>) {
  const marks = marksOf(lines, format);
  const text = (line: ChatNotesLine) => {
    const [label, rest] = splitLabel(line.text, format);
    return label ? (
      <>
        <strong>{label}</strong> {rest}
      </>
    ) : (
      rest
    );
  };
  return (
    <ul className={styles.outline} aria-label="Meeting notes">
      {lines.map((line, i) => {
        const heading = line.level === 0 && format !== 'minutes';
        const empty = heading && (lines[i + 1]?.level ?? 0) === 0;
        return (
          <li key={line.id} data-level={line.level} className={styles.outlineLine}>
            {marks[i] && <span className={styles.outlineMark}>{marks[i]}</span>}
            <span className={styles.outlineText}>
              {heading ? <strong>{text(line)}</strong> : text(line)}
              {empty && <span className={styles.muted}> None listed.</span>}
              {line.missing.length > 0 && (
                <span className={styles.badges}>
                  <span className={styles.badgeWarning}>{missingText(line.missing)}</span>
                </span>
              )}
            </span>
            {line.sourceMs !== null && <TimeLink ms={line.sourceMs} onPlay={onPlay} />}
            {line.kind !== 'agenda' && (
              <DismissButton
                label={`Remove: ${line.text}`}
                onClick={() => {
                  if (!busy) onRemove(line.id);
                }}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
