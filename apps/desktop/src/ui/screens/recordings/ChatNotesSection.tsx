import { useCallback, useEffect, useState } from 'react';
import type { Backend, ChatNote, ChatNotes } from '@scrb/contracts';
import { Button } from '../../components/Button.tsx';
import { ActionDialog } from '../../components/Dialog.tsx';
import { Tooltip } from '../../components/Tooltip.tsx';
import { useBackend } from '../../lib/backend-context.tsx';
import { useAction } from '../../lib/use-action.ts';
import { useBackendData } from '../../lib/use-backend-data.ts';
import { DataView } from '../Screen.tsx';
import { NOTE_GROUPS, formatNotesForCopy, missingText } from './chat-notes.ts';
import { ChatNotesDialog } from './ChatNotesDialog.tsx';
import { writeClipboardText } from './clipboard.ts';
import { TimeLink } from './TimeLink.tsx';
import styles from './recordings.module.css';

interface SectionProps {
  meetingId: string;
  /** The final transcript is still being made, so there is nothing settled to copy. */
  unfinished: boolean;
  onPlay(ms: number): void;
}

/** Meeting notes the user carries to and from their own ChatGPT. */
export function ChatNotesSection({ meetingId, unfinished, onPlay }: SectionProps) {
  const backend = useBackend();
  const load = useCallback(
    (client: Backend) => client.call('getChatNotes', { meetingId }),
    [meetingId],
  );
  const { state, reload } = useBackendData(load);
  const [dialog, setDialog] = useState<'prepare' | 'delete' | null>(null);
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
    <Tooltip label={unfinished ? "Waiting: the final transcript isn't ready yet." : ''}>
      <Button
        variant={unfinished ? 'secondary' : variant}
        disabled={unfinished}
        onClick={() => setDialog('prepare')}
      >
        {label}
      </Button>
    </Tooltip>
  );
  const remove = (note: ChatNote) =>
    void run(async () => {
      await backend.call('removeChatNote', { meetingId, noteId: note.id });
      reload();
    });

  return (
    <section className={`${styles.summarySection} ${styles.notesSection}`}>
      <DataView state={state}>
        {(notes) => (
          <>
            <div className={styles.summaryBar}>
              <h3 className={styles.sectionTitle}>Meeting notes from your ChatGPT</h3>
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
                    disabled={notes.items.length === 0}
                    onClick={() =>
                      void run(async () => {
                        await writeClipboardText(formatNotesForCopy(notes)).catch(() => {
                          throw new Error('The notes could not be copied.');
                        });
                        setCopied(true);
                      })
                    }
                  >
                    {copied ? 'Copied' : 'Copy notes'}
                  </Button>
                  {prepare('Replace', 'secondary')}
                  <Button variant="danger" onClick={() => setDialog('delete')}>
                    Delete notes
                  </Button>
                </>
              )}
            </div>
            {notes ? (
              <Notes notes={notes} busy={busy} onRemove={remove} onPlay={onPlay} />
            ) : (
              <>
                <p className={styles.muted}>
                  Scribe saves a transcript file. You attach it in your own ChatGPT, then paste the
                  reply back.
                </p>
                {prepare('Prepare for ChatGPT', 'primary')}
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
            This removes the notes from ChatGPT from this meeting. The recording, the transcript and
            the summary stay.
          </p>
        </ActionDialog>
      )}
    </section>
  );
}

function Notes({
  notes,
  busy,
  onRemove,
  onPlay,
}: {
  notes: ChatNotes;
  busy: boolean;
  onRemove(note: ChatNote): void;
  onPlay(ms: number): void;
}) {
  const { items, skipped } = notes;
  return (
    <>
      <p className={styles.muted}>
        ChatGPT can be wrong or miss things. Check each item against the recording.
        {skipped > 0 &&
          ` Scribe left out ${skipped} ${skipped === 1 ? 'item' : 'items'} it couldn't match to the transcript.`}
      </p>
      {NOTE_GROUPS.map(([kind, title]) => {
        const group = items.filter((item) => item.kind === kind);
        return (
          <div key={kind}>
            <h4 className={styles.narrativeHeading}>{title}</h4>
            {group.length === 0 ? (
              <p className={styles.muted}>None listed.</p>
            ) : (
              <table className={styles.table} aria-label={title}>
                <tbody>
                  {group.map((note) => (
                    <tr key={note.id}>
                      <td className={styles.noteText}>
                        {note.text}
                        {note.missing.length > 0 && (
                          <span className={styles.badges}>
                            <span className={styles.badgeWarning}>{missingText(note.missing)}</span>
                          </span>
                        )}
                      </td>
                      <td className={styles.sourceCell}>
                        <TimeLink ms={note.sourceMs} onPlay={onPlay} />
                      </td>
                      <td>
                        <Button
                          disabled={busy}
                          aria-label={`Remove: ${note.text}`}
                          onClick={() => onRemove(note)}
                        >
                          Remove
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        );
      })}
    </>
  );
}
