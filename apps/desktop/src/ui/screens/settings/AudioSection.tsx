import { cloneElement, Fragment, type ReactElement } from 'react';
import { IconButton } from '../../components/IconButton.tsx';
import type { AudioSettings, InputDevice, MeetingApp, NoiseSuppression } from '@scrb/contracts';
import { Tooltip } from '../../components/Tooltip.tsx';
import { MicTest } from '../live/MicTest.tsx';
import { PRESET_OPTIONS, type PresetControls } from './presets.ts';
import styles from '../SettingsScreen.module.css';

const DEFAULT_SENSITIVITY_DB = -40;

const NOISE_OPTIONS: { value: NoiseSuppression; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'standard', label: 'Standard' },
  { value: 'strong', label: 'Strong' },
];

type ToggleKey =
  | 'echoCancellation'
  | 'automaticGainControl'
  | 'advancedVoiceActivity'
  | 'bypassSystemInputProcessing'
  | 'noAudioWarning'
  | 'deviceSuggestions';

const TOGGLES: { key: ToggleKey; label: string; description?: string }[] = [
  {
    key: 'echoCancellation',
    label: 'Echo cancellation',
    description:
      'Experimental, off unless switched on for testing. Windows: removes speaker echo from your words in the transcript. macOS: voice processing during capture that may duck other audio. No effect on normal capture.',
  },
  { key: 'automaticGainControl', label: 'Automatic gain control' },
  {
    key: 'bypassSystemInputProcessing',
    label: 'Bypass system audio input processing',
    description:
      'Experimental; also turns off the echo paths above. Does not bypass normal mic enhancements.',
  },
  { key: 'advancedVoiceActivity', label: 'Advanced voice activity' },
  { key: 'noAudioWarning', label: 'No audio detected warning' },
  { key: 'deviceSuggestions', label: 'Audio device suggestions' },
];

/**
 * Greyed-out controls that do nothing yet each get a tooltip that starts with one word saying why
 * (owner decision, 2026-12-19). Echo cancellation and Bypass work on experimental paths, so they have none.
 */
const PLACEHOLDER_TIPS: Record<string, string> = {
  preset: "Placeholder: profiles don't change capture yet.",
  noiseSuppression: "Placeholder: noise suppression doesn't change capture yet.",
  automaticGainControl: "Placeholder: this doesn't change microphone gain yet.",
  advancedVoiceActivity: "Placeholder: this doesn't change speech detection yet.",
  noAudioWarning: "Placeholder: silence warnings aren't built yet.",
  deviceSuggestions: "Placeholder: device-change prompts aren't built yet.",
  inputSensitivity: "Placeholder: this doesn't change speech detection yet.",
};

const isPresetControl = (key: string): key is keyof PresetControls =>
  [
    'noiseSuppression',
    'echoCancellation',
    'automaticGainControl',
    'bypassSystemInputProcessing',
  ].includes(key);

const PRESET_TOGGLES = TOGGLES.filter(({ key }) => isPresetControl(key));
const OTHER_TOGGLES = TOGGLES.filter(({ key }) => !isPresetControl(key));
const isExperimentalAecControl = (key: string) =>
  key === 'echoCancellation' || key === 'bypassSystemInputProcessing';

interface AudioSectionProps {
  audio: AudioSettings;
  devices: InputDevice[];
  apps: MeetingApp[];
  onChange(patch: Partial<AudioSettings>): void;
}

const PRESET_TIP =
  'These profiles are saved preferences only; they do not currently change normal capture or speech recognition.';

export function AudioSection({ audio, devices, apps, onChange }: AudioSectionProps) {
  const systemDefault = devices.find((device) => device.isSystemDefault);
  const selectedMic =
    audio.micDeviceId === null
      ? systemDefault
      : devices.find((device) => device.id === audio.micDeviceId);
  const micMissing = audio.micDeviceId !== null && selectedMic === undefined;
  const sensitivity = audio.inputSensitivityDb;

  // A disabled control cannot take focus, so its row does: keyboard users reach the tip too.
  const placeholder = (
    key: string,
    node: ReactElement<{ 'aria-describedby'?: string; tabIndex?: number }>,
  ) => {
    const tip = PLACEHOLDER_TIPS[key];
    if (!tip) return node;
    return <Tooltip label={tip}>{cloneElement(node, { tabIndex: 0 })}</Tooltip>;
  };

  return (
    <section className={styles.section} aria-labelledby="settings-audio">
      <h2 id="settings-audio" className={styles.legend}>
        Audio
      </h2>
      <MicTest
        sources={{ micDeviceId: audio.micDeviceId, meetingAppId: audio.meetingAppId }}
        devices={devices}
      />
      <p id="audio-processing-unavailable" className={styles.help}>
        Noise suppression, gain, sensitivity and the profiles below are coming in a later version.
        They do not change your recordings yet. Echo cancellation and Bypass only affect
        experimental echo paths (Windows transcript echo removal, macOS capture) that are off by
        default.
      </p>
      <fieldset className={styles.group}>
        <legend className={`${styles.groupLabel} ${styles.legendRow}`}>
          Input Profile
          <IconButton label="About presets" icon="info" tip={PRESET_TIP} />
        </legend>
        {PRESET_OPTIONS.map((option) => (
          <Fragment key={option.value}>
            {placeholder(
              'preset',
              <label className={styles.check}>
                <input
                  type="radio"
                  name="audio-preset"
                  checked={audio.preset === option.value}
                  disabled
                  aria-describedby="audio-processing-unavailable"
                />
                <span>
                  {option.label}
                  <span className={styles.help}>{option.description}</span>
                </span>
              </label>,
            )}
          </Fragment>
        ))}
      </fieldset>

      <div className={styles.fields}>
        {placeholder(
          'noiseSuppression',
          <label className={styles.field}>
            Noise suppression
            <select
              disabled
              aria-describedby="audio-processing-unavailable"
              value={audio.noiseSuppression}
            >
              {NOISE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>,
        )}
        {PRESET_TOGGLES.map((toggle) => (
          <Fragment key={toggle.key}>
            {placeholder(
              toggle.key,
              <label className={styles.check}>
                <input
                  type="checkbox"
                  disabled={!isExperimentalAecControl(toggle.key)}
                  aria-describedby="audio-processing-unavailable"
                  checked={audio[toggle.key]}
                  onChange={(event) => {
                    if (toggle.key === 'echoCancellation') {
                      onChange({ echoCancellation: event.target.checked, preset: 'custom' });
                    } else if (toggle.key === 'bypassSystemInputProcessing') {
                      onChange({
                        bypassSystemInputProcessing: event.target.checked,
                        preset: 'custom',
                      });
                    }
                  }}
                />
                <span>
                  {toggle.label}
                  {toggle.description && <span className={styles.help}>{toggle.description}</span>}
                </span>
              </label>,
            )}
          </Fragment>
        ))}
      </div>

      <div className={styles.fields}>
        {placeholder(
          'inputSensitivity',
          <div className={styles.field}>
            <label htmlFor="input-sensitivity">Input sensitivity</label>
            <div className={styles.slider}>
              <input
                id="input-sensitivity"
                type="range"
                min={-100}
                max={0}
                step={1}
                disabled
                aria-describedby="audio-processing-unavailable"
                value={sensitivity === 'auto' ? DEFAULT_SENSITIVITY_DB : sensitivity}
                aria-valuetext={sensitivity === 'auto' ? 'Automatic' : `${sensitivity} dB`}
              />
              <output>{sensitivity === 'auto' ? 'Automatic' : `${sensitivity} dB`}</output>
            </div>
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={sensitivity === 'auto'}
                disabled
                aria-describedby="audio-processing-unavailable"
              />
              <span>Automatic</span>
            </label>
          </div>,
        )}
        {OTHER_TOGGLES.map((toggle) => (
          <Fragment key={toggle.key}>
            {placeholder(
              toggle.key,
              <label className={styles.check}>
                <input
                  type="checkbox"
                  disabled
                  aria-describedby="audio-processing-unavailable"
                  checked={audio[toggle.key]}
                />
                <span>{toggle.label}</span>
              </label>,
            )}
          </Fragment>
        ))}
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
