import type { ReactNode } from 'react';
import type {
  DeviceChange,
  RecordingHealth,
  RecordingWarning,
  RecordingWarningKind,
  TrackKind,
  TranscriptionLag,
} from '@scrb/contracts';
import { useEffect, useRef } from 'react';
import { useStackWidthLock } from '../../components/useStackWidthLock.ts';
import { formatElapsed } from '../../lib/format.ts';
import { TRANSIENT_NOTICE_MS } from '../../lib/transient.ts';
import { DismissButton } from '../../components/DismissButton.tsx';
import styles from '../LiveScreen.module.css';
import { isInlineHealthWarning, isSwitchAcknowledgement } from './switch-notices.ts';

const WARNING_TITLES: Record<RecordingWarningKind, string> = {
  micSilent: 'Mic silent',
  lowDisk: 'Low disk',
  deviceChanged: 'Device changed',
  permissionLost: 'Permission lost',
  audioMissing: 'Audio missing',
  bluetoothHandsFreeMic: 'Low-quality mic',
  meetingAppExited: 'Meeting app closed',
  pauseFailed: 'Recording ended',
};

/** What the person can do about each kind of warning. */
const WARNING_ADVICE: Omit<Record<RecordingWarningKind, string>, 'audioMissing'> = {
  micSilent: 'Check that the microphone is not muted and is the one selected above.',
  lowDisk: 'Free up disk space soon, or the recording may stop.',
  deviceChanged: 'Check which microphone is selected above.',
  permissionLost: 'Allow Scribe to record in your computer’s privacy settings.',
  bluetoothHandsFreeMic: 'Use a wired or built-in microphone for better quality.',
  meetingAppExited:
    'Only the microphone is being recorded now. Pick another app to capture its audio.',
  pauseFailed: 'Audio saved so far is kept.',
};

const TRACK_NAMES: Record<TrackKind, string> = {
  microphone: 'the microphone',
  meeting: 'the meeting audio',
};

const SWITCH_TRACKS: Record<TrackKind, string> = {
  microphone: 'microphone',
  meeting: 'meeting app',
};

function warningAdvice(warning: RecordingWarning): string {
  if (warning.kind !== 'audioMissing') return WARNING_ADVICE[warning.kind];
  if (warning.message.includes('Stop, then pick Whole computer audio.')) return '';
  if (
    warning.message.includes('not being saved') ||
    warning.message.includes('could not be saved')
  ) {
    return 'Stop recording. Audio saved so far is kept.';
  }
  if (warning.track === 'microphone') {
    return 'Check that the microphone is not muted and is the one selected above.';
  }
  if (warning.track === 'meeting') {
    return 'Check that the meeting app is playing sound and is the one selected above.';
  }
  return 'Check that the selected audio sources are recording.';
}

function WarningBanner({ warning, failed }: { warning: RecordingWarning; failed: boolean }) {
  return (
    <div className={styles.banner} data-level={failed ? 'failed' : 'warning'} role="alert">
      <strong>{WARNING_TITLES[warning.kind]}.</strong> {warning.message}
      {warning.track && <> This affects {TRACK_NAMES[warning.track]}.</>} {warningAdvice(warning)}
      {warning.atMs > 0 && <span className={styles.bannerTime}>{formatElapsed(warning.atMs)}</span>}
    </div>
  );
}

interface LiveAlertsProps {
  health: RecordingHealth | null;
  lag: TranscriptionLag | null;
  active: boolean;
  meetingId: string | null;
  device: DeviceChange | null;
  error: string | null;
  onUseDevice(device: DeviceChange['device']): void;
  onDismissDevice(): void;
  switchGroup: RecordingWarning[];
  onDismissSwitchGroup(): void;
  children?: ReactNode;
}

export function LiveAlerts(props: LiveAlertsProps) {
  const { health, lag, active, device, error } = props;
  const groupWarnings = props.switchGroup;
  const firstSwitch = groupWarnings[0];
  const lastSwitch = groupWarnings[groupWarnings.length - 1];
  const switchGroupId =
    firstSwitch && lastSwitch
      ? `${props.meetingId ?? ''}-${firstSwitch.atMs}-${lastSwitch.atMs}-${groupWarnings.length}`
      : null;
  const switchMessage = formatSwitchGroup(groupWarnings);
  const stackRef = useStackWidthLock();
  return (
    <div className={styles.alerts} ref={stackRef}>
      {props.children}
      {error && (
        <div className={styles.banner} data-level="failed" role="alert">
          {error}
        </div>
      )}
      {active &&
        health?.warnings.map((warning) => {
          const key = `${warning.kind}-${warning.track ?? ''}-${warning.atMs}-${warning.message}`;
          if (isSwitchAcknowledgement(warning) || isInlineHealthWarning(warning, health.level)) {
            return null;
          }
          return <WarningBanner key={key} warning={warning} failed={health.level === 'failed'} />;
        })}
      {active && groupWarnings.length > 0 && switchGroupId !== null && (
        <FadingNotice
          key="switch-group"
          resetKey={switchGroupId}
          onDismiss={props.onDismissSwitchGroup}
        >
          {switchMessage}
        </FadingNotice>
      )}
      {active &&
        health?.level === 'failed' &&
        !health.warnings.some(
          (warning) =>
            !isSwitchAcknowledgement(warning) && !isInlineHealthWarning(warning, health.level),
        ) && (
          <div className={styles.banner} data-level="failed" role="alert">
            Recording has failed. Audio saved so far is kept.
          </div>
        )}
      {active && lag?.status === 'failed' && (
        <div className={styles.banner} data-level="warning" role="alert">
          <strong>Live transcription stopped.</strong> No new text will appear here until it starts
          again.
        </div>
      )}
      {device && <DeviceNotice key={deviceKey(device)} {...props} device={device} />}
    </div>
  );
}

/** How long the device notice stays before it fades itself; the fade is the last 0.5 s of this. */
export const DEVICE_NOTICE_MS = TRANSIENT_NOTICE_MS;

function formatSwitchGroup(warnings: RecordingWarning[]): string {
  const counts = new Map<TrackKind, number>();
  for (const warning of warnings) {
    if (warning.track) counts.set(warning.track, (counts.get(warning.track) ?? 0) + 1);
  }
  if (counts.size === 2 && [...counts.values()].every((count) => count === 1)) {
    return 'Switched the microphone and meeting app. Each switch may lose about a second of audio.';
  }
  if (warnings.length > 1) {
    return `Switched sources ${warnings.length} times. About a second of audio may be missing at each.`;
  }
  const tracks = [...counts.keys()];
  const track = tracks[0];
  if (track) {
    return `Switched the ${SWITCH_TRACKS[track]}. About a second of audio may be missing.`;
  }
  return warnings[0]?.message ?? '';
}

function deviceKey(device: DeviceChange): string {
  return `${device.kind}-${device.device.id}-${device.fallbackDevice?.id ?? ''}`;
}

/** A short, closable notice that removes itself after DEVICE_NOTICE_MS, fading over its last half second. */
function FadingNotice({
  onDismiss,
  stays = false,
  resetKey,
  children,
}: {
  onDismiss(): void;
  /** A notice that offers an action never times out; only the X closes it. */
  stays?: boolean;
  /** Changes when fresh information arrives, restarting both the timer and fade. */
  resetKey?: string;
  children: ReactNode;
}) {
  // The timer starts once; later renders hand it the newest callback instead of restarting it.
  const latest = useRef(onDismiss);
  useEffect(() => {
    latest.current = onDismiss;
  });
  useEffect(() => {
    if (stays) return undefined;
    const timer = setTimeout(() => latest.current(), DEVICE_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [stays, resetKey]);
  return (
    <div
      key={resetKey}
      className={stays ? styles.banner : styles.deviceNotice}
      data-level="info"
      role="status"
    >
      {children}
      <span className={styles.dismissSlot}>
        <DismissButton label="Dismiss" onClick={onDismiss} />
      </span>
    </div>
  );
}

function DeviceNotice({
  device,
  onUseDevice,
  onDismissDevice,
}: Pick<LiveAlertsProps, 'onUseDevice' | 'onDismissDevice'> & { device: DeviceChange }) {
  const name = device.device.name;
  const text = device.fallbackDevice
    ? `${name} is gone. Using ${device.fallbackDevice.name}.`
    : device.kind === 'removed'
      ? `${name} disconnected.`
      : device.kind === 'defaultChanged'
        ? `Default mic is now ${name}.`
        : `${name} connected.`;
  return (
    <FadingNotice onDismiss={onDismissDevice} stays={device.suggestSwitch === true}>
      {text}
      {device.suggestSwitch && (
        <button
          type="button"
          className={styles.linkButton}
          aria-label={`Use ${name}`}
          onClick={() => onUseDevice(device.device)}
        >
          Use it
        </button>
      )}
    </FadingNotice>
  );
}
