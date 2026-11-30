import { useEffect, useState, useSyncExternalStore } from 'react';
import type { MeetingId } from '@scrb/contracts';
import { noteOptionalDismiss, useNotificationEnabled } from '../lib/notification-prefs.ts';
import { useBackend } from '../lib/backend-context.tsx';
import { US_STATES, isListedState } from '../lib/us-states.ts';
import { useRecordingStatus } from '../shell/use-recording-status.ts';
import { DismissButton } from './DismissButton.tsx';
import styles from './PrivacyBanner.module.css';

// One dismissal is shared by every place the banner can show (Live and the app shell).
let dismissedId: MeetingId | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());
const dismissOnly = (id: MeetingId) => {
  dismissedId = id;
  notify();
};
// With the Notifications switch off the banner is brief. When it started, and whether it has run
// out, are kept here, not per component, so leaving Live and coming back cannot restart it.
let briefStart: { id: MeetingId; at: number } | null = null;
let expiredId: MeetingId | null = null;
const expire = (id: MeetingId) => {
  expiredId = id;
  notify();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** With the Notifications switch off, the reminder still shows, but only for this long. */
export const BRIEF_PRIVACY_BANNER_MS = 8000;

/**
 * Dismissing lasts for one recording: the banner returns for every new meeting id. With the
 * Notifications switch off it still shows at the start of each recording, then hides itself.
 */
export function PrivacyBanner() {
  const backend = useBackend();
  const { recording } = useRecordingStatus();
  const dismissed = useSyncExternalStore(subscribe, () => dismissedId);
  const privacyOn = useNotificationEnabled('privacy');
  const [usState, setUsState] = useState<string | null>(null);
  const expired = useSyncExternalStore(subscribe, () => expiredId);
  const meetingId = recording.meetingId;
  const required = recording.privacyBannerRequired;
  // The 8 seconds run from the first time this recording is seen, whatever the switch says then.
  useEffect(() => {
    if (!meetingId || !required) return;
    if (briefStart?.id !== meetingId) briefStart = { id: meetingId, at: Date.now() };
    if (privacyOn || expiredId === meetingId) return;
    const wait = Math.max(0, briefStart.at + BRIEF_PRIVACY_BANNER_MS - Date.now());
    const timer = setTimeout(() => expire(meetingId), wait);
    return () => clearTimeout(timer);
  }, [privacyOn, meetingId, required]);
  // The saved location is read at the start of each recording, so a change in Settings applies.
  useEffect(() => {
    if (!meetingId) return;
    let live = true;
    void backend
      .call('getSettings')
      .then(({ location }) => {
        if (live) setUsState(location.country === 'US' ? location.usState : null);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [backend, meetingId]);
  if (!required || meetingId === dismissed) return null;
  if (!privacyOn && meetingId === expired) return null;
  const stateName = isListedState(usState)
    ? US_STATES.find((state) => state.code === usState)?.name
    : undefined;
  return (
    <div className={styles.banner} role="status" data-level={stateName ? 'warning' : undefined}>
      <span>
        {stateName ? `${stateName} has a biometric-privacy law. ` : ''}
        Voice profiles are being built from this recording.
        {stateName ? " Check whether you need people's consent." : ''}
      </span>
      <span className={styles.dismissSlot}>
        <DismissButton
          label="Dismiss voice-profile privacy reminder for this recording"
          onClick={() => {
            if (!meetingId) return;
            dismissOnly(meetingId);
            // The pointer to Settings is for people who still have the switch on.
            if (privacyOn) noteOptionalDismiss();
          }}
        />
      </span>
    </div>
  );
}
