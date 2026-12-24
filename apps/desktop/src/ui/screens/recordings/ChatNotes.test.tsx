import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendProvider } from '../../lib/backend-context.tsx';
import { MockBackend } from '../../mocks/index.ts';
import { ChatNotesSection } from './ChatNotesSection.tsx';
import type { ChatNotes } from '@scrb/contracts';
import { isReadableReply, missingText, notesAsHtml, notesAsText } from './chat-notes.ts';

const AGENDA = '1. Launch\n   - Page';
const REPLY = [
  'Here you go:',
  '```',
  '1. Launch [A1]',
  '   • Page [A2]',
  '      o AB: The invented page ships without the video. [L1]',
  '         - CD: Caps the beta at 98765 users. [L2]',
  '      o AB: This cites a line that is not there. [L9999]',
  '2. Open Discussion [A4]',
  '```',
].join('\n');
const HEADING = { title: 'Invented review', startedAt: '2027-03-01T18:00:00.000Z' };

describe('meeting notes from an AI chat', () => {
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
        <ChatNotesSection
          meetingId={meetingId}
          heading={HEADING}
          unfinished={unfinished}
          onPlay={onPlay}
        />
      </BackendProvider>,
    );
  const button = async (name: string | RegExp) =>
    (await screen.findByRole('button', { name })) as HTMLButtonElement;
  const openDialog = async () => {
    fireEvent.click(await button('Prepare for AI chat'));
    return screen.findByRole('dialog', { name: 'Meeting notes with your AI chat' });
  };
  const pick = async (name = 'Agenda minutes') =>
    fireEvent.click(await screen.findByRole('radio', { name: new RegExp(`^${name}`) }));
  const typeAgenda = async (text = AGENDA) =>
    fireEvent.change(await screen.findByRole('textbox', { name: /^Agenda/ }), {
      target: { value: text },
    });
  const paste = async (text: string) =>
    fireEvent.change(await screen.findByLabelText('AI reply'), { target: { value: text } });
  const addNotes = async () => {
    await openDialog();
    await pick();
    await typeAgenda();
    await paste(REPLY);
    fireEvent.click(await button('Add notes'));
    await screen.findByText('Unchecked draft');
  };

  it('says the transcript leaves the computer, saves the file and copies the message it shows', async () => {
    show();
    const dialog = await openDialog();
    expect(within(dialog).getByText(/leaves this computer when you attach it/)).toBeTruthy();
    expect(within(dialog).getByText(/use Instant level or higher/)).toBeTruthy();
    expect((await button('Save transcript file')).disabled).toBe(true);
    await pick();
    await typeAgenda();
    fireEvent.click(await button('Save transcript file'));
    expect(await screen.findByText('Saved: transcript-for-AI-chat.txt')).toBeTruthy();
    fireEvent.click(await button('Copy message'));
    expect(await screen.findByText('Copied')).toBeTruthy();
    // Copied straight after typing, so it must hold the agenda as typed.
    expect(copied.join()).toContain(AGENDA);
    expect(dialog.querySelector('pre')!.textContent).toBe(copied.join());
  });

  it('takes the agenda and the reply from files, and saves the notes as Word', async () => {
    show();
    await openDialog();
    expect((await button('Choose agenda file')).disabled).toBe(true);
    await pick();
    fireEvent.click(await button('Choose agenda file'));
    expect(await screen.findByText('From Vendor call agenda.docx')).toBeTruthy();
    const agenda = screen.getByRole('textbox', { name: /^Agenda/ }) as HTMLTextAreaElement;
    expect(agenda.value).toContain('1. Sign-up page\n    • Launch');
    fireEvent.click(await button('Choose reply file'));
    expect(await screen.findByText('From meeting-notes.txt')).toBeTruthy();
    fireEvent.click(await button('Add notes'));
    fireEvent.click(await button('Save as Word'));
    expect(await screen.findByText('Saved: meeting-notes.docx')).toBeTruthy();
  });

  it('says why a chosen file was not used, and keeps what was typed', async () => {
    const real = backend.call.bind(backend) as (name: string, request: unknown) => unknown;
    vi.spyOn(backend, 'call').mockImplementation(((name: string, request: unknown) =>
      name === 'pickNotesDocument'
        ? Promise.resolve({ ok: false, fileName: 'scan.pdf', reason: 'empty' })
        : real(name, request)) as never);
    show();
    await openDialog();
    await pick();
    await typeAgenda();
    fireEvent.click(await button('Choose agenda file'));
    expect((await screen.findByRole('alert')).textContent).toContain('scan.pdf has no text');
    expect(screen.getByDisplayValue(/^1\. Launch/)).toBeTruthy();
  });

  it('keeps Add notes greyed until the reply is readable', async () => {
    show();
    await openDialog();
    await pick('By topic');
    await paste('');
    expect((await button('Add notes')).disabled).toBe(true);
    await paste('Sure! Here are the main points.');
    expect((await button('Add notes')).disabled).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain("couldn't find the notes");
    await paste(REPLY);
    expect((await button('Add notes')).disabled).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('refuses a reply made for another format or agenda until it fits again', async () => {
    show();
    await openDialog();
    await pick();
    await typeAgenda();
    await paste(REPLY);
    const add = async () => (await button('Add notes')).disabled;
    expect(await add()).toBe(false);
    await typeAgenda('1. Hiring');
    expect(await add()).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain('no longer fits');
    // The reply is kept, so undoing the change is enough.
    await typeAgenda();
    expect(await add()).toBe(false);
    await pick('By topic');
    expect(await add()).toBe(true);
    await paste(`${REPLY}\n`);
    expect(await add()).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('gives the reason for a greyed control to keyboard users', async () => {
    const tip = () => document.querySelector('[role="tooltip"][data-open="true"]')?.textContent;
    const reach = (name: string) => {
      const control = screen.getByRole('group', { name });
      expect(control.tabIndex).toBe(0);
      fireEvent.keyDown(window, { key: 'Tab' });
      fireEvent.focus(control);
      const text = tip();
      fireEvent.blur(control);
      return text;
    };
    show('meeting-final-pass', true);
    await button('Prepare for AI chat');
    expect(reach('Prepare for AI chat')).toContain('Waiting: the final transcript');
    cleanup();
    show();
    await openDialog();
    await pick('By topic');
    expect(reach('Agenda file and text')).toBe('Unused: only Agenda minutes follow an agenda.');
    expect(reach('Add notes')).toBe('Waiting: add the AI reply first.');
    await pick();
    await paste(REPLY);
    expect(screen.queryByRole('group', { name: 'Add notes' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Agenda file and text' })).toBeNull();
  });

  it('picks nothing the first time, then the last pick, and greys an agenda that is not used', async () => {
    show();
    await openDialog();
    const radios = () => screen.getAllByRole('radio') as HTMLInputElement[];
    expect(radios().map(({ checked }) => checked)).toEqual([false, false, false]);
    await pick('Decisions and actions');
    expect((screen.getByRole('textbox', { name: /^Agenda/ }) as HTMLTextAreaElement).disabled).toBe(
      true,
    );
    fireEvent.click(await button('Copy message'));
    await screen.findByText('Copied');
    cleanup();
    show('meeting-8h');
    await openDialog();
    await waitFor(() =>
      expect(radios().map(({ checked }) => checked)).toEqual([false, false, true]),
    );
  });

  it('shows the notes under the agenda with sources and warnings', async () => {
    show();
    await addNotes();
    const rows = within(screen.getByRole('list', { name: 'Meeting notes' })).getAllByRole(
      'listitem',
    );
    expect(rows.map((row) => row.dataset['level'])).toEqual(['0', '1', '2', '3', '0']);
    expect(rows[0]!.textContent).toBe('1.Launch');
    expect(rows[4]!.textContent).toBe('2.Open Discussion');
    expect(screen.getByText('Check: "98765" is not in those lines')).toBeTruthy();
    expect(screen.getByText(/left out 1 line/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove: Launch' })).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: /^Play from/ })[0]!);
    expect(onPlay).toHaveBeenCalledTimes(1);
  });

  it('saves typed details, keeps them on reload, and copies them as text and as nested lists', async () => {
    const taken: Record<string, string> = {};
    document.execCommand = vi.fn(() => {
      const event = new Event('copy', { bubbles: true, cancelable: true });
      const clipboardData = { setData: (type: string, data: string) => void (taken[type] = data) };
      document.dispatchEvent(Object.assign(event, { clipboardData }));
      return true;
    });
    show();
    await addNotes();
    const type = (name: string, value: string) => {
      const field = screen.getByRole('textbox', { name });
      fireEvent.change(field, { target: { value } });
      fireEvent.blur(field);
    };
    type('Location', 'Room <2>');
    fireEvent.click(await button('Add attendee'));
    type('Name of new attendee', 'Ana Absent');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ana Absent was present' }));
    fireEvent.click(await button('Copy notes'));
    await screen.findByRole('button', { name: 'Copied' });
    expect(taken['text/plain']).toContain('Unchecked draft from an AI chat');
    expect(taken['text/plain']).toContain('Location: Room <2>');
    expect(taken['text/plain']).toContain(
      '      o AB: The invented page ships without the video.\n         - CD: Caps',
    );
    expect(taken['text/html']).toContain('Room &lt;2&gt;');
    cleanup();
    show();
    expect(await screen.findByDisplayValue('Room <2>')).toBeTruthy();
    expect(screen.getByDisplayValue('Ana Absent')).toBeTruthy();
    expect(screen.getByText('Distribution:').parentElement!.textContent).toContain('Ana Absent');
  });

  it('explains a reply that matches nothing, and saves nothing', async () => {
    show();
    await openDialog();
    await pick();
    await paste('1. Launch [A1]\n   • Not from this meeting. [L9999]');
    fireEvent.click(await button('Add notes'));
    expect((await screen.findByRole('alert')).textContent).toContain('Nothing in this reply');
    expect(await backend.call('getChatNotes', { meetingId: 'meeting-imported' })).toBeNull();
  });

  it('asks for a new copy when the transcript changed in between', async () => {
    show();
    await openDialog();
    await pick();
    await paste(REPLY);
    fireEvent.click(await button('Copy message'));
    await screen.findByText('Copied');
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
      expect((screen.getByLabelText('AI reply') as HTMLTextAreaElement).value).toBe(''),
    );
  });

  it('removes one note, and deletes all only after asking', async () => {
    show();
    await addNotes();
    fireEvent.click(await button('Remove: AB: The invented page ships without the video.'));
    await waitFor(() =>
      expect(screen.queryByText('AB: The invented page ships without the video.')).toBeNull(),
    );
    fireEvent.click(await button('Delete notes'));
    const dialog = await screen.findByRole('dialog', { name: 'Delete these notes?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete notes' }));
    expect(await button('Prepare for AI chat')).toBeTruthy();
  });

  it('gives each file its own buttons and reply when a meeting needs two', async () => {
    const real = backend.call.bind(backend) as (name: string, request: unknown) => unknown;
    const prompt = await backend.call('setNotesLayout', {
      meetingId: 'meeting-imported',
      layout: { format: 'topics', agenda: '' },
    });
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
    expect(screen.getByLabelText('AI reply to part 2')).toBeTruthy();
    expect(screen.getAllByText(/use Medium level or higher/)).toHaveLength(2);
  });

  it('is greyed with the reason while the final transcript is not ready', async () => {
    show('meeting-final-pass', true);
    expect((await button('Prepare for AI chat')).disabled).toBe(true);
    expect(screen.getByText("Waiting: the final transcript isn't ready yet.")).toBeTruthy();
  });

  it('words the checks plainly', () => {
    expect(missingText(['20', 'Noor'])).toBe('Check: "20" and "Noor" are not in those lines');
    expect(isReadableReply(`Here: ${REPLY} Done.`)).toBe(true);
    expect(isReadableReply('See [A1] in the agenda and more text')).toBe(false);
  });

  it('nests copied lists by level, and heads topics without numbers', () => {
    const line = (id: string, level: number, text: string) => ({
      id,
      level,
      text,
      kind: 'topic' as const,
      sourceMs: null,
      missing: [],
    });
    const notes: ChatNotes = {
      meetingId: 'one',
      addedAt: '',
      outdated: false,
      skipped: 0,
      format: 'minutes',
      details: { location: '', facilitator: '', noteTaker: '', attendees: [] },
      lines: [line('1', 0, 'A'), line('2', 1, 'B'), line('3', 2, 'C'), line('4', 0, 'D')],
    };
    const bare = (html: string) => html.replace(/ style="[^"]*"/g, '');
    expect(bare(notesAsHtml(HEADING, notes))).toContain(
      '<ol><li>A<ul><li>B<ul><li>C</li></ul></li></ul></li><li>D</li></ol>',
    );
    const topics: ChatNotes = {
      ...notes,
      format: 'topics',
      lines: [line('1', 0, 'Page'), line('2', 1, 'Decision: Ship it.')],
    };
    expect(bare(notesAsHtml(HEADING, topics))).toContain(
      '<p><b>Page</b></p><ul><li><b>Decision:</b> Ship it.</li></ul>',
    );
    expect(notesAsText(HEADING, topics)).toContain('\nPage\n   • Decision: Ship it.');
  });
});
