import type { RecordingHealth, RecordingWarning, TrackKind } from '@scrb/contracts';
import { TRANSIENT_NOTICE_MS } from '../../lib/transient.ts';

const SWITCH_ACK_MESSAGES: Record<TrackKind, readonly string[]> = {
  microphone: [
    'Switched the microphone.',
    'Switched the microphone. About a second of audio may be missing.',
  ],
  meeting: [
    'Switched the meeting app.',
    'Switched the meeting app. About a second of audio may be missing.',
  ],
};

export function isSwitchAcknowledgement(warning: RecordingWarning): boolean {
  return (
    warning.kind === 'deviceChanged' &&
    warning.track !== undefined &&
    SWITCH_ACK_MESSAGES[warning.track].includes(warning.message)
  );
}

export function getSwitchWarnings(warnings: RecordingWarning[]): RecordingWarning[] {
  return warnings.filter(isSwitchAcknowledgement);
}

/** Keep a burst together until there has been a full quiet interval between switches. */
export function latestSwitchGroup(warnings: RecordingWarning[]): RecordingWarning[] {
  const switches = getSwitchWarnings(warnings);
  if (switches.length === 0) return [];

  let first = switches.length - 1;
  while (first > 0 && switches[first]!.atMs - switches[first - 1]!.atMs <= TRANSIENT_NOTICE_MS) {
    first -= 1;
  }
  return switches.slice(first);
}

export function isInlineHealthWarning(
  warning: RecordingWarning,
  level: RecordingHealth['level'],
): boolean {
  if (warning.kind === 'micSilent') {
    return level !== 'failed' && (warning.track === undefined || warning.track === 'microphone');
  }
  if (warning.kind !== 'audioMissing' || level === 'failed' || !warning.track) return false;

  // Only these recurring recovery states become short inline notes. Unrecognized or
  // actionable audio warnings retain their message and corrective guidance in a banner.
  return (
    warning.message === `The ${warning.track} track stopped. Reconnecting.` ||
    warning.message === `The ${warning.track} track is not recording.`
  );
}

export function inlineHealthMessage(warning: RecordingWarning): string | null {
  if (warning.kind === 'micSilent') return 'Microphone is silent.';
  if (warning.kind !== 'audioMissing') return null;
  if (warning.track === 'microphone') return 'Microphone audio is missing.';
  if (warning.track === 'meeting') return 'Meeting audio is missing.';
  return null;
}
