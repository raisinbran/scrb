import { useState } from 'react';
import type { NotesAttendee, NotesDetails } from '@scrb/contracts';
import { Button } from '../../components/Button.tsx';
import { DismissButton } from '../../components/DismissButton.tsx';
import { notesWhen, type NotesHeading } from './chat-notes.ts';
import styles from './recordings.module.css';

/** Reads as text until it is pointed at or focused. Saves on leaving it or pressing Enter. */
function InlineField({
  label,
  value,
  onSave,
}: {
  label: string;
  value: string;
  onSave(value: string): void;
}) {
  const [draft, setDraft] = useState(value);
  return (
    <input
      className={styles.inlineField}
      aria-label={label}
      placeholder="Add"
      maxLength={300}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        const next = draft.trim();
        setDraft(next);
        if (next !== value) onSave(next);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
      }}
    />
  );
}

interface HeaderProps {
  heading: NotesHeading;
  details: NotesDetails;
  onChange(details: NotesDetails): void;
}

/** The top of agenda minutes. Scribe fills in what it knows and the user types the rest. */
export function NotesHeader({ heading, details, onChange }: HeaderProps) {
  const { attendees } = details;
  const setPerson = (at: number, change: Partial<NotesAttendee>) =>
    onChange({ ...details, attendees: attendees.with(at, { ...attendees[at]!, ...change }) });
  const field = (label: string, key: 'location' | 'facilitator' | 'noteTaker') => (
    <div className={styles.notesField}>
      <dt>{label}:</dt>
      <dd>
        <InlineField
          label={label}
          value={details[key]}
          onSave={(value) => onChange({ ...details, [key]: value })}
        />
      </dd>
    </div>
  );
  return (
    <>
      <div>
        <h4 className={styles.narrativeHeading}>MEETING NOTES</h4>
        <dl className={styles.notesFields}>
          <div className={styles.notesField}>
            <dt>Subject:</dt>
            <dd>{heading.title}</dd>
          </div>
          <div className={styles.notesField}>
            <dt>Date/Time:</dt>
            <dd>{notesWhen(heading.startedAt)}</dd>
          </div>
          {field('Location', 'location')}
          {field('Meeting facilitator', 'facilitator')}
          {field('Note taker(s)', 'noteTaker')}
        </dl>
      </div>
      <table className={`${styles.table} ${styles.attendees}`}>
        <thead>
          <tr>
            <th scope="col">
              <span className={styles.srOnly}>Present</span>
            </th>
            <th scope="col">Meeting attendees</th>
            <th scope="col">Representing</th>
            <th scope="col">Email</th>
            <td />
          </tr>
        </thead>
        <tbody>
          {attendees.map((person, at) => {
            const who = person.name || 'new attendee';
            return (
              <tr key={`${attendees.length}-${at}`}>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`${who} was present`}
                    checked={person.present}
                    onChange={(event) => setPerson(at, { present: event.target.checked })}
                  />
                </td>
                <td>
                  <span className={styles.attendeeName}>
                    <InlineField
                      label={`Name of ${who}`}
                      value={person.name}
                      onSave={(name) => setPerson(at, { name })}
                    />
                    {person.initials && <span>({person.initials})</span>}
                  </span>
                </td>
                <td>
                  <InlineField
                    label={`${who} represents`}
                    value={person.representing}
                    onSave={(representing) => setPerson(at, { representing })}
                  />
                </td>
                <td>
                  <InlineField
                    label={`Email of ${who}`}
                    value={person.email}
                    onSave={(email) => setPerson(at, { email })}
                  />
                </td>
                <td>
                  <DismissButton
                    label={`Remove ${who}`}
                    onClick={() =>
                      onChange({ ...details, attendees: attendees.filter((_, i) => i !== at) })
                    }
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <Button
        onClick={() =>
          onChange({
            ...details,
            attendees: [
              ...attendees,
              { name: '', initials: '', representing: '', email: '', present: true },
            ],
          })
        }
      >
        Add attendee
      </Button>
    </>
  );
}
