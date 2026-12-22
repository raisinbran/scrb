import { useEffect, useRef, useState, type ReactNode } from 'react';
import type {
  ExportContent,
  ExportFinished,
  ExportFormat,
  MeetingDetail,
  MeetingSummaryDoc,
  SummaryExportOptions,
  SummaryLength,
  TranscriptExportOptions,
} from '@scrb/contracts';
import { useBackend } from '../../lib/backend-context.tsx';
import { Modal } from './Modal.tsx';
import { Progress } from '../../components/Progress.tsx';
import { IconButton } from '../../components/IconButton.tsx';
import { readStored, writeStored } from '../../lib/stored-value.ts';
import styles from './recordings.module.css';
import css from './ExportDialog.module.css';

type OptionKey = Exclude<keyof TranscriptExportOptions, 'hideFillerWords' | 'hideRepeatedWords'>;

const TRANSCRIPT_OPTIONS: { key: OptionKey; label: string; tip?: string }[] = [
  { key: 'title', label: 'Title' },
  { key: 'date', label: 'Date' },
  { key: 'duration', label: 'Duration' },
  { key: 'speakerNames', label: 'Speaker names' },
  { key: 'timestamps', label: 'Timestamps' },
  {
    key: 'showCorrections',
    label: 'Show corrections',
    tip: 'Shows the original wording beside each corrected word. Example: “Tuesday”, then “Tuesdy” crossed out.',
  },
];

const HIDE_OPTIONS: {
  key: 'hideFillerWords' | 'hideRepeatedWords';
  label: string;
  tip: string;
}[] = [
  {
    key: 'hideFillerWords',
    label: 'Hide filler words',
    tip: 'Leaves out words like “um” and “uh”. Example: “So, um, we start” becomes “So, we start”.',
  },
  {
    key: 'hideRepeatedWords',
    label: 'Hide repeated words',
    tip: 'Keeps one copy of a word said twice in a row. Example: “I, I think” becomes “I think”.',
  },
];

const VTT_TIP =
  'WebVTT, a plain-text subtitle file with a timestamp on each line, for video players and caption tools. Transcript only.';

/** Summaries have no subtitle form, so .vtt is a transcript-only choice. */
type SummaryFormat = Exclude<ExportFormat, 'vtt'>;

/** What the dialog remembers between exports. The two hide switches follow the transcript view instead. */
const REMEMBER_KEY = 'scrb.export.last';

interface Remembered {
  transcript: boolean;
  summary: boolean;
  transcriptFormat: ExportFormat;
  summaryFormat: SummaryFormat;
  options: Record<OptionKey, boolean>;
  length: SummaryLength;
  openQuestions: boolean;
  sourceTimestamps: boolean;
}

function readRemembered(): Remembered | null {
  const raw = readStored<Partial<Remembered>>(REMEMBER_KEY);
  if (raw === null || typeof raw !== 'object') return null;
  const flag = (value: unknown, fallback: boolean) =>
    typeof value === 'boolean' ? value : fallback;
  const options = {} as Record<OptionKey, boolean>;
  for (const { key } of TRANSCRIPT_OPTIONS) {
    options[key] = flag(
      (raw.options as Record<string, unknown> | undefined)?.[key],
      key !== 'showCorrections',
    );
  }
  return {
    transcript: flag(raw.transcript, true),
    summary: flag(raw.summary, false),
    transcriptFormat:
      raw.transcriptFormat === 'pdf' || raw.transcriptFormat === 'vtt'
        ? raw.transcriptFormat
        : 'docx',
    summaryFormat: raw.summaryFormat === 'pdf' ? 'pdf' : 'docx',
    options,
    length: raw.length === 'full' ? 'full' : 'brief',
    openQuestions: flag(raw.openQuestions, true),
    sourceTimestamps: flag(raw.sourceTimestamps, true),
  };
}

function Check({
  label,
  checked,
  disabled,
  tip,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  tip?: string;
  onChange(checked: boolean): void;
}) {
  return (
    <div className={css.row}>
      <label className={css.choice}>
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled ?? false}
          onChange={(event) => onChange(event.target.checked)}
        />
        {label}
      </label>
      {tip && (
        <IconButton
          label={`About ${label.toLowerCase()}`}
          icon="info"
          tip={tip}
          disabled={disabled ?? false}
        />
      )}
    </div>
  );
}

function Section({
  legend,
  toggle,
  children,
}: {
  legend: string;
  /** Makes the heading a checkbox that switches the whole card on or off. */
  toggle?: { checked: boolean; disabled?: boolean; onChange(checked: boolean): void };
  children: ReactNode;
}) {
  return (
    <div
      role="group"
      aria-label={legend}
      className={css.section}
      data-off={(toggle && (!toggle.checked || toggle.disabled)) || undefined}
    >
      {toggle ? (
        <label className={css.legendToggle}>
          <input
            type="checkbox"
            checked={toggle.checked}
            disabled={toggle.disabled ?? false}
            onChange={(event) => toggle.onChange(event.target.checked)}
          />
          {legend}
        </label>
      ) : (
        <h3 className={css.legend}>{legend}</h3>
      )}
      {children}
    </div>
  );
}

function FormatRow({ children }: { children: ReactNode }) {
  return (
    <div className={`${css.formatRow} ${css.sub}`}>
      <span className={css.subLabel}>Format</span>
      {children}
    </div>
  );
}

function Segmented<T extends string>({
  legend,
  value,
  options,
  disabled,
  onChange,
}: {
  legend: string;
  value: T;
  disabled?: boolean;
  options: { value: T; label: string; disabled?: boolean; tip?: string }[];
  onChange(value: T): void;
}) {
  return (
    <div className={css.segmented} role="radiogroup" aria-label={legend}>
      {options.map((option) => (
        <div key={option.value} className={css.row}>
          <label className={css.segment}>
            <input
              type="radio"
              name={legend}
              checked={option.value === value}
              disabled={(disabled ?? false) || (option.disabled ?? false)}
              onChange={() => onChange(option.value)}
            />
            <span>{option.label}</span>
          </label>
          {option.tip && (
            <IconButton
              label={`About ${option.label}`}
              icon="info"
              tip={option.tip}
              disabled={(disabled ?? false) || (option.disabled ?? false)}
            />
          )}
        </div>
      ))}
    </div>
  );
}

function outcome(event: ExportFinished): Progress {
  if (event.ok) return { step: 'done', fileName: event.fileName };
  // Cancelling the save dialog is not an error: back to the options.
  return event.cancelled ? { step: 'choosing' } : { step: 'failed', message: event.message };
}

type Progress =
  | { step: 'choosing' }
  | { step: 'exporting' }
  | { step: 'done'; fileName: string; note?: string | undefined }
  | { step: 'failed'; message: string };

interface ExportDialogProps {
  meeting: MeetingDetail;
  defaultLength: SummaryLength;
  /** The transcript view's switches; each export option starts there and changes only this export. */
  hideFillerWords: boolean;
  hideRepeatedWords: boolean;
  onClose(): void;
}

export function ExportDialog({
  meeting,
  defaultLength,
  hideFillerWords,
  hideRepeatedWords,
  onClose,
}: ExportDialogProps) {
  const backend = useBackend();
  const meetingId = meeting.id;
  const hasSummary = meeting.summaryState !== 'notGenerated';
  const [summary, setSummary] = useState<MeetingSummaryDoc | null>(null);
  const [remembered] = useState(readRemembered);
  const [wantTranscript, setWantTranscript] = useState(remembered?.transcript ?? true);
  const [wantSummary, setWantSummary] = useState(hasSummary && (remembered?.summary ?? false));
  const [transcriptFormat, setTranscriptFormat] = useState<ExportFormat>(
    remembered?.transcriptFormat ?? 'docx',
  );
  const [summaryFormat, setSummaryFormat] = useState<SummaryFormat>(
    remembered?.summaryFormat ?? 'docx',
  );
  const [transcriptOptions, setTranscriptOptions] = useState<TranscriptExportOptions>({
    title: true,
    date: true,
    duration: true,
    speakerNames: true,
    timestamps: true,
    showCorrections: false,
    ...remembered?.options,
    hideFillerWords,
    hideRepeatedWords,
  });
  const [summaryOptions, setSummaryOptions] = useState<SummaryExportOptions>({
    length: remembered?.length ?? defaultLength,
    openQuestions: remembered?.openQuestions ?? true,
    sourceTimestamps: remembered?.sourceTimestamps ?? true,
  });
  const [progress, setProgress] = useState<Progress>({ step: 'choosing' });
  const [folderError, setFolderError] = useState<string | null>(null);
  /** The latest file that was really saved, which Show in folder opens. */
  const savedId = useRef<string | null>(null);
  const early = useRef<ExportFinished[]>([]);
  const waiting = useRef(new Map<string, (event: ExportFinished) => void>());

  useEffect(() => {
    if (!hasSummary) return;
    backend.call('getSummary', { meetingId }).then(setSummary, () => undefined);
  }, [backend, hasSummary, meetingId]);

  useEffect(() => {
    return backend.on('exportFinished', (event) => {
      if (event.meetingId !== meetingId) return;
      const waiter = waiting.current.get(event.exportId);
      if (waiter) waiter(event);
      else early.current.push(event);
    });
  }, [backend, meetingId]);

  const lengthAvailable = (length: SummaryLength) =>
    summary === null || summary.narrative[length] !== null;
  const summaryLength = lengthAvailable(summaryOptions.length)
    ? summaryOptions.length
    : summaryOptions.length === 'brief'
      ? 'full'
      : 'brief';

  const usesTranscript = wantTranscript;
  const usesSummary = wantSummary;
  const nothingChosen = !usesTranscript && !usesSummary;

  /** One file per card. Matching formats go out as one combined document, as before. */
  const jobs = (): { content: ExportContent; format: ExportFormat }[] => {
    if (usesTranscript && usesSummary && transcriptFormat === summaryFormat) {
      return [{ content: 'both', format: transcriptFormat }];
    }
    return [
      ...(usesTranscript ? [{ content: 'transcript' as const, format: transcriptFormat }] : []),
      ...(usesSummary ? [{ content: 'summary' as const, format: summaryFormat }] : []),
    ];
  };

  const runJob = async (job: { content: ExportContent; format: ExportFormat }) => {
    const response = await backend.call('exportMeeting', {
      meetingId,
      content: job.content,
      format: job.format,
      transcript: transcriptOptions,
      summary: { ...summaryOptions, length: summaryLength },
    });
    // The finished event can arrive before this response.
    const arrived = early.current.find((event) => event.exportId === response.exportId);
    if (arrived) return arrived;
    return new Promise<ExportFinished>((resolve) => {
      waiting.current.set(response.exportId, resolve);
    });
  };

  const start = async () => {
    const queue = jobs();
    if (queue.length === 0) return;
    const shown = transcriptOptions;
    writeStored(REMEMBER_KEY, {
      transcript: usesTranscript,
      summary: usesSummary,
      transcriptFormat,
      summaryFormat,
      options: {
        title: shown.title,
        date: shown.date,
        duration: shown.duration,
        speakerNames: shown.speakerNames,
        timestamps: shown.timestamps,
        showCorrections: shown.showCorrections,
      },
      length: summaryLength,
      openQuestions: summaryOptions.openQuestions,
      sourceTimestamps: summaryOptions.sourceTimestamps,
    } satisfies Remembered);
    setProgress({ step: 'exporting' });
    try {
      const saved: string[] = [];
      // A later file that is cancelled or fails must not hide the earlier one that was saved.
      const partial = (job: { content: ExportContent }, why: string) =>
        setProgress({
          step: 'done',
          fileName: saved.join(' and '),
          note: `The ${job.content} was not saved.${why}`,
        });
      for (const job of queue) {
        let event: ExportFinished;
        try {
          event = await runJob(job);
        } catch (failure) {
          if (saved.length === 0) throw failure;
          partial(job, failure instanceof Error ? ` ${failure.message}` : '');
          return;
        }
        if (!event.ok) {
          if (saved.length === 0) setProgress(outcome(event));
          else partial(job, event.cancelled ? '' : ` ${event.message}`);
          return;
        }
        saved.push(event.fileName);
        savedId.current = event.exportId;
      }
      setProgress({ step: 'done', fileName: saved.join(' and ') });
    } catch (failure) {
      setProgress({
        step: 'failed',
        message: failure instanceof Error ? failure.message : 'The export could not start.',
      });
    }
  };

  const openFolder = () => {
    setFolderError(null);
    if (savedId.current === null) return;
    backend
      .call('revealExport', { exportId: savedId.current })
      .catch(() => setFolderError('The folder could not be opened.'));
  };

  if (progress.step === 'exporting') {
    return (
      <Modal title="Export meeting">
        <p role="status">Choose where to save…</p>
        <Progress label="Export progress" />
      </Modal>
    );
  }

  if (progress.step === 'done') {
    return (
      <Modal title="Export meeting" onClose={onClose}>
        <p role="status">Saved {progress.fileName}.</p>
        {progress.note && <p role="alert">{progress.note}</p>}
        {folderError && <p role="alert">{folderError}</p>}
        <div className={styles.modalActions}>
          <button type="button" className={styles.button} onClick={onClose}>
            Close
          </button>
          <button type="button" data-autofocus className={styles.primary} onClick={openFolder}>
            Show in folder
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Export meeting" onClose={onClose}>
      {progress.step === 'failed' && (
        <p role="alert" className={styles.bannerDanger}>
          {progress.message}
        </p>
      )}
      <Section
        legend="Transcript"
        toggle={{ checked: wantTranscript, onChange: setWantTranscript }}
      >
        <div className={css.sub}>
          <div className={css.grid}>
            {TRANSCRIPT_OPTIONS.map(({ key, label, tip }) => (
              <Check
                key={key}
                label={label}
                checked={transcriptOptions[key]}
                disabled={!usesTranscript}
                {...(tip ? { tip } : {})}
                onChange={(checked) =>
                  setTranscriptOptions({ ...transcriptOptions, [key]: checked })
                }
              />
            ))}
            {HIDE_OPTIONS.map(({ key, label, tip }) => (
              <Check
                key={key}
                label={label}
                checked={transcriptOptions[key] === true}
                disabled={!usesTranscript}
                tip={tip}
                onChange={(checked) =>
                  setTranscriptOptions({ ...transcriptOptions, [key]: checked })
                }
              />
            ))}
          </div>
        </div>
        <FormatRow>
          <Segmented<ExportFormat>
            legend="Transcript format"
            value={transcriptFormat}
            disabled={!usesTranscript}
            onChange={setTranscriptFormat}
            options={[
              { value: 'docx', label: '.docx' },
              { value: 'pdf', label: '.pdf' },
              { value: 'vtt', label: '.vtt', tip: VTT_TIP },
            ]}
          />
        </FormatRow>
      </Section>
      <Section
        legend="Summary"
        toggle={{ checked: wantSummary, disabled: !hasSummary, onChange: setWantSummary }}
      >
        <div className={css.sub}>
          <Segmented<SummaryLength>
            legend="Length"
            value={summaryLength}
            disabled={!usesSummary}
            onChange={(length) => setSummaryOptions({ ...summaryOptions, length })}
            options={[
              {
                value: 'brief',
                label: 'Brief',
                disabled: !lengthAvailable('brief'),
                tip: 'A short overview of the meeting in a few paragraphs.',
              },
              {
                value: 'full',
                label: 'Full',
                disabled: !lengthAvailable('full'),
                tip: 'The detailed summary, covering every main topic, key decision and project development.',
              },
            ]}
          />
          <div className={css.grid}>
            <Check
              label="Open questions"
              tip="Adds a list of questions the meeting left unanswered."
              checked={summaryOptions.openQuestions}
              disabled={!usesSummary}
              onChange={(openQuestions) => setSummaryOptions({ ...summaryOptions, openQuestions })}
            />
            <Check
              label="Source timestamps"
              tip="Shows when in the meeting each point was said. Example: “Move the launch to May (12:40)”."
              checked={summaryOptions.sourceTimestamps}
              disabled={!usesSummary}
              onChange={(sourceTimestamps) =>
                setSummaryOptions({ ...summaryOptions, sourceTimestamps })
              }
            />
          </div>
          <p className={css.note}>Action items and decision tables are always included.</p>
        </div>
        <FormatRow>
          <Segmented<SummaryFormat>
            legend="Summary format"
            value={summaryFormat}
            disabled={!usesSummary}
            onChange={setSummaryFormat}
            options={[
              { value: 'docx', label: '.docx' },
              { value: 'pdf', label: '.pdf' },
            ]}
          />
        </FormatRow>
      </Section>
      <div className={styles.modalActions}>
        {/* The hint lives in the button row, which is always there, so showing it moves nothing. */}
        <p className={css.hint} role="status">
          {nothingChosen
            ? 'Choose something to include.'
            : !hasSummary
              ? 'Generate a summary to export it.'
              : ''}
        </p>
        <button type="button" className={styles.button} onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          data-autofocus
          className={styles.primary}
          disabled={nothingChosen}
          onClick={() => void start()}
        >
          {progress.step === 'failed' ? 'Try again' : 'Export'}
        </button>
      </div>
    </Modal>
  );
}
