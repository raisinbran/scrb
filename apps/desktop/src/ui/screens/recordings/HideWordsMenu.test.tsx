import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HideWordsMenu } from './HideWordsMenu.tsx';

const hideable = { fillers: 38, repeats: 12 };

describe('HideWordsMenu', () => {
  afterEach(cleanup);

  it('shows how many words can be hidden while both switches are off', () => {
    render(
      <HideWordsMenu
        hide={{ fillers: false, repeats: false }}
        hidden={{ fillers: 0, repeats: 0 }}
        hideable={hideable}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId('hide-words-count').textContent).toBe('50');
  });

  it('shows the hidden count when a switch is on and flips one switch at a time', () => {
    const onChange = vi.fn();
    render(
      <HideWordsMenu
        hide={{ fillers: true, repeats: false }}
        hidden={{ fillers: 38, repeats: 0 }}
        hideable={hideable}
        onChange={onChange}
      />,
    );
    expect(screen.getByTestId('hide-words-count').textContent).toBe('38');
    fireEvent.click(screen.getByRole('button', { name: 'Hide words' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Hide repeated words \(12\)/ }));
    expect(onChange).toHaveBeenCalledWith({ fillers: true, repeats: true });
  });

  it('shows no badge when nothing can be hidden', () => {
    render(
      <HideWordsMenu
        hide={{ fillers: false, repeats: false }}
        hidden={undefined}
        hideable={undefined}
        onChange={vi.fn()}
      />,
    );
    expect(screen.queryByTestId('hide-words-count')).toBeNull();
  });
});
