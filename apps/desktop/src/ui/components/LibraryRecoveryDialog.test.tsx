import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BackendProvider } from '../lib/backend-context.tsx';
import { MockBackend } from '../mocks/index.ts';
import { LibraryRecoveryDialog } from './LibraryRecoveryDialog.tsx';

describe('LibraryRecoveryDialog', () => {
  let backend: MockBackend;
  beforeEach(() => {
    backend = new MockBackend();
  });
  afterEach(() => {
    cleanup();
    backend.dispose();
  });
  const show = () =>
    render(
      <BackendProvider backend={backend}>
        <LibraryRecoveryDialog />
      </BackendProvider>,
    );

  it('shows nothing in a normal run', async () => {
    show();
    await Promise.resolve();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('names both folders, promises nothing was deleted, and names no sync provider', async () => {
    backend.arm('libraryRecovery');
    show();
    const dialog = await screen.findByRole('dialog', { name: /not in its new folder/i });
    expect(dialog.textContent).toContain('Scribe Library (new location)');
    expect(dialog.textContent).toContain('Documents');
    expect(dialog.textContent).toContain('Nothing was deleted');
    expect(dialog.textContent).not.toMatch(/onedrive|dropbox|icloud|google/i);
    expect(screen.getByRole('button', { name: 'Use earlier library' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open earlier folder' })).toBeTruthy();
  });

  it('asks before switching, lets the person cancel, then switches', async () => {
    backend.arm('libraryRecovery');
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Use earlier library' }));
    const confirm = await screen.findByRole('dialog', { name: /switch to your earlier library/i });
    expect(confirm.textContent).toContain('Nothing is deleted in either folder');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await screen.findByRole('dialog', { name: /not in its new folder/i });
    expect(backend.isArmed('libraryRecovery')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Use earlier library' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Switch back' }));
    await waitFor(() => expect(backend.isArmed('libraryRecovery')).toBe(false));
  });
});
