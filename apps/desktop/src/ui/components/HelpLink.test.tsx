import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GoToProvider, takeHelpChapter } from '../lib/navigation.tsx';
import { HelpLink } from './HelpLink.tsx';

describe('HelpLink', () => {
  afterEach(cleanup);

  it('goes to Help and leaves the chapter for it once', () => {
    const goTo = vi.fn();
    render(
      <GoToProvider value={goTo}>
        <HelpLink screen="Settings" chapter={12} />
      </GoToProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Help with Settings' }));
    expect(goTo).toHaveBeenCalledWith('help');
    expect(takeHelpChapter()).toBe(12);
    expect(takeHelpChapter()).toBeNull();
  });

  it('shows nothing where there is no shell to open Help in', () => {
    render(<HelpLink screen="Settings" chapter={12} />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
