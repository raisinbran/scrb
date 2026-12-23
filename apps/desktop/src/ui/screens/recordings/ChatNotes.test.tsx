import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendProvider } from '../../lib/backend-context.tsx';
import { MockBackend } from '../../mocks/index.ts';
import { ChatNotesSection } from './ChatNotesSection.tsx';
import { isReadableReply, missingText } from './chat-notes.ts';

const REPLY =
  '```json\n' +
  JSON.stringify({
    claims: [
      { kind: 'decision', lines: 'L1', claim: 'The invented page ships without the video.' },
      { kind: 'action', lines: 'L2', claim: 'Sam will cap the beta at 98765 users.' },
      { kind: 'tentative', lines: 'L9999', claim: 'This cites a line that is not there.' },
    ],
  }) +
  '\n```';

describe('meeting notes from ChatGPT', () => {
  let backend: MockBackend;
  let copied: string[];
  const onPlay = vi.fn();

  beforeEach(() => {
    backend = new MockBackend();
    copied = [];
    vi.stubGlobal('navigator', {
      ...window.navigator,
      clipboard: { writeText: async (text: string) => void copied.push(text) },
    });
  });
  afterEach(() => {
    cleanup();
    backend.dispose();
    vi.unstubAllGlobals();
    onPlay.mockReset();
  });

  const show = (meetingId = 'meeting-imported', unfinished = false) =>
    render(
      <BackendProvider backend={backend}>
        <ChatNotesSection meetingId={meetingId} unfinished={unfinished} onPlay={onPlay} />
      </BackendProvider>,
    );
  const button = async (name: string | RegExp) =>
    (await screen.findByRole('button', { name })) as HTMLButtonElement;
  const openDialog = async () => {
    fireEvent.click(await button('Prepare for ChatGPT'));
    return screen.findByRole('dialog', { name: 'Meeting notes with your ChatGPT' });
  };
  const paste = async (text: string) =>
    fireEvent.change(await screen.findByLabelText("ChatGPT's reply"), { target: { value: text } });
  const addNotes = async () => {
    await openDialog();
    await paste(REPLY);
    fireEvent.click(await button('Add notes'));
    await screen.findByText('Unchecked draft');
  };

  it('says the transcript leaves the computer, saves the file and copies the message it shows', async () => {
    show();
    const dialog = await openDialog();
    expect(within(dialog).getByText(/leaves this computer when you attach it/)).toBeTruthy();
    expect(within(dialog).getByText(/at Instant level or higher/)).toBeTruthy();
    fireEvent.click(await button('Save transcript file'));
    expect(await screen.findByText('Saved: transcript-for-ChatGPT.txt')).toBeTruthy();
    fireEvent.click(await button('Copy message'));
    expect(await screen.findByText('Copied')).toBeTruthy();
    expect(dialog.querySelector('pre')!.textContent).toBe(copied.join());
  });

  it('keeps Add notes greyed until the reply is readable', async () => {
    show();
    await openDialog();
    await paste('');
    expect((await button('Add notes')).disabled).toBe(true);
    await paste('Sure! Here are the main points.');
    expect((await button('Add notes')).disabled).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain("couldn't read this reply");
    await paste(REPLY);
    expect((await button('Add notes')).disabled).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the draft with its label, sources and warnings, and copies it with the label', async () => {
    show();
    await addNotes();
    expect(screen.getByText('The invented page ships without the video.')).toBeTruthy();
    expect(screen.getByText('Check: "98765" is not in those lines')).toBeTruthy();
    expect(screen.getByText(/left out 1 item/)).toBeTruthy();
    expect(screen.getByText('None listed.')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: /^Play from/ })[0]!);
    expect(onPlay).toHaveBeenCalledTimes(1);
    fireEvent.click(await button('Copy notes'));
    await waitFor(() => expect(copied.at(-1)).toContain('unchecked draft from ChatGPT'));
    expect(copied.at(-1)).toContain('- The invented page ships without the video.');
  });

  it('explains a reply that matches nothing, and saves nothing', async () => {
    show();
    await openDialog();
    await paste(
      '{"claims":[{"kind":"decision","lines":"L9999","claim":"Not from this meeting."}]}',
    );
    fireEvent.click(await button('Add notes'));
    expect((await screen.findByRole('alert')).textContent).toContain('Nothing in this reply');
    expect(await backend.call('getChatNotes', { meetingId: 'meeting-imported' })).toBeNull();
  });

  it('asks for a new copy when the transcript changed in between', async () => {
    show();
    await openDialog();
    await paste(REPLY);
    const page = { meetingId: 'meeting-imported', offset: 0, limit: 1 };
    const word = (await backend.call('getTranscript', page)).segments[0]!.words[0]!;
    await backend.call('applyCorrection', {
      meetingId: 'meeting-imported',
      range: { firstWordId: word.id, lastWordId: word.id },
      text: 'Changed',
      remember: false,
    });
    fireEvent.click(await button('Add notes'));
    expect((await screen.findByRole('alert')).textContent).toContain('No notes were added');
    await waitFor(() =>
      expect((screen.getByLabelText("ChatGPT's reply") as HTMLTextAreaElement).value).toBe(''),
    );
  });

  it('removes one note, and deletes all only after asking', async () => {
    show();
    await addNotes();
    fireEvent.click(await button('Remove: The invented page ships without the video.'));
    await waitFor(() =>
      expect(screen.queryByText('The invented page ships without the video.')).toBeNull(),
    );
    fireEvent.click(await button('Delete notes'));
    const dialog = await screen.findByRole('dialog', { name: 'Delete these notes?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete notes' }));
    expect(await button('Prepare for ChatGPT')).toBeTruthy();
  });

  it('gives each file its own buttons and reply when a meeting needs two', async () => {
    const real = backend.call.bind(backend) as (name: string, request: unknown) => unknown;
    const prompt = await backend.call('getNotesPrompt', { meetingId: 'meeting-imported' });
    const [only] = prompt.parts;
    const parts = [1, 2].map((part) => ({ ...only!, part, total: 2, level: 'medium' }));
    vi.spyOn(backend, 'call').mockImplementation(((name: string, request: unknown) =>
      name === 'getNotesPrompt'
        ? Promise.resolve({ ...prompt, parts })
        : real(name, request)) as never);
    show();
    await openDialog();
    expect(await button('Save file 2')).toBeTruthy();
    expect(await button('Copy message 2')).toBeTruthy();
    expect(screen.getByLabelText("ChatGPT's reply to part 2")).toBeTruthy();
    expect(screen.getAllByText(/at Medium level or higher/)).toHaveLength(2);
  });

  it('is greyed with the reason while the final transcript is not ready', async () => {
    show('meeting-final-pass', true);
    expect((await button('Prepare for ChatGPT')).disabled).toBe(true);
    expect(screen.getByText("Waiting: the final transcript isn't ready yet.")).toBeTruthy();
  });

  it('words the checks plainly', () => {
    expect(missingText(['20', 'Noor'])).toBe('Check: "20" and "Noor" are not in those lines');
    expect(isReadableReply(`Here: ${REPLY} Done.`)).toBe(true);
    expect(isReadableReply('{"items":[]}')).toBe(false);
  });
});
