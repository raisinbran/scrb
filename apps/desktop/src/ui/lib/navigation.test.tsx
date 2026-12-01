import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GoToProvider, ScreenLink } from './navigation.tsx';

describe('ScreenLink', () => {
  afterEach(cleanup);

  it('switches to the screen when clicked', () => {
    const goTo = vi.fn();
    render(
      <GoToProvider value={goTo}>
        <ScreenLink to="live">Live</ScreenLink>
      </GoToProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Live' }));
    expect(goTo).toHaveBeenCalledWith('live');
  });

  it('is plain text without a shell', () => {
    render(<ScreenLink to="live">Live</ScreenLink>);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('Live')).toBeTruthy();
  });
});
