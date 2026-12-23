import {
  NOTIFICATION_CATEGORIES,
  setNotificationEnabled,
  useNotificationEnabled,
  type NotificationCategory,
} from '../lib/notification-prefs.ts';
import { cachedSources, fetchSources, forgetSources, sourcesNow } from '../lib/sources-cache.ts';
import { useEffect, useState } from 'react';
import type {
  AppSettings,
  AudioSettings,
  AutoDeletePeriod,
  AutoDeleteScope,
  Backend,
  InputDevice,
  MeetingApp,
  SummaryLength,
  ThemeSetting,
  TranscriptionQuality,
} from '@scrb/contracts';
import { Button } from '../components/Button.tsx';
import { ActionDialog } from '../components/Dialog.tsx';
import { LocationField } from '../components/LocationField.tsx';
import { useBackend } from '../lib/backend-context.tsx';
import { readStored, writeStored } from '../lib/stored-value.ts';
import { useAction } from '../lib/use-action.ts';
import { useBackendData } from '../lib/use-backend-data.ts';
import { useTheme } from '../theme/ThemeProvider.tsx';
import { DataView } from './Screen.tsx';
import { AudioSection } from './settings/AudioSection.tsx';
import { ModelsSection } from './settings/ModelsSection.tsx';
import {
  PerformanceCheckRow,
  QUALITY_NAMES,
  usePerformanceCheck,
} from './settings/PerformanceCheck.tsx';
import { SplitLayout } from './SplitLayout.tsx';
import { SettingsNav, type SettingsGroup } from './settings/SettingsNav.tsx';
import styles from './SettingsScreen.module.css';

const load = (backend: Backend) =>
  Promise.all([backend.call('getSettings'), sourcesNow(backend)]).then(
    ([settings, { devices, apps }]) => [settings, devices, apps] as const,
  );

// Kept across screens, so leaving Settings and coming back never loses an unsaved change.
const DRAFT_KEY = 'scrb.settings.draft';

const THEME_OPTIONS: { value: ThemeSetting; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
];

const QUALITY_NOTES: { value: TranscriptionQuality; note?: string }[] = [
  { value: 'fast', note: 'no live text' },
  { value: 'balanced', note: 'default' },
  { value: 'accurate' },
];

/** Every note about a level shares one pair of brackets. */
const qualityOptions = (recommended: TranscriptionQuality | undefined) =>
  QUALITY_NOTES.map(({ value, note }) => {
    const notes = [note, value === recommended ? 'recommended for this PC' : undefined]
      .filter(Boolean)
      .join(', ');
    return { value, label: QUALITY_NAMES[value] + (notes ? ` (${notes})` : '') };
  });

const LENGTH_OPTIONS: { value: SummaryLength; label: string }[] = [
  { value: 'brief', label: 'Brief' },
  { value: 'full', label: 'Full' },
];

const PERIOD_OPTIONS: { value: AutoDeletePeriod; label: string }[] = [
  { value: 'never', label: 'Never' },
  { value: '15d', label: '15 days' },
  { value: '30d', label: '30 days' },
  { value: '60d', label: '60 days' },
  { value: '90d', label: '90 days' },
  { value: '180d', label: '180 days' },
  { value: '1y', label: '1 year' },
];

const SCOPE_OPTIONS: { value: AutoDeleteScope; label: string }[] = [
  { value: 'audioOnly', label: 'Audio' },
  { value: 'wholeMeeting', label: 'Whole meeting' },
];

const GROUPS: SettingsGroup[] = [
  { id: 'settings-theme', label: 'Theme' },
  { id: 'settings-audio', label: 'Audio' },
  { id: 'settings-transcription', label: 'Transcription' },
  { id: 'settings-models', label: 'Models' },
  { id: 'settings-storage', label: 'Storage' },
  { id: 'settings-location', label: 'Location' },
  { id: 'settings-notifications', label: 'Notifications' },
];

type Draft = Pick<
  AppSettings,
  | 'audio'
  | 'transcriptionQuality'
  | 'summaryDefaultLength'
  | 'autoDelete'
  | 'location'
  | 'voiceProfiles'
  | 'hideFillerWords'
  | 'hideRepeatedWords'
>;

const draftOf = ({
  audio,
  transcriptionQuality,
  summaryDefaultLength,
  autoDelete,
  location,
  voiceProfiles,
  hideFillerWords,
  hideRepeatedWords,
}: AppSettings): Draft => ({
  audio,
  transcriptionQuality,
  summaryDefaultLength,
  autoDelete,
  location,
  voiceProfiles,
  hideFillerWords,
  hideRepeatedWords,
});

const sameDraft = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b);

function autoDeleteSentence({ period, scope }: Draft['autoDelete']): string {
  const age = PERIOD_OPTIONS.find((option) => option.value === period)?.label.toLowerCase();
  return scope === 'audioOnly'
    ? `The audio of meetings older than ${age} will be permanently deleted. Transcripts and summaries stay.`
    : `Meetings older than ${age} will be permanently deleted: the audio, the transcript, the summary, the meeting notes and the exports.`;
}

function Select<T extends string>({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  disabled?: boolean;
  onChange(value: T): void;
}) {
  return (
    <label className={styles.field}>
      {label}
      <select
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value as T)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function NotificationRow({
  id,
  label,
  description,
}: {
  id: NotificationCategory;
  label: string;
  description: string;
}) {
  const enabled = useNotificationEnabled(id);
  return (
    <label className={styles.check}>
      <input
        type="checkbox"
        checked={enabled}
        onChange={(event) => setNotificationEnabled(id, event.target.checked)}
      />
      <span>
        {label}
        <span className={styles.help}>{description}</span>
      </span>
    </label>
  );
}

function NotificationToggles() {
  return (
    <div className={styles.notifyList}>
      {NOTIFICATION_CATEGORIES.map((category) => (
        <NotificationRow key={category.id} {...category} />
      ))}
    </div>
  );
}

function SettingsForm({
  initial,
  devices,
  apps,
}: {
  initial: AppSettings;
  devices: InputDevice[];
  apps: MeetingApp[];
}) {
  const backend = useBackend();
  const { theme, setTheme } = useTheme();
  const [saved, setSaved] = useState(draftOf(initial));
  const [storageLocation, setStorageLocation] = useState(initial.storageLocation);
  const move = useAction();
  const [draft, setDraft] = useState(() => readStored<Draft>(DRAFT_KEY) ?? draftOf(initial));
  const [confirming, setConfirming] = useState(false);
  const { busy, error, run } = useAction();
  const check = usePerformanceCheck();
  const dirty = !sameDraft(draft, saved);

  const change = (patch: Partial<Draft>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    writeStored(DRAFT_KEY, next);
  };
  const changeAudio = (patch: Partial<AudioSettings>) =>
    change({ audio: { ...draft.audio, ...patch } });
  const changeAutoDelete = (patch: Partial<Draft['autoDelete']>) =>
    change({ autoDelete: { ...draft.autoDelete, ...patch } });

  const discard = () => {
    setDraft(saved);
    writeStored(DRAFT_KEY, null);
  };

  const commit = async () => {
    const settings = await backend.call('updateSettings', draft);
    setSaved(draftOf(settings));
    setDraft(draftOf(settings));
    writeStored(DRAFT_KEY, null);
    setConfirming(false);
  };

  const save = () => {
    const autoDeleteChanged = JSON.stringify(draft.autoDelete) !== JSON.stringify(saved.autoDelete);
    if (autoDeleteChanged && draft.autoDelete.period !== 'never') setConfirming(true);
    else void run(commit);
  };

  return (
    <div className={styles.groups}>
      <section className={styles.section} role="group" aria-labelledby="settings-theme">
        <h2 id="settings-theme" className={styles.legend}>
          Theme
        </h2>
        <div className={styles.themeOptions}>
          {THEME_OPTIONS.map((option) => (
            <label key={option.value} className={styles.option}>
              <input
                type="radio"
                name="theme"
                value={option.value}
                checked={theme === option.value}
                onChange={() => setTheme(option.value)}
              />
              {option.label}
            </label>
          ))}
        </div>
      </section>

      <AudioSection audio={draft.audio} devices={devices} apps={apps} onChange={changeAudio} />

      <section className={styles.section} aria-labelledby="settings-transcription">
        <h2 id="settings-transcription" className={styles.legend}>
          Transcription and summaries
        </h2>
        <div className={styles.fields}>
          <Select
            label="Performance"
            value={draft.transcriptionQuality}
            options={qualityOptions(check.summary?.recommendedQuality)}
            onChange={(transcriptionQuality) => change({ transcriptionQuality })}
          />
          <Select
            label="Summary default length"
            value={draft.summaryDefaultLength}
            options={LENGTH_OPTIONS}
            onChange={(summaryDefaultLength) => change({ summaryDefaultLength })}
          />
        </div>
        <p className={styles.help}>
          Balanced runs cooler, but the final transcript takes longer. Full power is quicker but
          runs hotter. Light has no live text: the words appear after Stop. Changes apply to the
          next recording.
        </p>
        <PerformanceCheckRow check={check} />
        <label className={`${styles.check} ${styles.afterHelp}`}>
          <input
            type="checkbox"
            checked={draft.voiceProfiles}
            onChange={(event) => change({ voiceProfiles: event.target.checked })}
          />
          <span>
            Recognize speakers across meetings
            <span className={styles.help}>
              Learns each voice from new recordings so the Speakers page can name them. Turning it
              off keeps the voices already learned.
            </span>
          </span>
        </label>
        <label className={`${styles.check} ${styles.afterHelp}`}>
          <input
            type="checkbox"
            checked={draft.hideFillerWords}
            onChange={(event) => change({ hideFillerWords: event.target.checked })}
          />
          <span>
            Hide filler words
            <span className={styles.help}>
              Hides words such as “um” and “uh” in saved transcripts, search and exports. Nothing is
              deleted, and you can turn it off at any time.
            </span>
          </span>
        </label>
        <label className={`${styles.check} ${styles.afterHelp}`}>
          <input
            type="checkbox"
            checked={draft.hideRepeatedWords}
            onChange={(event) => change({ hideRepeatedWords: event.target.checked })}
          />
          <span>
            Hide repeated words
            <span className={styles.help}>
              Shows a stammer such as “I I think” as “I think”. Only short common words are
              collapsed.
            </span>
          </span>
        </label>
      </section>

      <ModelsSection />

      <section className={styles.section} aria-labelledby="settings-storage">
        <h2 id="settings-storage" className={styles.legend}>
          Storage
        </h2>
        <div className={styles.inline}>
          <span className={styles.path}>{storageLocation}</span>
          <Button
            disabled={move.busy}
            aria-describedby="settings-storage-move-help"
            onClick={() =>
              void move.run(async () => {
                const settings = await backend.call('pickStorageLocation');
                setStorageLocation(settings.storageLocation);
              })
            }
          >
            Change location…
          </Button>
        </div>
        <p id="settings-storage-move-help" className={styles.help}>
          {move.busy
            ? 'Working on your library. Scribe asks you to confirm, copies it, checks the copy, then restarts.'
            : 'Choose any folder. Scribe copies your library there, checks the copy, then restarts. The current folder is kept until you remove it yourself.'}
        </p>
        {move.error && (
          <p role="alert" className={styles.error}>
            {move.error}
          </p>
        )}
        <div className={styles.fields}>
          <Select
            label="Auto-delete meetings after"
            value={draft.autoDelete.period}
            options={PERIOD_OPTIONS}
            onChange={(period) => changeAutoDelete({ period })}
          />
          <Select
            label="What to delete"
            value={draft.autoDelete.scope}
            options={SCOPE_OPTIONS}
            disabled={draft.autoDelete.period === 'never'}
            onChange={(scope) => changeAutoDelete({ scope })}
          />
        </div>
        {draft.autoDelete.period !== 'never' && (
          <p className={styles.help}>{autoDeleteSentence(draft.autoDelete)}</p>
        )}
      </section>

      <section className={styles.section} aria-labelledby="settings-location">
        <h2 id="settings-location" className={styles.legend}>
          Location for the privacy banner
        </h2>
        <LocationField
          value={draft.location}
          idleNote="Some places have laws about voice data. Scribe builds voice profiles, and this answer decides whether a privacy banner shows when you record."
          onChange={(location) => change({ location })}
        />
      </section>

      <section className={styles.section} aria-labelledby="settings-notifications">
        <h2 id="settings-notifications" className={styles.legend}>
          Notifications
        </h2>
        <p className={styles.help}>
          Choose which banners appear. A change applies at once and is not part of Save.
        </p>
        <NotificationToggles />
        <p className={styles.help}>
          Errors and anything that affects recording or the safety of your data, such as storage,
          permissions and failures, always show.
        </p>
      </section>

      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <div className={styles.saveDock} data-open={dirty}>
        {dirty && (
          <div className={styles.saveBar} role="status">
            <span>You have unsaved changes.</span>
            <div className={styles.actions}>
              <Button disabled={busy} onClick={discard}>
                Discard
              </Button>
              <Button variant="primary" disabled={busy} onClick={save}>
                Save
              </Button>
            </div>
          </div>
        )}
      </div>
      {confirming && (
        <ActionDialog
          title="Turn on auto-delete?"
          confirmLabel="Save and turn on"
          danger
          onConfirm={commit}
          onCancel={() => setConfirming(false)}
        >
          <p>{autoDeleteSentence(draft.autoDelete)} This cannot be undone.</p>
        </ActionDialog>
      )}
    </div>
  );
}

export function SettingsScreen() {
  const backend = useBackend();
  const { state, reload } = useBackendData(load);
  // Lists shown from the cache are refreshed once behind the screen; the screen reloads only if they differ.
  useEffect(() => {
    const before = cachedSources();
    if (!before) return;
    let current = true;
    fetchSources(backend).then(
      (fresh) => {
        if (current && JSON.stringify(fresh) !== JSON.stringify(before)) reload();
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [backend, reload]);
  useEffect(
    () =>
      backend.on('deviceChanged', () => {
        forgetSources();
        reload();
      }),
    [backend, reload],
  );
  return (
    <SplitLayout
      title="Settings"
      helpChapter={12}
      list={state.status === 'ready' ? <SettingsNav groups={GROUPS} /> : null}
    >
      <DataView state={state}>
        {([settings, devices, apps]) => (
          <SettingsForm initial={settings} devices={devices} apps={apps} />
        )}
      </DataView>
    </SplitLayout>
  );
}
