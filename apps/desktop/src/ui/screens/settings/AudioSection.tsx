import type { AudioSettings, InputDevice, MeetingApp } from '@scrb/contracts';
import { Tooltip } from '../../components/Tooltip.tsx';
import { MicTest } from '../live/MicTest.tsx';
import styles from '../SettingsScreen.module.css';

type ToggleKey =
  | 'echoCancellation'
  | 'automaticGainControl'
  | 'bypassSystemInputProcessing'
  | 'noAudioWarning'
  | 'deviceSuggestions';

const TOGGLES: { key: ToggleKey; label: string; description?: string; placeholder?: string }[] = [
  {
    key: 'echoCancellation',
    label: 'Echo cancellation',
    placeholder: "Placeholder: this switch doesn't remove echo yet.",
  },
  {
    key: 'automaticGainControl',
    label: 'Automatic gain control',
    description: 'Evens out quiet speech for the final transcript. Recordings are unchanged.',
  },
  {
    key: 'bypassSystemInputProcessing',
    label: 'Bypass system audio input processing',
    placeholder: "Placeholder: microphone effects can't be skipped yet.",
  },
  {
    key: 'noAudioWarning',
    label: 'No audio detected warning',
    description: 'Tells you while recording if the microphone sends no sound at all.',
  },
  {
    key: 'deviceSuggestions',
    label: 'Audio device suggestions',
    placeholder: "Placeholder: device-change prompts aren't built yet.",
  },
];

interface AudioSectionProps {
  audio: AudioSettings;
  devices: InputDevice[];
  apps: MeetingApp[];
  onChange(patch: Partial<AudioSettings>): void;
}

export function AudioSection({ audio, devices, apps, onChange }: AudioSectionProps) {
  const systemDefault = devices.find((device) => device.isSystemDefault);
  const selectedMic =
    audio.micDeviceId === null
      ? systemDefault
      : devices.find((device) => device.id === audio.micDeviceId);
  const micMissing = audio.micDeviceId !== null && selectedMic === undefined;

  return (
    <section className={styles.section} aria-labelledby="settings-audio">
      <h2 id="settings-audio" className={styles.legend}>
        Audio
      </h2>
      <MicTest
        sources={{ micDeviceId: audio.micDeviceId, meetingAppId: audio.meetingAppId }}
        devices={devices}
      />
      <div className={styles.fields}>
        {TOGGLES.map(({ key, label, description, placeholder }) => {
          const row = (
            // A disabled control cannot take focus, so its row does: keyboard users reach the tip too.
            <label key={key} className={styles.check} tabIndex={placeholder ? 0 : undefined}>
              <input
                type="checkbox"
                disabled={placeholder !== undefined}
                checked={audio[key]}
                onChange={(event) => onChange({ [key]: event.target.checked })}
              />
              <span>
                {label}
                {description && <span className={styles.help}>{description}</span>}
              </span>
            </label>
          );
          return placeholder ? (
            <Tooltip key={key} label={placeholder} placement="above">
              {row}
            </Tooltip>
          ) : (
            row
          );
        })}
      </div>

      <div className={styles.fields}>
        <label className={styles.field}>
          Microphone
          <select
            value={audio.micDeviceId ?? ''}
            onChange={(event) => onChange({ micDeviceId: event.target.value || null })}
          >
            <option value="">System default ({systemDefault?.name ?? 'none found'})</option>
            {devices.map((device) => (
              <option key={device.id} value={device.id}>
                {device.name}
              </option>
            ))}
            {micMissing && (
              <option value={audio.micDeviceId ?? ''}>Selected microphone not connected</option>
            )}
          </select>
        </label>
        {selectedMic?.transport === 'bluetoothHandsFree' && (
          <p role="status" className={styles.warning}>
            This Bluetooth headset is in hands-free mode, which lowers its sound quality.
          </p>
        )}
        <label className={styles.field}>
          Meeting app
          <select
            value={audio.meetingAppId}
            onChange={(event) => onChange({ meetingAppId: event.target.value })}
          >
            {apps.map((app) => (
              <option key={app.id} value={app.id}>
                {app.name}
              </option>
            ))}
          </select>
        </label>
      </div>
    </section>
  );
}
