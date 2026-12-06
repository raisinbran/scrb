import { useState } from 'react';
import type { Backend, LibraryRecovery } from '@scrb/contracts';
import { useBackend } from '../lib/backend-context.tsx';
import { useAction } from '../lib/use-action.ts';
import { useBackendData } from '../lib/use-backend-data.ts';
import { Button } from './Button.tsx';
import { Dialog, DialogActions } from './Dialog.tsx';
import styles from './LibraryRecoveryDialog.module.css';

const load = (backend: Backend) => backend.call('getLibraryRecovery');

function PathRow({ label, path }: { label: string; path: string }) {
  return (
    <div className={styles.row}>
      <span className={styles.label}>{label}</span>
      <code className={styles.path}>{path}</code>
    </div>
  );
}

/**
 * Shown when Scribe starts after a library move and cannot find the new folder. It cannot be
 * dismissed: nothing else works until the person picks a way forward. Nothing is ever deleted.
 */
export function LibraryRecoveryDialog() {
  const backend = useBackend();
  const { state } = useBackendData(load);
  const [confirming, setConfirming] = useState(false);
  const { busy, error, run } = useAction();

  if (state.status !== 'ready' || state.data === null) return null;
  const recovery: LibraryRecovery = state.data;
  const earlier = recovery.earlierFolder;
  const act = (action: 'switchToEarlier' | 'tryAgain' | 'openEarlierFolder') =>
    void run(() => backend.call('resolveLibraryRecovery', { action }));

  if (confirming && earlier) {
    return (
      <Dialog title="Switch to your earlier library?">
        <div className={styles.body}>
          <PathRow label="Scribe will open" path={earlier} />
          <PathRow label="and stop using" path={recovery.newFolder} />
          <p className={styles.note}>
            Nothing is deleted in either folder. Anything recorded in the new folder since the move
            will not appear in the earlier library.
          </p>
        </div>
        <div className={styles.errorSlot}>
          {error && (
            <p role="alert" className={styles.error}>
              {error}
            </p>
          )}
        </div>
        <DialogActions>
          <Button onClick={() => setConfirming(false)} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => act('switchToEarlier')} disabled={busy}>
            Switch back
          </Button>
        </DialogActions>
      </Dialog>
    );
  }

  return (
    <Dialog title="Your library is not in its new folder">
      <div className={styles.body}>
        <p className={styles.lead}>Nothing was deleted. Your recordings are safe.</p>
        <PathRow label="New folder (not found)" path={recovery.newFolder} />
        {earlier && <PathRow label="Earlier library (safe)" path={earlier} />}
        <p className={styles.note}>
          If the new folder is on an external, network or synced drive, reconnect it or let it
          finish syncing, then try again.
        </p>
      </div>
      <div className={styles.errorSlot}>
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
      </div>
      <DialogActions>
        {earlier && (
          <Button onClick={() => act('openEarlierFolder')} disabled={busy}>
            Open earlier folder
          </Button>
        )}
        <Button onClick={() => act('tryAgain')} disabled={busy}>
          Try again
        </Button>
        {earlier && (
          <Button variant="primary" onClick={() => setConfirming(true)} disabled={busy}>
            Use earlier library
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
