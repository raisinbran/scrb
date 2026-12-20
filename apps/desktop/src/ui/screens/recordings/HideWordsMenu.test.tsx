import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HideWordsMenu } from './HideWordsMenu.tsx';

const hideable = { fillers: 38, repeats: 12 };

describe('HideWordsMenu', () => {
  afterEach(cleanup);

  it('shows two separate buttons with their own can-hide counts while both are off', () => {
    render(
      <HideWordsMenu
        hide={{ fillers: false, repeats: false }}
        hidden={{ fillers: 0, repeats: 0 }}
        hideable={hideable}
        onChange={vi.fn()}
      />,
    );
    const buttons = screen.getAllByRole('button');
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Hide filler words',
      'Hide repeated words',
    ]);
    expect(screen.getAllByTestId('hide-words-count').map((n) => n.textContent)).toEqual([
      '38',
      '12',
    ]);
  });

  it('shows hidden counts for buttons that are on and flips one switch at a time', () => {
    const onChange = vi.fn();
    render(
      <HideWordsMenu
        hide={{ fillers: true, repeats: false }}
        hidden={{ fillers: 30, repeats: 0 }}
        hideable={hideable}
        onChange={onChange}
      />,
    );
    expect(screen.getAllByTestId('hide-words-count').map((n) => n.textContent)).toEqual([
      '30',
      '12',
    ]);
    expect(
      screen.getByRole('button', { name: 'Hide filler words' }).getAttribute('aria-pressed'),
    ).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Hide repeated words' }));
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

  it('folds into one menu button when compact, with the combined count', () => {
    const onChange = vi.fn();
    render(
      <HideWordsMenu
        hide={{ fillers: false, repeats: false }}
        hidden={undefined}
        hideable={hideable}
        onChange={onChange}
        compact
      />,
    );
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByTestId('hide-words-count').textContent).toBe('50');
    fireEvent.click(screen.getByRole('button', { name: 'Hide words' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Hide repeated words \(12\)/ }));
    expect(onChange).toHaveBeenCalledWith({ fillers: false, repeats: true });
  });
});
