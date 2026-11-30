import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { BackendProvider } from '../lib/backend-context.tsx';
import { MockBackend } from '../mocks/index.ts';
import {
  noteOptionalDismiss,
  resetNotificationPrefs,
  setNotificationEnabled,
} from '../lib/notification-prefs.ts';
import { BRIEF_PRIVACY_BANNER_MS, PrivacyBanner } from './PrivacyBanner.tsx';
import { TeachingToast } from './TeachingToast.tsx';

const current = vi.hoisted(() => ({ meetingId: 'synthetic-meeting-9' }));

vi.mock('../shell/use-recording-status.ts', () => ({
  useRecordingStatus: () => ({
    recording: {
      status: 'recording',
      meetingId: current.meetingId,
      elapsedMs: 100,
      pauseReason: null,
      privacyBannerRequired: true,
    },
  }),
}));

const TEACHING = 'You can turn banners on or off in Settings > Notifications.';

describe('Notifications preferences', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetNotificationPrefs();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('keeps the privacy banner up while the switch is on, however long the recording runs', () => {
    vi.useFakeTimers();
    current.meetingId = 'synthetic-meeting-10';
    const backend = new MockBackend();
    render(
      <BackendProvider backend={backend}>
        <PrivacyBanner />
      </BackendProvider>,
    );
    act(() => {
      vi.advanceTimersByTime(BRIEF_PRIVACY_BANNER_MS * 3);
    });
    expect(screen.getByRole('status')).toBeTruthy();
    backend.dispose();
  });

  it('with the switch off, shows the privacy banner briefly at each new recording, with a close button', () => {
    vi.useFakeTimers();
    current.meetingId = 'synthetic-meeting-11';
    const backend = new MockBackend();
    const view = render(
      <BackendProvider backend={backend}>
        <PrivacyBanner />
      </BackendProvider>,
    );
    act(() => setNotificationEnabled('privacy', false));
    expect(screen.getByRole('status')).toBeTruthy();
    expect(
      screen.getByRole('button', {
        name: 'Dismiss voice-profile privacy reminder for this recording',
      }),
    ).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(BRIEF_PRIVACY_BANNER_MS - 1);
    });
    expect(screen.getByRole('status')).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByRole('status')).toBeNull();

    // The next recording shows it again, and it hides again.
    current.meetingId = 'synthetic-meeting-12';
    view.rerender(
      <BackendProvider backend={backend}>
        <PrivacyBanner />
      </BackendProvider>,
    );
    expect(screen.getByRole('status')).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(BRIEF_PRIVACY_BANNER_MS);
    });
    expect(screen.queryByRole('status')).toBeNull();
    backend.dispose();
  });

  it('with the switch off, leaving Live and coming back does not restart the 8 seconds', () => {
    vi.useFakeTimers();
    current.meetingId = 'synthetic-meeting-15';
    const backend = new MockBackend();
    const tree = (
      <BackendProvider backend={backend}>
        <PrivacyBanner />
      </BackendProvider>
    );
    act(() => setNotificationEnabled('privacy', false));
    const first = render(tree);
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    first.unmount();
    // Another screen mounts its own banner in the same recording: 3 seconds are left, not 8.
    render(tree);
    expect(screen.getByRole('status')).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.queryByRole('status')).toBeNull();
    cleanup();
    // After it has run out, a fresh mount in the same recording stays hidden.
    render(tree);
    expect(screen.queryByRole('status')).toBeNull();
    backend.dispose();
  });

  it('with the switch off, the close button hides the banner and shows no Settings pointer', () => {
    vi.useFakeTimers();
    current.meetingId = 'synthetic-meeting-13';
    const backend = new MockBackend();
    render(
      <BackendProvider backend={backend}>
        <PrivacyBanner />
        <TeachingToast onOpenSettings={() => undefined} />
      </BackendProvider>,
    );
    act(() => setNotificationEnabled('privacy', false));
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Dismiss voice-profile privacy reminder for this recording',
      }),
    );
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByText(TEACHING)).toBeNull();
    backend.dispose();
  });

  it('turning the switch back on during a recording shows the banner again until dismissed', () => {
    vi.useFakeTimers();
    current.meetingId = 'synthetic-meeting-14';
    const backend = new MockBackend();
    render(
      <BackendProvider backend={backend}>
        <PrivacyBanner />
      </BackendProvider>,
    );
    act(() => setNotificationEnabled('privacy', false));
    act(() => {
      vi.advanceTimersByTime(BRIEF_PRIVACY_BANNER_MS);
    });
    expect(screen.queryByRole('status')).toBeNull();
    act(() => setNotificationEnabled('privacy', true));
    expect(screen.getByRole('status')).toBeTruthy();
    backend.dispose();
  });

  it('points to Settings once, after the first dismissal, and hides itself after 8 seconds', () => {
    vi.useFakeTimers();
    const open = vi.fn();
    render(<TeachingToast onOpenSettings={open} />);
    expect(screen.queryByText(TEACHING)).toBeNull();
    act(() => noteOptionalDismiss());
    expect(screen.getByText(TEACHING)).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(8000);
    });
    expect(screen.queryByText(TEACHING)).toBeNull();
    act(() => noteOptionalDismiss());
    expect(screen.queryByText(TEACHING)).toBeNull();
  });

  it('opens Settings from the pointer and remembers it was shown', () => {
    const open = vi.fn();
    render(<TeachingToast onOpenSettings={open} />);
    act(() => noteOptionalDismiss());
    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));
    expect(open).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(TEACHING)).toBeNull();
    expect(window.localStorage.getItem('scrb.notifications')).toContain('"taught":true');
  });
});
