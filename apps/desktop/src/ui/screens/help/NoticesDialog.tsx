import { useMemo, useState } from 'react';
import type { Backend, LicenseEntry } from '@scrb/contracts';
import { Button } from '../../components/Button.tsx';
import { Dialog, DialogActions } from '../../components/Dialog.tsx';
import dialog from '../../components/Dialog.module.css';
import { useBackendData } from '../../lib/use-backend-data.ts';
import { DataView } from '../Screen.tsx';
import styles from './NoticesDialog.module.css';

const load = (backend: Backend) => backend.call('getLicenses');
const LINES_PER_PART = 200;

/** Chromium's own notice is over 3 MB, so the text is laid out in parts, only near the view. */
function NoticeText({ entry }: { entry: LicenseEntry }) {
  const parts = useMemo(() => {
    const lines = entry.text.split('\n');
    const joined: string[] = [];
    for (let at = 0; at < lines.length; at += LINES_PER_PART) {
      joined.push(lines.slice(at, at + LINES_PER_PART).join('\n'));
    }
    return joined;
  }, [entry]);
  return (
    <div className={styles.text} role="region" aria-label="Notice text" tabIndex={0}>
      {parts.map((part, index) => (
        <div key={index} className={styles.part}>
          {part}
        </div>
      ))}
    </div>
  );
}

function Notices({ entries }: { entries: LicenseEntry[] }) {
  const [chosen, setChosen] = useState(0);
  const entry = entries[chosen];
  if (!entry) return <p>Verified third-party notices are not yet available in this build.</p>;
  return (
    <div className={dialog.body}>
      <label className={dialog.field}>
        Software
        <select value={chosen} onChange={(event) => setChosen(Number(event.target.value))}>
          {entries.map((item, index) => (
            <option key={`${item.name}-${item.version}`} value={index}>
              {item.name} {item.version} ({item.license})
            </option>
          ))}
        </select>
      </label>
      <NoticeText key={chosen} entry={entry} />
    </div>
  );
}

/** Reads the notices only when opened; together they are several megabytes of text. */
export function NoticesDialog({ onClose }: { onClose(): void }) {
  const { state } = useBackendData(load);
  return (
    <Dialog title="Third-party notices" size="wide" onClose={onClose}>
      <DataView state={state}>{(entries) => <Notices entries={entries} />}</DataView>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
