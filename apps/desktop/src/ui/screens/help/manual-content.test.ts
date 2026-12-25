import { describe, expect, it } from 'vitest';
import { manualSections } from './manual-content.ts';

describe('manualSections', () => {
  it('reads a Windows checkout the same as any other', () => {
    const manual =
      '# Manual\n\nHello.\n\n## 1. Start\n\nFirst.\n\n- One\n- Two\n\n## Extra\n\nLast.\n';
    const issues = '# Known issues\n\nNone.\n';
    const windows = (text: string) => text.replaceAll('\n', '\r\n');
    const sections = manualSections(windows(manual), windows(issues));
    expect(sections).toEqual(manualSections(manual, issues));
    expect(sections.map(({ title }) => title)).toEqual([
      'Overview',
      '1. Start',
      'Extra',
      'Known issues',
    ]);
  });
});
