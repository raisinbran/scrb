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

/** What the dialog remembers between exports. The two hide switches follow the transcript view instead. */
const REMEMBER_KEY = 'scrb.export.last';

interface Remembered {
  transcript: boolean;
  summary: boolean;
  format: ExportFormat;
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
    format: raw.format === 'pdf' || raw.format === 'vtt' ? raw.format : 'docx',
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
      {tip && <IconButton label={`About ${label.toLowerCase()}`} icon="info" tip={tip} />}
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
    <div role="group" aria-label={legend} className={css.section}>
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
            <IconButton label={`About ${option.label}`} icon="info" tip={option.tip} />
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
  | { step: 'done'; fileName: string }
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
  const [format, setFormat] = useState<ExportFormat>(
    remembered?.format === 'vtt' && remembered.summary ? 'docx' : (remembered?.format ?? 'docx'),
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
  const exportId = useRef<string | null>(null);
  const early = useRef<ExportFinished[]>([]);

  useEffect(() => {
    if (!hasSummary) return;
    backend.call('getSummary', { meetingId }).then(setSummary, () => undefined);
  }, [backend, hasSummary, meetingId]);

  useEffect(() => {
    const finish = (event: ExportFinished) => setProgress(outcome(event));
    return backend.on('exportFinished', (event) => {
      if (event.meetingId !== meetingId) return;
      if (exportId.current === event.exportId) finish(event);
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
  const content: ExportContent | null =
    usesTranscript && usesSummary
      ? 'both'
      : usesTranscript
        ? 'transcript'
        : usesSummary
          ? 'summary'
          : null;
  // WebVTT holds the transcript only, so it is unavailable once a summary is included.
  const effectiveFormat: ExportFormat = usesSummary && format === 'vtt' ? 'docx' : format;

  const start = async () => {
    if (content === null) return;
    const shown = transcriptOptions;
    writeStored(REMEMBER_KEY, {
      transcript: usesTranscript,
      summary: usesSummary,
      format: effectiveFormat,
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
      const response = await backend.call('exportMeeting', {
        meetingId,
        content,
        format: effectiveFormat,
        transcript: transcriptOptions,
        summary: { ...summaryOptions, length: summaryLength },
      });
      exportId.current = response.exportId;
      // The finished event can arrive before this response.
      const arrived = early.current.find((event) => event.exportId === response.exportId);
      if (arrived) setProgress(outcome(arrived));
    } catch (failure) {
      setProgress({
        step: 'failed',
        message: failure instanceof Error ? failure.message : 'The export could not start.',
      });
    }
  };

  const openFolder = () => {
    setFolderError(null);
    if (exportId.current === null) return;
    backend
      .call('revealExport', { exportId: exportId.current })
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
        <div className={css.grid}>
          {TRANSCRIPT_OPTIONS.map(({ key, label, tip }) => (
            <Check
              key={key}
              label={label}
              checked={transcriptOptions[key]}
              disabled={!usesTranscript}
              {...(tip ? { tip } : {})}
              onChange={(checked) => setTranscriptOptions({ ...transcriptOptions, [key]: checked })}
            />
          ))}
          {HIDE_OPTIONS.map(({ key, label, tip }) => (
            <Check
              key={key}
              label={label}
              checked={transcriptOptions[key] === true}
              disabled={!usesTranscript}
              tip={tip}
              onChange={(checked) => setTranscriptOptions({ ...transcriptOptions, [key]: checked })}
            />
          ))}
        </div>
      </Section>
      <Section
        legend="Summary"
        toggle={{ checked: wantSummary, disabled: !hasSummary, onChange: setWantSummary }}
      >
        <Segmented<SummaryLength>
          legend="Length"
          value={summaryLength}
          disabled={!usesSummary}
          onChange={(length) => setSummaryOptions({ ...summaryOptions, length })}
          options={[
            { value: 'brief', label: 'Brief', disabled: !lengthAvailable('brief') },
            { value: 'full', label: 'Full', disabled: !lengthAvailable('full') },
          ]}
        />
        <div className={css.grid}>
          <Check
            label="Open questions"
            checked={summaryOptions.openQuestions}
            disabled={!usesSummary}
            onChange={(openQuestions) => setSummaryOptions({ ...summaryOptions, openQuestions })}
          />
          <Check
            label="Source timestamps"
            checked={summaryOptions.sourceTimestamps}
            disabled={!usesSummary}
            onChange={(sourceTimestamps) =>
              setSummaryOptions({ ...summaryOptions, sourceTimestamps })
            }
          />
        </div>
        <p className={styles.muted}>Action-item and decision tables are always included.</p>
      </Section>
      <Section legend="Format">
        <Segmented<ExportFormat>
          legend="Format"
          value={effectiveFormat}
          onChange={setFormat}
          options={[
            { value: 'docx', label: '.docx' },
            { value: 'pdf', label: '.pdf' },
            { value: 'vtt', label: '.vtt', disabled: usesSummary, tip: VTT_TIP },
          ]}
        />
        <p className={styles.muted}>
          .vtt is for the transcript only; summaries export as .docx or .pdf.
        </p>
      </Section>
      {/* One line is always reserved, so a hint appearing moves nothing. */}
      <p className={css.hint} role="status">
        {content === null
          ? 'Choose something to include.'
          : !hasSummary
            ? 'Generate a summary to export it.'
            : ''}
      </p>
      <div className={styles.modalActions}>
        <button type="button" className={styles.button} onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          data-autofocus
          className={styles.primary}
          disabled={content === null}
          onClick={() => void start()}
        >
          {progress.step === 'failed' ? 'Try again' : 'Export'}
        </button>
      </div>
    </Modal>
  );
}
