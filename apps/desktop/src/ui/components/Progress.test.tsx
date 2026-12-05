import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Progress } from './Progress.tsx';

describe('Progress', () => {
  afterEach(cleanup);

  it('fills to the reported fraction', () => {
    render(<Progress label="Importing" fraction={0.4} />);
    const bar = screen.getByRole('progressbar', { name: 'Importing' });
    expect(bar.getAttribute('aria-valuenow')).toBe('40');
    expect((bar.firstElementChild as HTMLElement).style.width).toBe('40%');
  });

  it('keeps out-of-range values inside the track', () => {
    render(<Progress label="Over" fraction={3} />);
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('100');
  });

  it('claims no position when none is reported', () => {
    render(<Progress label="Working" />);
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBeNull();
  });

  it('draws its text on the empty and the filled part, hidden from assistive tech', () => {
    render(<Progress label="Working" fraction={0.25} text="Transcribing..." />);
    const bar = screen.getByRole('progressbar');
    expect(bar.getAttribute('aria-valuetext')).toBe('Transcribing... 25%');
    const copies = screen.getAllByText('Transcribing...');
    expect(copies).toHaveLength(2);
    expect(copies.every((c) => c.getAttribute('aria-hidden') === 'true')).toBe(true);
    expect((copies[1] as HTMLElement).style.clipPath).toBe('inset(0 75% 0 0)');
  });

  it('speaks a percent label once, and lets a symbol be replaced by words', () => {
    const { rerender } = render(<Progress label="Row" fraction={0.4} text="40.0%" />);
    expect(screen.getByRole('progressbar').getAttribute('aria-valuetext')).toBe('40.0%');
    rerender(<Progress label="Row" fraction={0} text="—" spokenText="Waiting to start" />);
    expect(screen.getByRole('progressbar').getAttribute('aria-valuetext')).toBe('Waiting to start');
  });

  it('draws one copy of its text when no position is known', () => {
    render(<Progress label="Working" text="Waiting" />);
    expect(screen.getAllByText('Waiting')).toHaveLength(1);
  });

  it('never reads full before it is', () => {
    render(<Progress label="Almost" fraction={0.996} />);
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('99');
  });

  it('keeps the moving sheen on filled bars, with a reduced-motion opt-out', () => {
    const css = readFileSync(join(__dirname, 'Progress.module.css'), 'utf8');
    expect(css).toMatch(/\.fill::after\s*\{[^}]*animation:\s*sheen/);
    expect(css).toMatch(/prefers-reduced-motion[\s\S]*\.fill::after\s*\{\s*display:\s*none/);
  });
});
