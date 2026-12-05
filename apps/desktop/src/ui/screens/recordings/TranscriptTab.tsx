import {
  memo,
  useCallback,
  type MutableRefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
  type Ref,
  type RefObject,
} from 'react';
import type { Speaker, TimelineGap, TranscriptSegment } from '@scrb/contracts';
import { formatElapsed } from '../../lib/format.ts';
import { useScrollbarDrag } from '../../lib/use-scrollbar-drag.ts';
import { animateTranscriptScroll } from '../../lib/transcript-scroll.ts';
import { recall, remember } from '../../lib/tab-memory.ts';
import { ContextMenu } from '../../components/ContextMenu.tsx';
import { useTranscriptDensity } from '../../lib/transcript-density.ts';
import { IconButton } from '../../components/IconButton.tsx';
import { AnchoredPopup, fieldPopupWidth } from '../../components/AnchoredPopup.tsx';
import { CorrectionEditor } from '../live/CorrectionEditor.tsx';
import { buildRows, currentWordId, rowIndexAt, type TranscriptRow } from './transcript-model.ts';
import type { TranscriptData } from './use-transcript.ts';
import styles from './recordings.module.css';

const ESTIMATED_ROW_PX = 72;
const OVERSCAN_PX = 800;
const DEFAULT_VIEWPORT_PX = 600;
/** Room kept above the current row when following, so the line before it stays visible. */
const FOLLOW_MARGIN_PX = 24;
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End']);
const SHORT_WHOLE_COMPUTER_SILENCE_MS = 30_000;
const STRONG_WHOLE_COMPUTER_SILENCE_MS = 5 * 60_000;

const TRACK_NAMES: Record<TimelineGap['track'], string> = {
  microphone: 'Microphone audio',
  meeting: 'Meeting audio',
  both: 'Audio',
};

function gapName(gap: TimelineGap): string {
  switch (gap.kind) {
    case 'paused':
      return 'Paused';
    case 'computerAsleep':
      return 'Computer asleep';
    case 'possiblyMissing':
      if (gap.track === 'meeting') {
        const durationMs = gap.endMs - gap.startMs;
        if (durationMs >= STRONG_WHOLE_COMPUTER_SILENCE_MS) return 'Meeting audio may be missing';
        if (durationMs >= SHORT_WHOLE_COMPUTER_SILENCE_MS) return 'No meeting sound';
      }
      return `${TRACK_NAMES[gap.track]} may be missing`;
    case 'audioMissing':
      return `${TRACK_NAMES[gap.track]} missing`;
  }
}

export function visibleTimelineGaps(gaps: TimelineGap[]): TimelineGap[] {
  return gaps.filter(
    (gap) =>
      gap.kind !== 'possiblyMissing' ||
      gap.track !== 'meeting' ||
      gap.endMs - gap.startMs >= SHORT_WHOLE_COMPUTER_SILENCE_MS,
  );
}

function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target.closest(`[${EDITOR_MARK}]`)) return true;
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

/** The start rounds down and the end up, so a short gap is never shown as a zero-length range. */
export function gapLabel(gap: TimelineGap): string {
  const from = formatElapsed(gap.startMs);
  const to = formatElapsed(Math.ceil(gap.endMs / 1000) * 1000);
  return from === to ? `${gapName(gap)}, at ${from}` : `${gapName(gap)}, ${from} to ${to}`;
}

const WORD_CLASSES = {
  provisional: `${styles.word} ${styles.wordProvisional}`,
  final: styles.word,
  corrected: `${styles.word} ${styles.wordCorrected}`,
};

function clearNativeSelection() {
  window.getSelection()?.removeAllRanges();
}

export const EDITOR_MARK = 'data-editor';
const MAX_NAME_LENGTH = 60;

/** The message to show for a name that cannot be used, or null when it is fine. */
export function nameProblem(name: string, others: string[]): string | null {
  const trimmed = name.trim();
  if (trimmed === '') return 'Enter a name.';
  if (trimmed.length > MAX_NAME_LENGTH) return `Use at most ${MAX_NAME_LENGTH} characters.`;
  const lower = trimmed.toLowerCase();
  if (others.some((other) => other.trim().toLowerCase() === lower)) {
    return 'Another speaker in this meeting already has that name.';
  }
  return null;
}

interface SpeakerRenameProps {
  /** The name button the popup points at. */
  anchor: RefObject<HTMLElement | null>;
  current: string;
  others: string[];
  onSave(name: string): Promise<void>;
  onCancel(): void;
}

function SpeakerRename({ anchor, current, others, onSave, onCancel }: SpeakerRenameProps) {
  const [name, setName] = useState(current);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed === current) {
      onCancel();
      return;
    }
    const problem = nameProblem(trimmed, others);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    try {
      await onSave(trimmed);
    } catch (failure) {
      setSaving(false);
      setError(failure instanceof Error ? failure.message : 'The name could not be saved.');
    }
  };

  return (
    <AnchoredPopup
      anchor={anchor}
      getRect={() => anchor.current?.getBoundingClientRect() ?? null}
      label="Speaker name editor"
      width={fieldPopupWidth(name.length)}
      onDismiss={onCancel}
    >
      <form
        {...{ [EDITOR_MARK]: '' }}
        className={styles.renameForm}
        aria-label="Rename speaker"
        onSubmit={(event) => void submit(event)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Escape') onCancel();
        }}
      >
        <input
          ref={input}
          className={styles.input}
          aria-label="Speaker name"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <IconButton type="submit" label="Save" icon="save" disabled={saving} />
        <IconButton label="Cancel" icon="close" onClick={onCancel} />
        {error && <span role="alert">{error}</span>}
      </form>
    </AnchoredPopup>
  );
}

interface SegmentRowProps {
  segment: TranscriptSegment;
  speaker: string;
  /** The same speaker as the row above, so Compact density can leave the name and time out. */
  continued: boolean;
  active: boolean;
  following: boolean;
  currentWord: string | undefined;
  onPlay(ms: number): void;
  onPlace: (ms: number, wordId: string, rowKey: string) => void;
  /** Absent when the meeting cannot be edited. */
  onEditWord: ((wordId: string) => void) | undefined;
  onWordMenu: ((wordId: string, x: number, y: number) => void) | undefined;
  onStartRename: ((speakerId: string, rowKey: string) => void) | undefined;
  renaming: boolean;
  otherNames: string[];
  onSaveRename(name: string): Promise<void>;
  onCancelRename(): void;
  ref: Ref<HTMLDivElement>;
  rowKey: string;
}

const SegmentRow = memo(function SegmentRow({
  segment,
  speaker,
  continued,
  active,
  following,
  currentWord,
  onPlay,
  onPlace,
  onEditWord,
  onWordMenu,
  onStartRename,
  renaming,
  otherNames,
  onSaveRename,
  onCancelRename,
  ref,
  rowKey,
}: SegmentRowProps) {
  const nameButton = useRef<HTMLButtonElement>(null);
  const onDoubleClick = (event: MouseEvent) => {
    const id = (event.target as HTMLElement).dataset['word'];
    if (id !== undefined) onEditWord?.(id);
  };
  const onContextMenu = (event: MouseEvent) => {
    const id = (event.target as HTMLElement).dataset['word'];
    if (id === undefined) return;
    event.preventDefault();
    const selection = window.getSelection();
    if (!selection?.containsNode(event.target as Node, true) || selection.isCollapsed) {
      // Right-clicking outside the selection acts on the word under the pointer.
      selection?.selectAllChildren(event.target as Node);
    }
    onWordMenu?.(id, event.clientX, event.clientY);
  };
  const onClick = (event: MouseEvent) => {
    const ms = (event.target as HTMLElement).dataset['ms'];
    // A word click only moves the playhead; playing is the timestamp button's job.
    // Dragging across words selects text and must not move it.
    const wordId = (event.target as HTMLElement).dataset['word'];
    if (ms !== undefined && wordId !== undefined && window.getSelection()?.isCollapsed !== false) {
      onPlace(Number(ms), wordId, rowKey);
    }
  };
  return (
    <div
      ref={ref}
      data-row={rowKey}
      className={active ? styles.segmentActive : styles.segment}
      aria-current={active ? 'true' : undefined}
      data-continued={continued || undefined}
    >
      <div className={styles.segmentHead}>
        {onStartRename ? (
          <button
            ref={nameButton}
            type="button"
            className={styles.speakerButton}
            aria-label={`Rename speaker ${speaker}`}
            aria-expanded={renaming}
            onClick={() => (renaming ? onCancelRename() : onStartRename(segment.speakerId, rowKey))}
          >
            {speaker}
          </button>
        ) : (
          <span className={styles.speaker}>{speaker}</span>
        )}
        {renaming && (
          <SpeakerRename
            anchor={nameButton}
            current={speaker}
            others={otherNames}
            onSave={onSaveRename}
            onCancel={() => {
              onCancelRename();
              nameButton.current?.focus();
            }}
          />
        )}
        <button
          type="button"
          className={styles.timeLink}
          aria-label={`Play from ${formatElapsed(segment.startMs)}`}
          onClick={() => onPlay(segment.startMs)}
        >
          {formatElapsed(segment.startMs)}
        </button>
      </div>
      {/* The timestamp button is the keyboard route to the same action. */}
      <p
        className={following ? `${styles.words} ${styles.wordsFollowing}` : styles.words}
        onClick={onClick}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
      >
        {segment.words.map((word) => (
          <span key={word.id}>
            <span
              data-ms={word.startMs}
              data-word={word.id}
              className={
                word.id === currentWord
                  ? [WORD_CLASSES[word.state], styles.wordCurrent].filter(Boolean).join(' ')
                  : WORD_CLASSES[word.state]
              }
              aria-current={word.id === currentWord ? 'true' : undefined}
            >
              {word.text}
            </span>{' '}
          </span>
        ))}
      </p>
    </div>
  );
});

function GapRow({
  gap,
  rowKey,
  ref,
}: {
  gap: TimelineGap;
  rowKey: string;
  ref: Ref<HTMLDivElement>;
}) {
  return (
    <div ref={ref} data-row={rowKey} className={styles.gapRow}>
      {gapLabel(gap)}
    </div>
  );
}

function firstRowAt(offsets: Float64Array, top: number): number {
  let low = 0;
  let high = offsets.length - 2;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((offsets[middle] as number) <= top) low = middle;
    else high = middle - 1;
  }
  return Math.max(0, low);
}

function isRendered(
  rows: TranscriptRow[],
  offsets: Float64Array,
  scrollTop: number,
  viewportPx: number,
  key: string,
): boolean {
  const { first, end } = renderedRange(offsets, rows.length, scrollTop, viewportPx);
  return rows.slice(first, end).some((row) => row.key === key);
}

/** The row being spoken at `ms`; with overlapping speakers a later-starting row may already be over. */
function activeRowAt(rows: TranscriptRow[], ms: number): number {
  const latest = rowIndexAt(rows, ms);
  for (let index = latest; index >= Math.max(0, latest - 30); index -= 1) {
    const row = rows[index];
    if (row?.kind === 'segment' && currentWordId(row.segment, ms) !== undefined) return index;
  }
  return latest;
}

function renderedRange(
  offsets: Float64Array,
  count: number,
  scrollTop: number,
  viewportPx: number,
) {
  const first = firstRowAt(offsets, scrollTop - OVERSCAN_PX);
  let end = first;
  while (end < count && (offsets[end] as number) < scrollTop + viewportPx + OVERSCAN_PX) end += 1;
  return { first, end };
}

export interface JumpTarget {
  ms: number;
  nonce: number;
}

interface TranscriptTabProps {
  transcript: TranscriptData;
  gaps: TimelineGap[];
  fontPx: number;
  positionMs: number;
  showPosition: boolean;
  /** Audio is playing, so the list keeps the current row in view until the reader scrolls away. */
  playing?: boolean;
  jump: JumpTarget | null;
  onPlay(ms: number): void;
  /** Moves the playhead to a clicked word's start. It must not start or pause audio. */
  onPlace(ms: number): void;
  /** Present only when the meeting can be edited. */
  editing?: TranscriptEditing | undefined;
  onEditorOpenChange?(open: boolean): void;
  /** Names the meeting whose reading position is kept while another tab is open. */
  restoreKey?: string;
  /** Filled with the in-tab jump, so the player's Jump to playback can scroll to the playhead. */
  controlRef?: MutableRefObject<{ jumpToPosition(): void } | null>;
  /** Reports whether the list is already following the playhead (or has none to follow). */
  onFollowChange?(following: boolean): void;
}

export interface TranscriptEditing {
  correctWord(wordId: string, text: string, remember: boolean, applyToAll: boolean): Promise<void>;
  renameSpeaker(speakerId: string, name: string): Promise<void>;
}

export function TranscriptTab(props: TranscriptTabProps) {
  const {
    transcript,
    gaps,
    fontPx,
    positionMs,
    showPosition,
    playing = false,
    jump,
    onPlay,
    onPlace,
    editing,
    onEditorOpenChange,
    restoreKey,
    controlRef,
    onFollowChange,
  } = props;
  const { segments, speakers, totalSegments, loading, error } = transcript;
  const visibleGaps = useMemo(() => visibleTimelineGaps(gaps), [gaps]);
  const [density] = useTranscriptDensity();
  const scroller = useRef<HTMLDivElement>(null);
  const observer = useRef<ResizeObserver | null>(null);
  const jumpCancel = useRef<(() => void) | null>(null);
  useEffect(() => () => jumpCancel.current?.(), []);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportPx, setViewportPx] = useState(DEFAULT_VIEWPORT_PX);
  const [heights, setHeights] = useState<ReadonlyMap<string, number>>(new Map());

  const rows = useMemo(() => buildRows(segments, visibleGaps), [segments, visibleGaps]);
  const labels = useMemo(
    () => new Map(speakers.map((speaker: Speaker) => [speaker.id, speaker.label])),
    [speakers],
  );
  const offsets = useMemo(() => {
    const values = new Float64Array(rows.length + 1);
    rows.forEach((row: TranscriptRow, index) => {
      values[index + 1] = (values[index] as number) + (heights.get(row.key) ?? ESTIMATED_ROW_PX);
    });
    return values;
  }, [rows, heights]);
  const layout = useRef({ rows, offsets, heights });
  const dragging = useRef(false);

  useEffect(() => {
    layout.current = { rows, offsets, heights };
  }, [rows, offsets, heights]);

  const onRowResize = useCallback((entries: ResizeObserverEntry[]) => {
    const current = layout.current;
    const next = new Map(current.heights);
    const element = scroller.current;
    let shiftAbove = 0;
    let changed = false;
    for (const entry of entries) {
      const key = (entry.target as HTMLElement).dataset['row'] as string;
      const height = (entry.target as HTMLElement).offsetHeight;
      const previous = next.get(key) ?? ESTIMATED_ROW_PX;
      if (height === previous) continue;
      next.set(key, height);
      changed = true;
      // Rows above the viewport must not push the text being read.
      const index = current.rows.findIndex((row) => row.key === key);
      const top = current.offsets[index];
      if (element && top !== undefined && top + Math.max(previous, height) < element.scrollTop) {
        shiftAbove += height - previous;
      }
    }
    if (!changed) return;
    layout.current = { ...current, heights: next };
    setHeights(next);
    if (element && shiftAbove !== 0 && !dragging.current) element.scrollTop += shiftAbove;
  }, []);

  // Only the reader's own wheel, touch, scrollbar or keys stop following; scrolling done here
  // never does, so the tracking cannot switch itself off.
  const [followPlayback, setFollowPlayback] = useState(true);
  const [jumpToCurrentNonce, setJumpToCurrentNonce] = useState(0);
  const [alignmentCheck, setAlignmentCheck] = useState(0);
  const alignmentAttempts = useRef(0);
  const alignedJump = useRef<{ nonce: number; rowHeight: number | undefined } | null>(null);
  const missingWordRetry = useRef<number | null>(null);
  const stopFollowing = useCallback(() => {
    jumpCancel.current?.();
    jumpCancel.current = null;
    // A completed explicit jump must not resume aligning after the reader takes control.
    setJumpToCurrentNonce(0);
    alignedJump.current = null;
    missingWordRetry.current = null;
    setFollowPlayback(false);
  }, []);
  const wasPlaying = useRef(false);
  useEffect(() => {
    if (playing && !wasPlaying.current) setFollowPlayback(true);
    wasPlaying.current = playing;
  }, [playing]);

  const showList = !error && (loading || rows.length > 0);
  useEffect(() => {
    const element = scroller.current;
    if (!element || typeof ResizeObserver === 'undefined') return undefined;
    const viewportObserver = new ResizeObserver(([entry]) => {
      if (entry) setViewportPx(entry.contentRect.height);
    });
    viewportObserver.observe(element);
    return () => viewportObserver.disconnect();
  }, [showList]);

  const measure = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element) return undefined;
      // Created here: rows already loaded attach during commit, before any effect runs.
      if (!observer.current && typeof ResizeObserver !== 'undefined') {
        observer.current = new ResizeObserver(onRowResize);
      }
      const rowObserver = observer.current;
      rowObserver?.observe(element);
      return () => rowObserver?.unobserve(element);
    },
    [onRowResize],
  );

  const handled = useRef<number | null>(null);
  const lastStart = segments.at(-1)?.startMs ?? -1;
  useEffect(() => {
    if (!jump || handled.current === jump.nonce || !scroller.current) return;
    if (jump.ms > lastStart && loading) return;
    handled.current = jump.nonce;
    scroller.current.scrollTop = offsets[rowIndexAt(rows, jump.ms)] ?? 0;
  }, [jump, lastStart, loading, offsets, rows]);

  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || !scroller.current || loading) return;
    restored.current = true;
    const saved = restoreKey && !jump ? recall<number>(`scroll.${restoreKey}`) : undefined;
    if (saved) scroller.current.scrollTop = saved;
  }, [jump, loading, restoreKey, showList]);

  // Overlapping speakers make the time alone ambiguous, so the clicked word itself stays current
  // for as long as the playhead is where the click put it.
  const [placed, setPlaced] = useState<{ wordId: string; rowKey: string; ms: number } | null>(null);
  const onPlaceWord = useCallback(
    (ms: number, wordId: string, rowKey: string) => {
      setPlaced({ wordId, rowKey, ms });
      onPlace(ms);
    },
    [onPlace],
  );
  const [editWord, setEditWord] = useState<{ id: string; text: string } | null>(null);
  const [wordMenu, setWordMenu] = useState<{
    wordId: string;
    x: number;
    y: number;
    text: string;
  } | null>(null);
  const onWordMenu = useCallback((wordId: string, x: number, y: number) => {
    setWordMenu({ wordId, x, y, text: window.getSelection()?.toString() ?? '' });
  }, []);
  const closeWordMenu = useCallback(() => setWordMenu(null), []);
  const closeEditor = useCallback(() => {
    setEditWord(null);
    clearNativeSelection();
  }, []);
  const [renaming, setRenaming] = useState<{ speakerId: string; rowKey: string } | null>(null);
  const renamingId = renaming?.speakerId ?? null;
  // The rename form lives in its row. While that row is outside the rendered range the form is
  // gone, so it must not keep the playback keys off.
  const renamingRowKey = renaming?.rowKey;
  const renamingShown =
    renamingRowKey !== undefined &&
    isRendered(rows, offsets, scrollTop, viewportPx, renamingRowKey);
  const editorOpen = editWord !== null || renamingShown;
  useEffect(() => {
    onEditorOpenChange?.(editorOpen);
    return () => onEditorOpenChange?.(false);
  }, [editorOpen, onEditorOpenChange]);
  const canEdit = editing !== undefined;
  const onEditWord = useCallback(
    (id: string) => {
      const word = segments.flatMap((segment) => segment.words).find((item) => item.id === id);
      if (word) {
        setRenaming(null);
        setEditWord({ id, text: word.text });
      }
    },
    [segments],
  );
  const onStartRename = useCallback((speakerId: string, rowKey: string) => {
    setEditWord(null);
    setRenaming({ speakerId, rowKey });
  }, []);
  const otherNames = useMemo(
    () => speakers.filter((speaker) => speaker.id !== renamingId).map((speaker) => speaker.label),
    [speakers, renamingId],
  );
  const onSaveRename = useCallback(
    async (name: string) => {
      if (!editing || renamingId === null) return;
      await editing.renameSpeaker(renamingId, name);
      setRenaming(null);
    },
    [editing, renamingId],
  );
  const onCancelRename = useCallback(() => setRenaming(null), []);

  const placedNow = showPosition && placed?.ms === positionMs ? placed : null;
  const placedIndex = placedNow ? rows.findIndex((row) => row.key === placedNow.rowKey) : -1;
  const activeIndex = !showPosition
    ? -1
    : placedIndex >= 0
      ? placedIndex
      : activeRowAt(rows, positionMs);
  const activeRow = rows[activeIndex];
  const activeWordKey =
    activeRow?.kind === 'segment' && showPosition
      ? placedIndex >= 0 && placedNow
        ? placedNow.wordId
        : currentWordId(activeRow.segment, positionMs)
      : undefined;
  const activeRowHeight = activeRow ? heights.get(activeRow.key) : undefined;
  useLayoutEffect(() => {
    if (!jumpToCurrentNonce || jumpCancel.current) return;
    if (
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true &&
      alignedJump.current?.nonce === jumpToCurrentNonce &&
      alignedJump.current.rowHeight === activeRowHeight
    ) {
      // An immediate jump must not reapply the same alignment delta on re-render.
      // A genuinely changed row height can still trigger another correction.
      setFollowPlayback(true);
      return;
    }
    const element = scroller.current;
    const word = element?.querySelector<HTMLElement>('[data-ms][aria-current="true"]');
    if (!element) return;
    if (!word) {
      // Height measurements collected while scrolling can move the active row beyond the
      // original estimated destination. Re-anchor once using the latest virtual layout,
      // then wait for React to render the word before claiming the jump is complete.
      if (missingWordRetry.current !== jumpToCurrentNonce) {
        missingWordRetry.current = jumpToCurrentNonce;
        const rowTop = layout.current.offsets[activeIndex];
        if (rowTop !== undefined) {
          jumpCancel.current = animateTranscriptScroll(
            element,
            Math.max(0, rowTop - FOLLOW_MARGIN_PX),
            {
              maxDurationMs: 120,
              onPosition: setScrollTop,
              onComplete: () => {
                jumpCancel.current = null;
                setAlignmentCheck((check) => check + 1);
              },
            },
          );
        }
      }
      return;
    }
    const viewport = element.getBoundingClientRect();
    const bounds = word.getBoundingClientRect();
    const top = viewport.top + FOLLOW_MARGIN_PX;
    const bottom = viewport.top + element.clientHeight - FOLLOW_MARGIN_PX;
    const visible = bounds.top >= viewport.top && bounds.bottom <= viewport.bottom;
    if (
      visible &&
      alignedJump.current?.nonce === jumpToCurrentNonce &&
      alignedJump.current.rowHeight === activeRowHeight
    ) {
      setFollowPlayback(true);
      return;
    }
    // A resize may shift a measured row after the first animation. Retry only while the
    // word is actually outside the viewport, with a strict two-pass motion budget.
    if (alignmentAttempts.current >= 2) {
      setFollowPlayback(true);
      return;
    }
    alignmentAttempts.current += 1;
    const shift =
      bounds.top < top ? bounds.top - top : bounds.bottom > bottom ? bounds.bottom - bottom : 0;
    alignedJump.current = { nonce: jumpToCurrentNonce, rowHeight: activeRowHeight };
    jumpCancel.current = animateTranscriptScroll(element, element.scrollTop + shift, {
      maxDurationMs: 120,
      onPosition: setScrollTop,
      onComplete: () => {
        jumpCancel.current = null;
        if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true)
          setFollowPlayback(true);
        else setAlignmentCheck((check) => check + 1);
      },
    });
  }, [
    jumpToCurrentNonce,
    scrollTop,
    activeWordKey,
    activeRow?.key,
    activeRowHeight,
    alignmentCheck,
  ]);
  useEffect(() => {
    const element = scroller.current;
    if (!element || !playing || !followPlayback || activeIndex < 0) return;
    const { offsets: tops } = layout.current;
    const top = tops[activeIndex];
    const bottom = tops[activeIndex + 1];
    if (top === undefined || bottom === undefined) return;
    if (top >= element.scrollTop && bottom <= element.scrollTop + element.clientHeight) return;
    let target = Math.max(0, top - FOLLOW_MARGIN_PX);
    // A row taller than the list (one long speaker turn) cannot fit, so follow its current word.
    const word =
      bottom - top > element.clientHeight &&
      element.querySelector<HTMLElement>('[data-ms][aria-current="true"]');
    if (word) {
      const from = element.getBoundingClientRect().top;
      const wordTop = word.getBoundingClientRect().top - from;
      const wordBottom = word.getBoundingClientRect().bottom - from;
      if (wordTop >= 0 && wordBottom <= element.clientHeight) return;
      target = Math.max(0, element.scrollTop + wordTop - FOLLOW_MARGIN_PX);
    }
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    if (typeof element.scrollTo === 'function') {
      element.scrollTo({ top: target, behavior: reduced ? 'auto' : 'smooth' });
    } else element.scrollTop = target;
  }, [playing, followPlayback, activeIndex, activeWordKey, viewportPx]);

  const unloaded = Math.max(0, totalSegments - segments.length) * ESTIMATED_ROW_PX;
  const drag = useScrollbarDrag((offsets[rows.length] as number) + unloaded);
  useEffect(() => {
    dragging.current = drag.dragging;
  }, [drag.dragging]);
  const contentHeight = drag.value;
  const { first, end } = renderedRange(offsets, rows.length, scrollTop, viewportPx);
  const jumpToPosition = () => {
    const element = scroller.current;
    const top = offsets[activeIndex];
    if (!element || top === undefined) return;
    jumpCancel.current?.();
    alignmentAttempts.current = 0;
    missingWordRetry.current = null;
    alignedJump.current = null;
    jumpCancel.current = animateTranscriptScroll(element, Math.max(0, top - FOLLOW_MARGIN_PX), {
      maxDurationMs: 480,
      // Keep the virtual window moving with the visible scroll animation.
      onPosition: setScrollTop,
      onComplete: () => {
        jumpCancel.current = null;
        setJumpToCurrentNonce((nonce) => nonce + 1);
      },
    });
    element.focus();
  };
  useEffect(() => {
    if (controlRef) controlRef.current = { jumpToPosition };
  });
  const following = followPlayback || !showPosition;
  useEffect(() => {
    onFollowChange?.(following);
  }, [following, onFollowChange]);
  useEffect(
    () => () => {
      if (controlRef) controlRef.current = null;
    },
    [controlRef],
  );

  if (error)
    return (
      <div className={styles.transcriptBox}>
        <p role="alert">{error}</p>
      </div>
    );
  if (!showList) {
    return (
      <div className={styles.transcriptBox}>
        <p className={styles.muted}>There is no transcript text yet.</p>
      </div>
    );
  }

  return (
    <div className={styles.transcriptBox}>
      <div
        ref={scroller}
        className={styles.transcript}
        style={{ fontSize: fontPx }}
        data-density={density}
        tabIndex={0}
        role="region"
        aria-label="Transcript"
        aria-busy={loading}
        onScroll={(event) => {
          setScrollTop(event.currentTarget.scrollTop);
          if (restoreKey && restored.current)
            remember(`scroll.${restoreKey}`, event.currentTarget.scrollTop);
        }}
        onWheel={stopFollowing}
        onTouchMove={stopFollowing}
        onPointerDown={(event) => {
          // A press on the scroller itself is its scrollbar; the rows handle their own clicks.
          drag.onPointerDown(event);
          if (event.target === event.currentTarget) stopFollowing();
        }}
        onKeyDown={(event) => {
          // Keys bubble from a focused timestamp or speaker button too, and they scroll the list.
          if (SCROLL_KEYS.has(event.key) && !isTextEntry(event.target)) stopFollowing();
        }}
      >
        <div style={{ height: contentHeight }}>
          <div style={{ transform: `translateY(${offsets[first] ?? 0}px)` }}>
            {rows
              .slice(first, end)
              .map((row, index) =>
                row.kind === 'gap' ? (
                  <GapRow key={row.key} ref={measure} rowKey={row.key} gap={row.gap} />
                ) : (
                  <SegmentRow
                    key={row.key}
                    ref={measure}
                    rowKey={row.key}
                    segment={row.segment}
                    speaker={labels.get(row.segment.speakerId) ?? 'Unknown speaker'}
                    continued={
                      (rows[first + index - 1] as (typeof rows)[number] | undefined)?.kind ===
                        'segment' &&
                      (rows[first + index - 1] as { segment: TranscriptSegment }).segment
                        .speakerId === row.segment.speakerId
                    }
                    active={first + index === activeIndex}
                    following={showPosition}
                    currentWord={
                      showPosition && first + index === activeIndex
                        ? placedIndex >= 0 && placedNow
                          ? placedNow.wordId
                          : currentWordId(row.segment, positionMs)
                        : undefined
                    }
                    onPlay={onPlay}
                    onPlace={onPlaceWord}
                    onEditWord={canEdit ? onEditWord : undefined}
                    onWordMenu={onWordMenu}
                    onStartRename={canEdit ? onStartRename : undefined}
                    renaming={renaming?.rowKey === row.key}
                    otherNames={otherNames}
                    onSaveRename={onSaveRename}
                    onCancelRename={onCancelRename}
                  />
                ),
              )}
          </div>
        </div>
        {loading && (
          <p role="status" className={styles.srOnly}>
            Loading the transcript…
          </p>
        )}
      </div>
      {!followPlayback && showPosition && (
        <button type="button" className={styles.jumpToPosition} onClick={jumpToPosition}>
          Jump to current position
        </button>
      )}
      {editing && editWord && (
        <CorrectionEditor
          popupProps={{ [EDITOR_MARK]: '' }}
          originalText={editWord.text}
          getRect={() =>
            document.querySelector(`[data-word="${editWord.id}"]`)?.getBoundingClientRect() ?? null
          }
          onApply={async (text, remember, applyToAll) => {
            await editing.correctWord(editWord.id, text, remember, applyToAll);
            closeEditor();
          }}
          onCancel={closeEditor}
        />
      )}
      {wordMenu && (
        <ContextMenu
          label="Transcript actions"
          x={wordMenu.x}
          y={wordMenu.y}
          onClose={closeWordMenu}
          items={[
            {
              label: 'Copy',
              onSelect: () => void navigator.clipboard?.writeText(wordMenu.text),
            },
            ...(canEdit
              ? [{ label: 'Correct text', onSelect: () => onEditWord(wordMenu.wordId) }]
              : []),
          ]}
        />
      )}
    </div>
  );
}
