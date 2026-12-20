import { TeachingToast } from '../../components/TeachingToast.tsx';
import { noteOptionalDismiss, useNotificationEnabled } from '../../lib/notification-prefs.ts';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import type { AppSettings, Backend, MeetingDetail } from '@scrb/contracts';
import { useBackend } from '../../lib/backend-context.tsx';
import { formatDuration, formatElapsed, formatMeetingWhen } from '../../lib/format.ts';
import { readStored, writeStored } from '../../lib/stored-value.ts';
import { useBackendData } from '../../lib/use-backend-data.ts';
import { DataView } from '../Screen.tsx';
import { CopyTranscriptAction } from './CopyTranscriptAction.tsx';
import { AudioExportDialog } from './AudioExportDialog.tsx';
import { audioExportCommands } from './audio-export-draft.ts';
import { ExportDialog } from './ExportDialog.tsx';
import { HideWordsMenu } from './HideWordsMenu.tsx';
import { ImportNotices } from './ImportPanel.tsx';
import { Modal } from './Modal.tsx';
import { ScreenLink } from '../../lib/navigation.tsx';
import { PopupBanner, PopupLayer } from '../../components/PopupBanner.tsx';
import { ProcessingBanner } from './ProcessingBanner.tsx';
import { SummaryTab } from './SummaryTab.tsx';
import { MeetingSpeakersTab } from '../speakers/MeetingSpeakers.tsx';
import {
  EDITOR_MARK,
  TranscriptTab,
  gapLabel,
  visibleTimelineGaps,
  type JumpTarget,
  type TranscriptEditing,
} from './TranscriptTab.tsx';
import { Chip } from './Chip.tsx';
import { STATUS_LABELS, SUMMARY_STATE_LABELS, isUnfinished } from './labels.ts';
import { useMeetingPlayback } from '../../lib/playback-context.tsx';
import type { Playback } from './use-playback.ts';
import { useMeetingUndo } from './use-meeting-undo.ts';
import { useTranscript } from './use-transcript.ts';
import { SkipButton } from '../../components/SkipButton.tsx';
import { ICONS, IconButton } from '../../components/IconButton.tsx';
import { DENSITY_LABEL, densityTip, useTranscriptDensity } from '../../lib/transcript-density.ts';
import { Progress } from '../../components/Progress.tsx';
import { Tooltip } from '../../components/Tooltip.tsx';
import { PLAYBACK_RATES, rateLabel } from '../../lib/playback-level.ts';
import { MenuButton } from '../../components/Menu.tsx';
import styles from './recordings.module.css';

const TAB_KEY = 'scrb.recordings.tab';
const TABS = ['Transcript', 'Summary', 'Speakers', 'Audio'] as const;
type Tab = (typeof TABS)[number];
const SKIP_MS = 15_000;
const MIN_FONT_PX = 11;
const MAX_FONT_PX = 28;
const HINT_KEY = 'scrb.recordings.editHintDismissed';

function movePlayback(playback: Playback, durationMs: number, target: number) {
  const clamped = Math.min(durationMs, Math.max(0, target));
  if (playback.isPlaying) playback.play(clamped);
  else playback.setPosition(clamped);
}

/**
 * Keys that belong to the focused control, so the player shortcuts must leave them alone. Buttons
 * own nothing: after a click the focus stays on the button, and Space must still play or pause.
 */
function ownsKeys(target: EventTarget | null, key: string): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target.closest(`[role="dialog"], [${EDITOR_MARK}]`)) return true;
  // The tabs keep their arrow keys; Space on a tab must still play or pause.
  if (key !== ' ' && target.closest('[role="tablist"]')) return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag !== 'INPUT') return false;
  const type = (target as HTMLInputElement).type;
  // The volume slider keeps its arrow keys; Space still plays or pauses.
  if (type === 'range') return key !== ' ' && target.hasAttribute('data-owns-arrows');
  if (type === 'checkbox' || type === 'radio') return key === ' ';
  return true;
}

/** Space plays or pauses; Left and Right skip by 15 s. */
function usePlayerKeys(meeting: MeetingDetail, playback: Playback, enabled: boolean) {
  const latest = useRef({ meeting, playback });
  useEffect(() => {
    latest.current = { meeting, playback };
  });
  useEffect(() => {
    if (!enabled || !meeting.hasAudio) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      const { key } = event;
      if (key !== ' ' && key !== 'ArrowLeft' && key !== 'ArrowRight') return;
      if (ownsKeys(event.target, key)) return;
      const { meeting: current, playback: audio } = latest.current;
      event.preventDefault();
      if (key === ' ') {
        // Holding the key repeats keydown; one press is one toggle.
        if (event.repeat) return;
        if (audio.isPlaying) audio.pause();
        else audio.play(audio.positionMs);
      } else {
        const delta = key === 'ArrowRight' ? SKIP_MS : -SKIP_MS;
        movePlayback(audio, current.durationMs, audio.positionMs + delta);
      }
    };
    // A button presses on Space's key-up in some browsers, so that must not click it either.
    const onKeyUp = (event: globalThis.KeyboardEvent) => {
      if (event.key === ' ' && !ownsKeys(event.target, ' ')) event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [enabled, meeting.hasAudio]);
}

/** The Transcript tools are at most this many buttons (undo, redo, smaller, larger, density). */
const TOOL_COUNT = 7;

/**
 * True when the tab buttons and the transcript tools no longer fit one row, so the tabs become one
 * dropdown (never a second row). The width a full row needs is measured while it is shown and kept,
 * and the tools' width is remembered so every tab makes the same choice: nothing shifts on a switch.
 */
function useCollapseTabs(
  row: { current: HTMLElement | null },
  tools: { current: HTMLElement | null },
  tab: string,
): { collapsed: boolean; compactHide: boolean } {
  const [collapsed, setCollapsed] = useState(false);
  const [compactHide, setCompactHide] = useState(false);
  const compactNow = useRef(false);
  const needed = useRef(0);
  const toolsWidth = useRef(0);
  useLayoutEffect(() => {
    const element = row.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const style = getComputedStyle(element);
      const gap = parseFloat(style.columnGap) || 0;
      // The two Hide buttons fold into one menu button when the row is tight, before tabs collapse.
      const extra = (parseFloat(style.getPropertyValue('--control-height')) || 0) + gap;
      if (tools.current) {
        toolsWidth.current = tools.current.offsetWidth + (compactNow.current ? extra : 0);
      } else if (toolsWidth.current === 0) {
        // Not shown yet (another tab): assume a full set of square buttons, so every tab decides alike.
        const side = parseFloat(style.getPropertyValue('--control-height')) || 0;
        toolsWidth.current = TOOL_COUNT * side + (TOOL_COUNT - 1) * gap;
      }
      const tabs = [...element.querySelectorAll<HTMLElement>('[role="tab"]')];
      if (tabs.length > 0) {
        const tabsWidth = tabs.reduce((sum, tab) => sum + tab.offsetWidth, 0) + gap * tabs.length;
        needed.current = tabsWidth + toolsWidth.current;
      }
      if (needed.current > 0) {
        const compact = element.clientWidth < needed.current;
        compactNow.current = compact;
        setCompactHide(compact);
        setCollapsed(element.clientWidth < needed.current - extra);
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [row, tools, tab]);
  return { collapsed, compactHide };
}

/** Below this player width the volume track moves into a popover so the seek track keeps its room. */
const COMPACT_PLAYER_PX = 460;
/** Below this width the total duration is dropped from the time too (it stays for screen readers). */
const TIGHT_PLAYER_PX = 320;

/** True while the element is narrower than `limit` px. Starts wide where ResizeObserver is missing. */
function useNarrow(ref: { current: HTMLElement | null }, limit: number): boolean {
  const [narrow, setNarrow] = useState(false);
  // A layout effect, so the first measure lands before the first paint and a narrow panel never
  // shows the wide layout, not even for a frame.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    // Without layout (tests) the width is 0: stay wide.
    setNarrow(element.clientWidth > 0 && element.clientWidth < limit);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setNarrow(entry.contentRect.width < limit);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, limit]);
  return narrow;
}

function VolumeSlider({
  playback,
  className,
}: {
  playback: Playback;
  className?: string | undefined;
}) {
  const { volume, muted } = playback;
  return (
    <input
      type="range"
      className={className ?? styles.volume}
      data-owns-arrows=""
      aria-label="Volume"
      aria-valuetext={muted ? 'Muted' : `${Math.round(volume * 100)}%`}
      min={0}
      max={100}
      step={5}
      value={Math.round(volume * 100)}
      onChange={(event) => playback.setVolume(Number(event.target.value) / 100)}
    />
  );
}

/** Narrow players: one volume button that opens a small panel with Mute and the volume track. */
function VolumePopover({ playback }: { playback: Playback }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  const { muted } = playback;
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <span ref={wrap} className={styles.volumeWrap}>
      <IconButton
        className={styles.muteButton}
        label="Volume"
        icon={muted ? 'speakerOff' : 'speaker'}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      />
      {open && (
        <div className={styles.volumePanel} role="group" aria-label="Volume">
          <IconButton
            className={styles.muteButton}
            label={muted ? 'Unmute' : 'Mute'}
            icon={muted ? 'speakerOff' : 'speaker'}
            aria-pressed={muted}
            onClick={playback.toggleMute}
          />
          <VolumeSlider playback={playback} className={styles.volumePanelSlider} />
        </div>
      )}
    </span>
  );
}

function PlayerBar({ meeting, playback }: { meeting: MeetingDetail; playback: Playback }) {
  const { positionMs, isPlaying, play, pause, muted, rate } = playback;
  const { durationMs } = meeting;
  const root = useRef<HTMLDivElement>(null);
  const compact = useNarrow(root, COMPACT_PLAYER_PX);
  const tight = useNarrow(root, TIGHT_PLAYER_PX);
  const move = (target: number) => movePlayback(playback, durationMs, target);
  return (
    <div
      ref={root}
      className={styles.player}
      role="group"
      aria-label="Audio player"
      data-compact={compact ? '' : undefined}
    >
      <IconButton
        className={styles.transport}
        label={isPlaying ? 'Pause' : 'Play'}
        icon={isPlaying ? 'pause' : 'play'}
        disabled={!meeting.hasAudio}
        onClick={() => (isPlaying ? pause() : play(positionMs))}
      />
      <SkipButton
        className={styles.transport}
        direction="back"
        disabled={!meeting.hasAudio}
        onClick={() => move(positionMs - SKIP_MS)}
      />
      <SkipButton
        className={styles.transport}
        direction="forward"
        disabled={!meeting.hasAudio}
        onClick={() => move(positionMs + SKIP_MS)}
      />
      <input
        type="range"
        className={styles.slider}
        aria-label="Playback position"
        disabled={!meeting.hasAudio}
        aria-valuetext={formatElapsed(positionMs)}
        min={0}
        max={durationMs}
        step={1000}
        value={positionMs}
        onChange={(event) => move(Number(event.target.value))}
      />
      <span className={`${styles.time} ${styles.playerTime}`}>
        {formatElapsed(positionMs)}
        <span className={tight ? styles.srOnly : undefined}> / {formatElapsed(durationMs)}</span>
      </span>
      <MenuButton
        label={`Playback speed ${rateLabel(rate)}`}
        className={`${styles.button} ${styles.rateButton}`}
        placement="above"
        disabled={!meeting.hasAudio}
        menuWidth="trigger"
        compact
        tip="Speed"
        items={PLAYBACK_RATES.map((step) => ({
          label: rateLabel(step),
          checked: step === rate,
          onSelect: () => playback.setRate(step),
        }))}
      >
        {rateLabel(rate)}
      </MenuButton>
      {compact ? (
        <VolumePopover playback={playback} />
      ) : (
        <>
          <IconButton
            className={styles.muteButton}
            label={muted ? 'Unmute' : 'Mute'}
            icon={muted ? 'speakerOff' : 'speaker'}
            aria-pressed={muted}
            onClick={playback.toggleMute}
          />
          <VolumeSlider playback={playback} />
        </>
      )}
      {playback.error && <span role="alert">{playback.error}</span>}
    </div>
  );
}

function AudioTab({ meeting, onOpenAudio }: { meeting: MeetingDetail; onOpenAudio(): void }) {
  const { gaps, durationMs, origin } = meeting;
  const visibleGaps = visibleTimelineGaps(gaps);
  return (
    <div className={styles.audio}>
      <section className={styles.summarySection}>
        <h3 className={styles.sectionTitle}>Tracks</h3>
        {origin === 'imported' ? (
          <p>One meeting track, converted from the imported file. The original is unchanged.</p>
        ) : (
          <ul className={styles.plainList}>
            <li>Your microphone</li>
            <li>Meeting audio</li>
          </ul>
        )}
        <button type="button" className={styles.button} onClick={onOpenAudio}>
          Open audio folder
        </button>
      </section>
      <section className={styles.summarySection}>
        <h3 className={styles.sectionTitle}>Timeline</h3>
        <div className={styles.timeline} aria-hidden="true">
          {visibleGaps.map((gap) => (
            <span
              key={gap.startMs}
              className={styles.timelineGap}
              style={{
                left: `${(gap.startMs / durationMs) * 100}%`,
                width: `${Math.max(0.5, ((gap.endMs - gap.startMs) / durationMs) * 100)}%`,
              }}
            />
          ))}
        </div>
        {!meeting.hasAudio ? (
          <p className={styles.muted}>No saved audio is available for playback.</p>
        ) : visibleGaps.length === 0 ? (
          <p className={styles.muted}>No gaps are recorded in the audio timeline.</p>
        ) : (
          <ul className={styles.plainList}>
            {visibleGaps.map((gap) => (
              <li key={gap.startMs}>{gapLabel(gap)}</li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** Looks like a heading; click to edit in place. Enter or leaving the field saves, Escape cancels. */
function MeetingTitle({
  title,
  readOnly,
  onSave,
}: {
  title: string;
  readOnly: boolean;
  onSave(title: string): Promise<void>;
}) {
  const [draft, setDraft] = useState(title);
  const [error, setError] = useState<string | null>(null);

  const [seen, setSeen] = useState(title);
  if (seen !== title) {
    setSeen(title);
    setDraft(title);
  }

  const commit = () => {
    const next = draft.trim();
    if (!next) {
      setDraft(title);
      setError('A meeting needs a title.');
      return;
    }
    if (next === title) {
      setDraft(title);
      return;
    }
    setError(null);
    onSave(next).catch((failure: unknown) => {
      setDraft(title);
      setError(failure instanceof Error ? failure.message : 'The title could not be saved.');
    });
  };

  return (
    <div className={styles.titleWrap}>
      <input
        className={styles.meetingTitle}
        aria-label="Meeting title"
        value={draft}
        readOnly={readOnly}
        maxLength={200}
        onChange={(event) => {
          setDraft(event.target.value);
          setError(null);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            // A valid title leaves the field, which saves it through onBlur; an empty one stays so its error shows.
            if (draft.trim()) event.currentTarget.blur();
            else commit();
          } else if (event.key === 'Escape') {
            setDraft(title);
            setError(null);
          }
        }}
        onBlur={commit}
      />
      {error && (
        <div className={styles.titleErrorSlot}>
          <p role="alert" className={styles.titleError}>
            {error}
          </p>
        </div>
      )}
    </div>
  );
}

/** `datetime-local` takes the computer's own date and time, written without a zone. */
function toLocalInput(iso: string): string {
  const date = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Shows the start date and time as text; click it to edit. Enter or leaving saves, Escape cancels. */
function MeetingDate({
  startedAt,
  readOnly,
  onSave,
}: {
  startedAt: string;
  readOnly: boolean;
  onSave(startedAt: string): Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const cancelled = useRef(false);
  const refocus = useRef(false);
  const button = useRef<HTMLButtonElement>(null);
  const label = formatMeetingWhen(startedAt);

  useEffect(() => {
    if (!editing && refocus.current) {
      refocus.current = false;
      button.current?.focus();
    }
  }, [editing]);

  if (!editing) {
    return (
      <>
        {readOnly ? (
          <span>{label}</span>
        ) : (
          <button
            ref={button}
            type="button"
            className={styles.dateButton}
            aria-label={`Meeting date and time: ${label}. Edit`}
            onClick={() => {
              setDraft(toLocalInput(startedAt));
              setError(null);
              setEditing(true);
            }}
          >
            {label}
          </button>
        )}
        {error && (
          <span role="alert" className={styles.dateError}>
            {error}
          </span>
        )}
      </>
    );
  }

  const commit = () => {
    setEditing(false);
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
    const next = new Date(draft);
    if (!draft || Number.isNaN(next.getTime())) {
      setError('Enter a valid date and time.');
      return;
    }
    if (draft === toLocalInput(startedAt)) return;
    onSave(next.toISOString()).catch((failure: unknown) =>
      setError(failure instanceof Error ? failure.message : 'The date could not be saved.'),
    );
  };

  return (
    <input
      type="datetime-local"
      autoFocus
      className={styles.dateInput}
      aria-label="Meeting date and time"
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === 'Escape') {
          refocus.current = true;
          cancelled.current = event.key === 'Escape';
          event.currentTarget.blur();
        }
      }}
      onBlur={commit}
    />
  );
}

type DeleteStep =
  | { step: 'confirming' }
  | { step: 'deleting' }
  | { step: 'incomplete'; remaining: string[] }
  | { step: 'failed'; message: string };

function deletedNotice(
  title: string,
  removed: { profiles: number; terms: number } | undefined,
): string {
  const base = `Deleted ${title}.`;
  if (!removed || removed.profiles + removed.terms === 0) return base;
  const parts = [
    removed.profiles > 0 &&
      `${removed.profiles} voice ${removed.profiles === 1 ? 'profile' : 'profiles'}`,
    removed.terms > 0 && `${removed.terms} vocabulary ${removed.terms === 1 ? 'term' : 'terms'}`,
  ].filter(Boolean);
  return `${base} Also removed ${parts.join(' and ')}.`;
}

function DeleteDialog({
  meeting,
  onDeleted,
  onClose,
}: {
  meeting: MeetingDetail;
  onDeleted(notice: string): void;
  onClose(): void;
}) {
  const backend = useBackend();
  const [state, setState] = useState<DeleteStep>({ step: 'confirming' });
  const [removeLearned, setRemoveLearned] = useState(false);

  const run = async () => {
    setState({ step: 'deleting' });
    try {
      const result = await backend.call('deleteMeeting', {
        meetingId: meeting.id,
        ...(removeLearned ? { removeLearnedData: true } : {}),
      });
      if (result.verified) onDeleted(deletedNotice(meeting.title, result.learnedDataRemoved));
      else setState({ step: 'incomplete', remaining: result.remaining });
    } catch (failure) {
      setState({
        step: 'failed',
        message: failure instanceof Error ? failure.message : 'The meeting could not be deleted.',
      });
    }
  };

  if (state.step === 'deleting') {
    return (
      <Modal title="Delete meeting">
        <p role="status">Deleting {meeting.title}…</p>
        <Progress label="Delete progress" />
      </Modal>
    );
  }

  return (
    <Modal title="Delete meeting" onClose={onClose}>
      {state.step === 'confirming' && (
        <p>
          Delete <strong>{meeting.title}</strong>? This permanently removes its audio, transcript,
          summary and exports from this computer.
        </p>
      )}
      {state.step === 'confirming' && (
        <>
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={removeLearned}
              onChange={(event) => setRemoveLearned(event.target.checked)}
            />
            Also remove voice profiles and vocabulary learned only from this recording
          </label>
          <p>
            Voices and words the app learned from this recording stay for use in other recordings
            unless you tick this. Anything another recording also supports is kept either way.
          </p>
        </>
      )}
      {state.step === 'incomplete' && (
        <div role="alert">
          <p>Some files could not be removed:</p>
          <ul className={styles.plainList}>
            {state.remaining.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        </div>
      )}
      {state.step === 'failed' && <p role="alert">{state.message}</p>}
      <div className={styles.modalActions}>
        <button type="button" data-autofocus className={styles.button} onClick={onClose}>
          Cancel
        </button>
        <button type="button" className={styles.danger} onClick={() => void run()}>
          {state.step === 'confirming' ? 'Delete' : 'Try again'}
        </button>
      </div>
    </Modal>
  );
}

const loadSettings = (backend: Backend) => backend.call('getSettings');

interface LoadedDetailProps {
  meeting: MeetingDetail;
  settings: AppSettings;
  initialJumpMs: number | undefined;
  jumpNonce: number | undefined;
  onBack(notice?: string): void;
  onChanged(): void;
}

function LoadedDetail(props: LoadedDetailProps) {
  const { meeting, settings, initialJumpMs, jumpNonce, onBack, onChanged } = props;
  const backend = useBackend();
  const meetingId = meeting.id;
  const [tab, setTab] = useState<Tab>(() =>
    initialJumpMs === undefined ? (readStored<Tab>(TAB_KEY) ?? 'Transcript') : 'Transcript',
  );
  const [dialog, setDialog] = useState<'export' | 'exportAudio' | 'delete' | null>(null);
  const [jump, setJump] = useState<JumpTarget | null>(
    initialJumpMs === undefined ? null : { ms: initialJumpMs, nonce: 0 },
  );
  // A word at 0 ms leaves the position at 0, so "placed" is tracked on its own.
  const [editorOpen, setEditorOpen] = useState(false);
  const tipsOn = useNotificationEnabled('tips');
  const [hintShown, setHintShown] = useState(() => readStored<boolean>(HINT_KEY) !== true);
  const [placed, setPlaced] = useState(false);
  const [popupSlot, setPopupSlot] = useState<HTMLDivElement | null>(null);
  const [fontPx, setFontPx] = useState(settings.transcriptFontPx);
  const [density, toggleDensity] = useTranscriptDensity();
  const [folderError, setFolderError] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);
  const playback = useMeetingPlayback(meetingId);
  const [hide, setHide] = useState({
    fillers: settings.hideFillerWords,
    repeats: settings.hideRepeatedWords,
  });
  const transcript = useTranscript(meetingId, `${meeting.status}:${hide.fillers}:${hide.repeats}`);
  const undoState = useMeetingUndo(meetingId);

  const selectTab = (next: Tab) => {
    setTab(next);
    writeStored(TAB_KEY, next);
  };

  const onTabKey = (event: KeyboardEvent) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = TABS[(TABS.indexOf(tab) + step + TABS.length) % TABS.length] as Tab;
    selectTab(next);
    document.getElementById(`meeting-tab-${next}`)?.focus();
  };

  const openFolder = (folder: 'meeting' | 'audio') => {
    setFolderError(null);
    backend
      .call('openMeetingFolder', { meetingId, folder })
      .catch(() => setFolderError('The folder could not be opened.'));
  };

  const changeHide = (next: { fillers: boolean; repeats: boolean }) => {
    setHide(next);
    backend
      .call('updateSettings', { hideFillerWords: next.fillers, hideRepeatedWords: next.repeats })
      .catch(() => setHide(hide));
  };

  const changeFont = (delta: number) => {
    const next = Math.min(MAX_FONT_PX, Math.max(MIN_FONT_PX, fontPx + delta));
    setFontPx(next);
    backend.call('updateSettings', { transcriptFontPx: next }).catch(() => undefined);
  };

  // On the Transcript tab the list reports whether it already follows the playhead; elsewhere there is always somewhere to go.
  const transcriptControl = useRef<{ jumpToPosition(): void } | null>(null);
  const [transcriptFollowing, setTranscriptFollowing] = useState(true);
  const showInTranscript = () => {
    if (tab === 'Transcript') {
      transcriptControl.current?.jumpToPosition();
      return;
    }
    selectTab('Transcript');
    setJump({ ms: playback.positionMs, nonce: Date.now() });
  };

  // A search result opens the match: the transcript scrolls to it and the playhead moves there.
  // Choosing another result of the open meeting arrives as a new nonce, not a new mount.
  const jumpedFor = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (initialJumpMs === undefined || jumpNonce === undefined || jumpedFor.current === jumpNonce)
      return;
    jumpedFor.current = jumpNonce;
    selectTab('Transcript');
    setJump({ ms: initialJumpMs, nonce: jumpNonce });
    setPlaced(true);
    if (playback.isPlaying) playback.play(initialJumpMs);
    else playback.setPosition(initialJumpMs);
    // Only a new result jumps; later playback changes must not pull the view back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialJumpMs, jumpNonce]);

  const live = meeting.status === 'recording' || meeting.status === 'paused';
  const canEdit = !live && meeting.status !== 'deleting';
  usePlayerKeys(meeting, playback, !live && dialog === null && !editorOpen);
  const tabsRow = useRef<HTMLDivElement>(null);
  const toolsBox = useRef<HTMLSpanElement>(null);
  const { collapsed: collapseTabs, compactHide } = useCollapseTabs(tabsRow, toolsBox, tab);
  const { undo, redo } = undoState;
  useEffect(() => {
    if (!canEdit || tab !== 'Transcript' || dialog !== null) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key !== 'z' && !(key === 'y' && event.ctrlKey)) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.closest(`[${EDITOR_MARK}]`) ||
          target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      )
        return;
      event.preventDefault();
      if (key === 'y' || event.shiftKey) redo();
      else undo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canEdit, tab, dialog, undo, redo]);

  const editing: TranscriptEditing | undefined = canEdit
    ? {
        correctWord: async (wordId, text, remember, applyToAll) => {
          const next = await backend.call('applyCorrection', {
            meetingId,
            range: { firstWordId: wordId, lastWordId: wordId },
            text,
            remember,
            applyToAll,
          });
          undoState.record(next);
        },
        renameSpeaker: async (speakerId, name) => {
          await backend.call('renameSpeaker', {
            target: { kind: 'meetingSpeaker', meetingId, speakerId },
            name,
          });
          undoState.record(await backend.call('getUndoState', { meetingId }));
        },
      }
    : undefined;
  const dismissHint = () => {
    setHintShown(false);
    writeStored(HINT_KEY, true);
    noteOptionalDismiss();
  };
  const unfinished = isUnfinished(meeting.status);
  const audioExport = useMemo(() => audioExportCommands(backend), [backend]);
  const audioExportDisabled = unfinished || meeting.status === 'deleting';
  const canReprocess =
    canEdit && meeting.hasAudio && (meeting.status === 'ready' || meeting.status === 'recovered');
  const status = STATUS_LABELS[meeting.status];
  const summaryLabel = SUMMARY_STATE_LABELS[meeting.summaryState];

  return (
    <div className={styles.detail}>
      <header className={styles.detailHead}>
        <MeetingTitle
          title={meeting.title}
          readOnly={!canEdit}
          onSave={async (title) => {
            await backend.call('updateMeeting', { meetingId, title });
            onChanged();
          }}
        />
        <div className={styles.metaRow}>
          <p className={styles.muted}>
            <MeetingDate
              startedAt={meeting.startedAt}
              readOnly={!canEdit}
              onSave={async (startedAt) => {
                await backend.call('updateMeeting', { meetingId, startedAt });
                onChanged();
              }}
            />{' '}
            · {formatDuration(meeting.durationMs)}
          </p>
          <div className={styles.badges}>
            <Chip
              text={meeting.origin === 'imported' ? 'Imported' : 'Recorded'}
              className={styles.badge}
              full
            />
            {status && <Chip text={status} className={styles.badgeStrong} full />}
            {summaryLabel && (
              <Chip
                full
                text={summaryLabel}
                className={meeting.summaryState === 'outdated' ? styles.badgeWarning : styles.badge}
              />
            )}
          </div>
        </div>
        <div className={styles.actions}>
          <MenuButton
            label="Export"
            tip="Export"
            icon="export"
            disabled={unfinished}
            items={[
              { label: 'Transcript', onSelect: () => setDialog('export') },
              {
                label: 'Audio',
                onSelect: () => setDialog('exportAudio'),
                disabled: audioExportDisabled,
                hint: 'Available after recording and processing finish',
              },
            ]}
          />
          <IconButton
            label="Open meeting folder"
            icon="folder"
            onClick={() => openFolder('meeting')}
          />
          {canReprocess && (
            <IconButton
              label="Re-process transcription"
              icon="reprocess"
              interactiveTip
              tip={
                <>
                  Re-process transcription. Recommended if the model in{' '}
                  <ScreenLink to="settings">Settings</ScreenLink> was upgraded from before. Edits
                  and speaker names are kept where the words still match. The summary may become
                  outdated.
                </>
              }
              onClick={() => {
                setRetryError(null);
                void backend.call('retryFinalPass', { meetingId }).then(
                  () => onChanged(),
                  () => setRetryError('The transcript could not be re-processed.'),
                );
              }}
            />
          )}
          <CopyTranscriptAction transcript={transcript} onError={setCopyError} />
          <span className={styles.actionEnd}>
            <IconButton
              label="Delete"
              icon="trash"
              danger
              disabled={unfinished || meeting.status === 'deleting'}
              onClick={() => setDialog('delete')}
            />
          </span>
        </div>
      </header>

      <div
        ref={tabsRow}
        {...(collapseTabs ? {} : { role: 'tablist', 'aria-label': 'Meeting' })}
        className={styles.tabs}
        onKeyDown={collapseTabs ? undefined : onTabKey}
      >
        {collapseTabs ? (
          <MenuButton
            label={`Meeting section: ${tab}`}
            className={`${styles.button} ${styles.tabMenu}`}
            menuWidth="trigger"
            items={TABS.map((name) => ({
              label: name,
              checked: name === tab,
              onSelect: () => selectTab(name),
            }))}
          >
            {tab}
          </MenuButton>
        ) : (
          TABS.map((name) => (
            <button
              key={name}
              id={`meeting-tab-${name}`}
              type="button"
              role="tab"
              aria-selected={name === tab}
              aria-controls="meeting-panel"
              tabIndex={name === tab ? 0 : -1}
              className={name === tab ? styles.tabOn : styles.tab}
              onClick={() => selectTab(name)}
            >
              {name}
            </button>
          ))
        )}
        {tab === 'Transcript' && (
          <span ref={toolsBox} className={styles.fontControls}>
            {canEdit && (
              <>
                <IconButton
                  label="Undo"
                  icon="undo"
                  disabled={!undoState.canUndo}
                  onClick={undoState.undo}
                />
                <IconButton
                  label="Redo"
                  icon="redo"
                  disabled={!undoState.canRedo}
                  onClick={undoState.redo}
                />
              </>
            )}
            <HideWordsMenu
              hide={hide}
              hidden={transcript.hiddenCounts}
              hideable={transcript.hideableCounts}
              onChange={changeHide}
              compact={compactHide}
            />
            <IconButton
              label="Smaller transcript text"
              tip="Decrease text size"
              icon="textSmaller"
              onClick={() => changeFont(-1)}
            />
            <IconButton
              label="Larger transcript text"
              tip="Increase text size"
              icon="textLarger"
              onClick={() => changeFont(1)}
            />
            <IconButton
              label={DENSITY_LABEL}
              tip={densityTip(density)}
              icon={density === 'compact' ? 'densityCompact' : 'densityDefault'}
              aria-pressed={density === 'compact'}
              onClick={toggleDensity}
            />
          </span>
        )}
      </div>

      <div
        id="meeting-panel"
        data-tab={tab}
        // With the tabs collapsed into a dropdown there are no tab buttons to point at, so the
        // panel is a labelled region named like the dropdown instead of an orphaned tabpanel.
        {...(collapseTabs
          ? { role: 'region', 'aria-label': `Meeting section: ${tab}` }
          : { role: 'tabpanel', 'aria-labelledby': `meeting-tab-${tab}` })}
        className={styles.panel}
      >
        <PopupLayer stackRef={setPopupSlot}>
          <ImportNotices />
          {undoState.error && (
            <PopupBanner role="alert" level="danger">
              <p>{undoState.error}</p>
            </PopupBanner>
          )}
          {tab === 'Transcript' && canEdit && hintShown && tipsOn && (
            <PopupBanner className={styles.editHint} dismissLabel="Got it" onDismiss={dismissHint}>
              <p>Double-click a word to correct it. Click a speaker to rename.</p>
            </PopupBanner>
          )}
          {copyError && (
            <PopupBanner role="alert" level="danger" onDismiss={() => setCopyError(null)}>
              <p>{copyError}</p>
            </PopupBanner>
          )}
          {folderError && (
            <PopupBanner role="alert" level="danger" onDismiss={() => setFolderError(null)}>
              <p>{folderError}</p>
            </PopupBanner>
          )}
          {canReprocess && retryError && (
            <PopupBanner role="alert" level="danger" onDismiss={() => setRetryError(null)}>
              <p>{retryError}</p>
            </PopupBanner>
          )}
          {meeting.status === 'recovered' && (
            <PopupBanner level="warning">
              <p>
                Recovered after a crash.
                {meeting.recoveredEndMs !== undefined &&
                  ` The recording ended at ${formatElapsed(meeting.recoveredEndMs)}.`}
              </p>
            </PopupBanner>
          )}
          {meeting.status === 'transcriptionFailed' && (
            <PopupBanner level="warning">
              <p>{meeting.transcriptionFailure ?? 'Transcription could not finish.'}</p>
              {meeting.hasAudio && (
                <button
                  type="button"
                  className={styles.button}
                  onClick={() => {
                    setRetryError(null);
                    void backend.call('retryFinalPass', { meetingId }).then(
                      () => onChanged(),
                      () => setRetryError('The final pass could not be retried.'),
                    );
                  }}
                >
                  Retry transcription
                </button>
              )}
              {retryError && <p role="alert">{retryError}</p>}
            </PopupBanner>
          )}
          {meeting.status === 'finalPassRunning' && <ProcessingBanner meetingId={meetingId} />}
          {live && (
            <PopupBanner>
              <p>
                This meeting is still recording. Controls are on the{' '}
                <ScreenLink to="live">Live</ScreenLink> screen.
              </p>
            </PopupBanner>
          )}
          {meeting.status === 'deleting' && (
            <PopupBanner>
              <p>This meeting is being deleted.</p>
            </PopupBanner>
          )}
          <TeachingToast />
        </PopupLayer>
        {tab === 'Transcript' && (
          <TranscriptTab
            transcript={transcript}
            gaps={meeting.gaps}
            fontPx={fontPx}
            positionMs={playback.positionMs}
            showPosition={playback.isPlaying || playback.positionMs > 0 || placed}
            playing={playback.isPlaying}
            jump={jump}
            controlRef={transcriptControl}
            onFollowChange={setTranscriptFollowing}
            restoreKey={meetingId}
            onPlay={playback.play}
            editing={editing}
            onEditorOpenChange={setEditorOpen}
            onPlace={(ms) => {
              if (playback.isPlaying) playback.play(ms);
              else {
                setPlaced(true);
                playback.setPosition(ms);
              }
            }}
          />
        )}
        {tab === 'Summary' && (
          <SummaryTab
            meeting={meeting}
            defaultLength={settings.summaryDefaultLength}
            popupSlot={popupSlot}
            onPlay={playback.play}
          />
        )}
        {tab === 'Speakers' && (
          <MeetingSpeakersTab
            meetingId={meetingId}
            onChanged={() => {
              onChanged();
              // A rename, merge or split here can be undone from the Transcript tab's Undo.
              backend.call('getUndoState', { meetingId }).then(undoState.record, () => undefined);
            }}
          />
        )}
        {tab === 'Audio' && <AudioTab meeting={meeting} onOpenAudio={() => openFolder('audio')} />}
      </div>

      {!live && (
        <div className={styles.playerRow}>
          <PlayerBar meeting={meeting} playback={playback} />
          <Tooltip label="Jump to playback">
            <button
              type="button"
              className={`${styles.button} ${styles.showButton}`}
              aria-label="Jump to playback"
              aria-disabled={tab === 'Transcript' && transcriptFollowing ? true : undefined}
              onClick={tab === 'Transcript' && transcriptFollowing ? undefined : showInTranscript}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" className={styles.showIcon}>
                <path d={ICONS.locate} />
              </svg>
            </button>
          </Tooltip>
        </div>
      )}

      {dialog === 'exportAudio' && (
        <AudioExportDialog
          meetingId={meetingId}
          commands={audioExport}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'export' && (
        <ExportDialog
          meeting={meeting}
          defaultLength={settings.summaryDefaultLength}
          hideFillerWords={hide.fillers}
          hideRepeatedWords={hide.repeats}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'delete' && (
        <DeleteDialog
          meeting={meeting}
          onDeleted={(notice) => onBack(notice)}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}

interface MeetingDetailViewProps {
  meetingId: string;
  jumpMs: number | undefined;
  jumpNonce?: number | undefined;
  onBack(notice?: string): void;
}

export function MeetingDetailView({
  meetingId,
  jumpMs,
  jumpNonce,
  onBack,
}: MeetingDetailViewProps) {
  const backend = useBackend();
  const load = useCallback(
    (client: Backend) => client.call('getMeeting', { meetingId }),
    [meetingId],
  );
  const { state, reload } = useBackendData(load);
  const { state: settings } = useBackendData(loadSettings);

  useEffect(() => {
    const stops = [
      backend.on('summaryOutdated', reload),
      backend.on('summaryProgress', reload),
      backend.on('meetingChanged', (meeting) => {
        if (meeting.id === meetingId) reload();
      }),
    ];
    return () => stops.forEach((stop) => stop());
  }, [backend, reload, meetingId]);

  if (state.status === 'failed') {
    return (
      <div className={styles.detailHead}>
        <p role="alert">{state.message}</p>
      </div>
    );
  }

  return (
    <DataView state={state}>
      {(meeting) => (
        <DataView state={settings}>
          {(loaded) => (
            <LoadedDetail
              key={meeting.id}
              meeting={meeting}
              settings={loaded}
              initialJumpMs={jumpMs}
              jumpNonce={jumpNonce}
              onBack={onBack}
              onChanged={reload}
            />
          )}
        </DataView>
      )}
    </DataView>
  );
}
