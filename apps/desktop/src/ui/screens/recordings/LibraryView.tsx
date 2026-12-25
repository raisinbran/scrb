import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { matchesMeetingFilter } from '@scrb/contracts';
import type { Backend, MeetingFilter, PickedAudioFile, SearchResult } from '@scrb/contracts';
import list from '../../components/ListItem.module.css';
import { Chip } from './Chip.tsx';
import { formatPercent } from '../../lib/progress-format.ts';
import { Progress } from '../../components/Progress.tsx';
import { ICONS } from '../../components/IconButton.tsx';
import { Tooltip } from '../../components/Tooltip.tsx';
import { PlayingIndicator } from '../../components/PlayingIndicator.tsx';
import { useNowPlaying } from '../../lib/playback-context.tsx';
import { useBackend } from '../../lib/backend-context.tsx';
import { formatDurationShort, formatElapsed, formatMeetingWhen } from '../../lib/format.ts';
import { useRemembered } from '../../lib/tab-memory.ts';
import { useBackendData } from '../../lib/use-backend-data.ts';
import { DataView, EmptyState } from '../Screen.tsx';
import { SplitLayout } from '../SplitLayout.tsx';
import { FilterSearch, type Origin } from './FilterSearch.tsx';
import { Highlight } from './highlight.tsx';
import { prefersReducedMotion, useTitleScroll } from './useTitleScroll.ts';
import { seedFinalPassProgress, useFinalPassProgress } from '../../lib/final-pass-progress.ts';
import { ImportDialog, ImportPanel } from './ImportPanel.tsx';
import { STATUS_LABELS, SUMMARY_STATE_LABELS } from './labels.ts';
import styles from './recordings.module.css';

const SEARCH_DELAY_MS = 200;

interface RowProps {
  result: SearchResult;
  query: string;
  selected: boolean;
  onOpen(id: string, atMs?: number): void;
}

/** A small bar under a meeting whose final transcript is processing; empty until the first report, then fills with the real progress. */
function RowProgress({
  meetingId,
  title,
  left,
}: {
  meetingId: string;
  title: string;
  /** Where the bar starts, so it sits one row gap after the status badge. */
  left: number | null;
}) {
  const progress = useFinalPassProgress(meetingId);
  return (
    <div
      className={styles.rowProgress}
      style={left === null ? undefined : { insetInlineStart: `calc(${left}px + var(--space-2))` }}
    >
      <Progress
        label={`Final transcript processing: ${title}`}
        fraction={progress?.fraction ?? 0}
        text={progress && progress.stage !== 'queued' ? formatPercent(progress.fraction) : '—'}
        {...(progress && progress.stage !== 'queued' ? {} : { spokenText: 'Waiting to start' })}
      />
    </div>
  );
}

function MeetingRow({ result: { meeting, matches }, query, selected, onOpen }: RowProps) {
  const playing = useNowPlaying() === meeting.id;
  const status = STATUS_LABELS[meeting.status];
  const summary = SUMMARY_STATE_LABELS[meeting.summaryState];
  const snippets = matches.filter((match) => match.snippet !== null && match.startMs !== null);
  const busy = meeting.status === 'finalPassRunning';
  const { element: titleBox, hotHandlers } = useTitleScroll<HTMLSpanElement>();
  const item = useRef<HTMLLIElement>(null);
  const [barLeft, setBarLeft] = useState<number | null>(null);
  useLayoutEffect(() => {
    const row = item.current;
    const chip = row?.querySelector<HTMLElement>('[data-busy-chip]');
    if (!busy || !row || !chip) return;
    const measure = () =>
      setBarLeft(chip.getBoundingClientRect().right - row.getBoundingClientRect().left);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, [busy]);
  const titleText = (
    <span ref={titleBox} className={styles.rowTitle}>
      <Highlight text={meeting.title} query={query} />
      {playing && <PlayingIndicator className={styles.rowPlaying} />}
    </span>
  );
  return (
    <li ref={item} className={styles.row}>
      <button
        type="button"
        className={`${styles.rowMain} ${list.item}`}
        aria-current={selected ? 'true' : undefined}
        // Reduced motion never scrolls, so the full title is on the focusable row for pointer and keyboard.
        title={prefersReducedMotion() ? meeting.title : undefined}
        disabled={meeting.status === 'deleting'}
        onClick={() => onOpen(meeting.id)}
        {...hotHandlers}
      >
        {titleText}
        <span className={styles.muted}>
          {formatMeetingWhen(meeting.startedAt)} · {formatDurationShort(meeting.durationMs)}
        </span>
        <span className={styles.rowStatus}>
          <Tooltip label="Speakers" placement="above">
            <span className={`${styles.muted} ${styles.speakerCount}`}>
              <svg viewBox="0 0 24 24" aria-hidden="true" className={styles.speakerIcon}>
                <path d={ICONS.person} />
              </svg>
              <span aria-hidden="true">{meeting.speakerCount}</span>
              <span className={styles.srOnly}>
                {meeting.speakerCount === 1 ? '1 speaker' : `${meeting.speakerCount} speakers`}
              </span>
            </span>
          </Tooltip>
          {meeting.origin === 'imported' && <Chip text="Imported" className={styles.badge} />}
          {status && <Chip text={status} className={styles.badgeStrong} busy={busy} />}
          {summary && (
            <Chip
              text={summary}
              className={meeting.summaryState === 'outdated' ? styles.badgeWarning : styles.badge}
            />
          )}
        </span>
      </button>
      {busy && <RowProgress meetingId={meeting.id} title={meeting.title} left={barLeft} />}
      {snippets.map((match) => (
        <button
          key={`${match.segmentId ?? 'index'}-${match.startMs ?? 'none'}`}
          type="button"
          className={styles.snippet}
          onClick={() => onOpen(meeting.id, match.startMs as number)}
        >
          <span className={styles.time}>{formatElapsed(match.startMs as number)}</span>
          <span>
            <Highlight text={match.snippet as string} query={query} />
          </span>
        </button>
      ))}
    </li>
  );
}

interface LibraryViewProps {
  notice: string | null;
  /** The open meeting, marked in the list. */
  selectedId: string | null;
  /** The content panel beside the list. */
  children: ReactNode;
  onOpen(id: string, atMs?: number): void;
}

export function LibraryView({ notice, selectedId, onOpen, children }: LibraryViewProps) {
  const backend = useBackend();
  const searchBox = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useRemembered('library.typed', '');
  const [query, setQuery] = useState(() => typed.trim());
  const [origin, setOrigin] = useRemembered<Origin>('library.origin', '');
  const [from, setFrom] = useRemembered('library.from', '');
  const [to, setTo] = useRemembered('library.to', '');
  const [picked, setPicked] = useState<PickedAudioFile | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(typed.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        searchBox.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const load = useCallback(
    async (client: Backend): Promise<SearchResult[]> => {
      const filter: MeetingFilter = {
        ...(origin && { origin }),
        ...(from && { from }),
        ...(to && { to }),
      };
      if (query) {
        const results = await client.call('searchMeetings', { query });
        seedFinalPassProgress(
          client,
          results.map((result) => result.meeting),
        );
        return results.filter((result) => matchesMeetingFilter(result.meeting, filter));
      }
      const meetings = await client.call('listMeetings', { filter });
      seedFinalPassProgress(client, meetings);
      return meetings.map((meeting) => ({ meeting, matches: [] }));
    },
    [query, origin, from, to],
  );
  const { state, reload } = useBackendData(load);

  // The list stays beside the meeting, so closing one (or deleting it) refreshes the list.
  const lastSelected = useRef(selectedId);
  useEffect(() => {
    if (lastSelected.current !== null && selectedId === null) reload();
    lastSelected.current = selectedId;
  }, [selectedId, reload]);

  useEffect(() => {
    let status: string | undefined;
    const stops = [
      backend.on('importFinished', reload),
      backend.on('summaryOutdated', reload),
      backend.on('summaryProgress', ({ stage }) => {
        if (stage === 'done' || stage === 'failed') reload();
      }),
      backend.on('meetingChanged', reload),
      backend.on('recordingStateChanged', (recording) => {
        if (recording.status !== status) reload();
        status = recording.status;
      }),
    ];
    return () => stops.forEach((stop) => stop());
  }, [backend, reload]);

  const pickFile = async () => {
    setPickError(null);
    try {
      setPicked(await backend.call('pickAudioFile'));
    } catch (failure) {
      setPickError(failure instanceof Error ? failure.message : 'The file could not be opened.');
    }
  };

  const filtered = Boolean(query || origin || from || to);
  return (
    <SplitLayout
      title="Recordings"
      helpChapter={4}
      titleAction={
        <button
          type="button"
          className={styles.importButton}
          aria-label="Import audio file"
          onClick={() => void pickFile()}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" className={styles.importIcon}>
            <path d="M12 5v14M5 12h14" />
          </svg>
          Import
        </button>
      }
      header={
        <>
          <FilterSearch
            inputRef={searchBox}
            text={typed}
            onText={setTyped}
            origin={origin}
            from={from}
            to={to}
            onOrigin={setOrigin}
            onFrom={setFrom}
            onTo={setTo}
          />
          <div className={styles.floatSlot}>
            {notice && (
              <p role="status" className={styles.floatNote}>
                {notice}
              </p>
            )}
            {pickError && (
              <p role="alert" className={styles.floatNote}>
                {pickError}
              </p>
            )}
          </div>
        </>
      }
      list={
        <>
          <ImportPanel onOpen={onOpen} />
          <DataView state={state}>
            {(results) =>
              results.length > 0 ? (
                <ul className={`${styles.rows} ${list.list}`}>
                  {results.map((result) => (
                    <MeetingRow
                      key={result.meeting.id}
                      result={result}
                      query={query}
                      selected={result.meeting.id === selectedId}
                      onOpen={onOpen}
                    />
                  ))}
                </ul>
              ) : filtered ? (
                <EmptyState compact title="No matching recordings">
                  Try different words, or clear the filters.
                </EmptyState>
              ) : (
                <EmptyState compact title="No recordings yet">
                  Meetings you record or import will appear here.
                </EmptyState>
              )
            }
          </DataView>
        </>
      }
    >
      {children}
      {picked && <ImportDialog file={picked} onClose={() => setPicked(null)} />}
    </SplitLayout>
  );
}
