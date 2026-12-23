import { useId } from 'react';
import {
  WHOLE_COMPUTER_SOURCE_ID,
  type InputDevice,
  type MeetingApp,
  type SourceSelection,
} from '@scrb/contracts';
import { SelectNote, type FieldNote } from '../../components/SelectNote.tsx';
import styles from '../LiveScreen.module.css';

const WHOLE_COMPUTER: MeetingApp = {
  id: WHOLE_COMPUTER_SOURCE_ID,
  name: 'Whole computer audio',
  kind: 'wholeComputer',
  isRunning: true,
};

function withFallback(apps: MeetingApp[]): MeetingApp[] {
  return apps.some((app) => app.kind === 'wholeComputer') ? apps : [...apps, WHOLE_COMPUTER];
}

interface SourcePickersProps {
  devices: InputDevice[];
  apps: MeetingApp[];
  selection: SourceSelection;
  /** True while a switch during a recording is in flight. */
  switching?: boolean;
  /** True where the recorder cannot change sources mid-recording (Windows today). */
  locked?: boolean;
  onSelect(selection: SourceSelection): void;
}

export function SourcePickers({
  devices,
  apps,
  selection,
  switching = false,
  locked = false,
  onSelect,
}: SourcePickersProps) {
  const appId = useId();
  const micId = useId();
  const choices = withFallback(apps);
  const app = choices.find((item) => item.id === selection.meetingAppId) ?? WHOLE_COMPUTER;
  const mic = devices.find((device) => device.id === selection.micDeviceId);
  const defaultMic = devices.find((device) => device.isSystemDefault);

  const useWholeComputer = () => onSelect({ ...selection, meetingAppId: WHOLE_COMPUTER_SOURCE_ID });

  // While switching both boxes are dimmed, which says enough; the status below tells screen readers.
  const appNote: FieldNote | null = switching
    ? null
    : locked
      ? { tone: 'info', text: 'Stop recording to change the meeting app.' }
      : !app.isRunning
        ? {
            tone: 'warning',
            text: 'This app isn’t running.',
            tip: (
              <>
                This app isn’t running.{'\n'}
                <button
                  type="button"
                  tabIndex={-1}
                  className={styles.linkButton}
                  onClick={useWholeComputer}
                >
                  Use Whole computer audio
                </button>
              </>
            ),
          }
        : app.kind === 'browser'
          ? { tone: 'info', text: 'Records the entire browser, including other tabs.' }
          : null;
  const micNote: FieldNote | null = switching
    ? null
    : locked
      ? { tone: 'info', text: 'Stop recording to change the microphone.' }
      : (mic ?? defaultMic)?.transport === 'bluetoothHandsFree'
        ? { tone: 'warning', text: 'Hands-free Bluetooth lowers the audio quality.' }
        : null;

  return (
    <div className={styles.pickers} aria-busy={switching}>
      <div className={`${styles.picker} ${styles.appPicker}`}>
        <label htmlFor={appId}>Meeting app</label>
        <SelectNote note={appNote}>
          <select
            id={appId}
            value={app.id}
            disabled={switching || locked}
            onChange={(event) => onSelect({ ...selection, meetingAppId: event.target.value })}
          >
            {choices.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
                {item.isRunning ? '' : ' (not running)'}
              </option>
            ))}
          </select>
        </SelectNote>
      </div>
      <div className={`${styles.picker} ${styles.micPicker}`}>
        <label htmlFor={micId}>Microphone</label>
        <SelectNote note={micNote}>
          <select
            id={micId}
            value={selection.micDeviceId ?? ''}
            disabled={switching || locked}
            onChange={(event) =>
              onSelect({ ...selection, micDeviceId: event.target.value || null })
            }
          >
            <option value="">System default{defaultMic ? ` (${defaultMic.name})` : ''}</option>
            {devices.map((device) => (
              <option key={device.id} value={device.id}>
                {device.name}
              </option>
            ))}
          </select>
        </SelectNote>
      </div>
      <span className={styles.srOnly} role="status">
        {switching ? 'Switching…' : ''}
      </span>
    </div>
  );
}
