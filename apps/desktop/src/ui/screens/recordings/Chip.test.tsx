import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { STATUS_LABELS, SUMMARY_STATE_LABELS } from './labels.ts';
import { CHIP_TIPS, Chip } from './Chip.tsx';

afterEach(cleanup);

describe('Chip tooltips', () => {
  it('explains Imported on hover', () => {
    render(<Chip text="Imported" className={undefined} />);
    fireEvent.pointerEnter(screen.getByText('Imported').parentElement as HTMLElement);
    const tip = document.querySelector('[role="tooltip"]') as HTMLElement;
    expect(tip.dataset.open).toBe('true');
    expect(tip.textContent).toBe('User imported this recording.');
  });

  it('explains a shortened tag with its full meaning, not a title attribute', () => {
    const { container } = render(<Chip text="Processing final transcript" className={undefined} />);
    expect(container.querySelector('[title]')).toBeNull();
    fireEvent.pointerEnter(container.firstElementChild as HTMLElement);
    expect(document.querySelector('[role="tooltip"]')?.textContent).toMatch(/improving/);
  });

  it('has a tip of 12 words or fewer for every tag the app can show', () => {
    const tags = [
      'Imported',
      'Recorded',
      ...Object.values(STATUS_LABELS),
      ...Object.values(SUMMARY_STATE_LABELS),
    ] as string[];
    for (const tag of tags) {
      const tip = CHIP_TIPS[tag];
      expect(tip, `${tag} has a tooltip`).toBeTruthy();
      expect((tip as string).split(/\s+/).length, `${tag} tip length`).toBeLessThanOrEqual(12);
    }
  });
});
