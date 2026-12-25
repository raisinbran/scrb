import { type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Tooltip, type TooltipSide } from './Tooltip.tsx';
import styles from './IconButton.module.css';

/** SVG paths on a 24-unit grid, drawn as strokes. */
export const ICONS = {
  back: 'M15 6l-6 6 6 6',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  export: 'M12 15V3M7 8l5-5 5 5M5 15v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4',
  play: 'M7 4.5l12 7.5-12 7.5z',
  pause: 'M8 5v14M16 5v14',
  stop: 'M6 6h12v12H6z',
  save: 'M5 3h11l4 4v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM7 3v6h8V3M7 21v-7h10v7',
  close: 'M6 6l12 12M18 6L6 18',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  copy: 'M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2zM4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3',
  locate: 'M12 16.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3',
  person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
  speaker: 'M4 9v6h4l5 4V5L8 9H4zM16.5 8.5a5 5 0 0 1 0 7',
  speakerOff: 'M4 9v6h4l5 4V5L8 9H4zM17 9l5 6M22 9l-5 6',
  /** Set as text, see ICON_TEXT. */
  textSmaller: '',
  textLarger: '',
  densityDefault: 'M4 5h16M4 12h16M4 19h16',
  densityCompact: 'M4 8h16M4 12h16M4 16h16',
  /** Set as text, see ICON_TEXT: "um" with a slash hides filler words. */
  hideFillers: '',
  /** Set as text: "a a" with the second one slashed hides repeated words. */
  hideRepeats: '',
  /** A crossed-out eye: hide words, both switches in one button. */
  hideWords:
    'M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12zM12 14.75a2.75 2.75 0 1 0 0-5.5 2.75 2.75 0 0 0 0 5.5z',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01',
  warning: 'M12 4 2.8 20h18.4zM12 10v4.5M12 17.2h.01',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.6 9.6a2.4 2.4 0 1 1 3.5 2.1c-.7.4-1.1.9-1.1 1.8M12 16.5h.01',
  folder: 'M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  audioFolder:
    'M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM9 12v3M12 10v6M15 12v3',
  /** Two circling arrows around three waveform bars: re-process the audio. */
  reprocess:
    'M4.6 9.2A8.4 8.4 0 0 1 19.6 8M20 3.8V8h-4.2M19.4 14.8A8.4 8.4 0 0 1 4.4 16M4 20.2V16h4.2M9 10.2v3.6M12 8.5v7M15 10.2v3.6',
} as const;

/** One piece of an icon set as text: x is its middle, size and baseline are in grid units. */
interface TextPart {
  t: string;
  x: number;
  y: number;
  size: number;
}

/** Icons set as text in the app's font, so they match the rest of the app. */
const ICON_TEXT: Partial<Record<keyof typeof ICONS, TextPart[]>> = {
  hideFillers: [{ t: 'um', x: 12, y: 17.5, size: 18 }],
  hideRepeats: [
    { t: 'a', x: 3, y: 17.5, size: 18 },
    { t: 'a', x: 20, y: 17.5, size: 18 },
  ],
  textSmaller: [{ t: 'A', x: 12, y: 17.5, size: 15 }],
  textLarger: [{ t: 'A', x: 12, y: 19, size: 22 }],
};

/** A slash is 19 units long at the same angle on every icon, so two slashes never differ. */
const slashAt = (x: number, y = 12) => `M${x - 9.5} ${y + 9.5}L${x + 9.5} ${y - 9.5}`;

/** Icons with a slash laid straight over them, centred where it is given. */
const ICON_SLASHES: Partial<Record<keyof typeof ICONS, string>> = {
  hideFillers: slashAt(12),
  hideRepeats: slashAt(20),
  hideWords: slashAt(12),
};

/** The drawing of one icon; use inside an svg element of viewBox 0 0 24 24. */
export function IconGlyph({ name }: { name: keyof typeof ICONS }) {
  const slash = ICON_SLASHES[name];
  const text = ICON_TEXT[name];
  return (
    <>
      {text ? (
        text.map((part, i) => (
          <text
            key={i}
            x={part.x}
            y={part.y}
            textAnchor="middle"
            fontSize={part.size}
            fontWeight="500"
            fill="currentColor"
            stroke="none"
            style={{ fontFamily: 'inherit' }}
          >
            {part.t}
          </text>
        ))
      ) : (
        <path d={ICONS[name]} />
      )}
      {slash && <path d={slash} strokeWidth="2.1" />}
    </>
  );
}

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> {
  /** The accessible name and the tooltip. */
  label: string;
  icon: keyof typeof ICONS;
  /** Longer tooltip text, when the name alone does not explain the button. */
  tip?: ReactNode;
  /** Lets the pointer move onto the tooltip, for tips that hold a link. */
  interactiveTip?: boolean;
  /** The tooltip's one fixed side; below unless set. */
  tipPlacement?: TooltipSide;
  danger?: boolean;
}

/** A fixed-size icon button; the label is its accessible name and tooltip. */
export function IconButton({
  label,
  icon,
  tip,
  interactiveTip,
  tipPlacement,
  danger,
  className,
  ...props
}: IconButtonProps) {
  const classes = [
    styles.button,
    (icon === 'info' || icon === 'help') && styles.info,
    danger && styles.danger,
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <Tooltip
      label={tip ?? label}
      {...(tipPlacement ? { placement: tipPlacement } : {})}
      {...(interactiveTip ? { interactive: true } : {})}
    >
      <button type="button" aria-label={label} {...props} className={classes}>
        <svg viewBox="0 0 24 24" aria-hidden="true" className={styles.icon}>
          <IconGlyph name={icon} />
        </svg>
      </button>
    </Tooltip>
  );
}
