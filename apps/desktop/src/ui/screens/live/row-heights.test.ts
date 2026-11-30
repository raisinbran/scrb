import { describe, expect, it } from 'vitest';
import { RowHeights } from './row-heights.ts';

const rows = () => new RowHeights(() => ({ id: 'a', wordCount: 8 }));

describe('row height estimates', () => {
  it('scale with the text size, speaker line included', () => {
    const small = rows();
    small.setLayout({ widthPx: 700, fontPx: 12 });
    const large = rows();
    large.setLayout({ widthPx: 700, fontPx: 24 });
    expect(large.totalHeight(1)).toBeGreaterThan(small.totalHeight(1) * 1.5);
  });

  it('are shorter in compact density, where the speaker line is gone', () => {
    const normal = rows();
    normal.setLayout({ widthPx: 700, fontPx: 15 });
    const compact = rows();
    compact.setLayout({ widthPx: 700, fontPx: 15, compact: true });
    expect(compact.totalHeight(1)).toBeLessThan(normal.totalHeight(1));
  });

  it('are re-estimated when density changes', () => {
    const heights = rows();
    heights.setLayout({ widthPx: 700, fontPx: 15 });
    const before = heights.totalHeight(1);
    heights.setLayout({ widthPx: 700, fontPx: 15, compact: true });
    expect(heights.totalHeight(1)).not.toBe(before);
  });

  it('use a tighter line height in compact density', () => {
    const longRow = () => new RowHeights(() => ({ id: 'a', wordCount: 400 }));
    const normal = longRow();
    normal.setLayout({ widthPx: 700, fontPx: 15 });
    const compact = longRow();
    compact.setLayout({ widthPx: 700, fontPx: 15, compact: true });
    // Many lines, so the line height dominates over the speaker line and padding.
    expect(compact.totalHeight(1) / normal.totalHeight(1)).toBeLessThan(1.2);
  });
});
