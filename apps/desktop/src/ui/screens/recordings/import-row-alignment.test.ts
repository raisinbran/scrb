import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(join(__dirname, path), 'utf8');
const padding = (css: string, selector: string) => {
  const rule = new RegExp(`(?:^|\\n)${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`).exec(css);
  return /padding:\s*([^;]+);/.exec(rule?.[1] ?? '')?.[1];
};

// The import progress row and the "Imported" row once sat in the header with their own border
// and a second inset, so they did not line up with the meeting rows. They now live in the list
// column and use the meeting rows' padding.
describe('import rows line up with meeting rows', () => {
  it('uses the shared list item padding', () => {
    const rows = read('recordings.module.css');
    expect(padding(rows, '.importRow')).toBe(
      padding(read('../../components/ListItem.module.css'), '.item'),
    );
    expect(rows).not.toMatch(/\.importRow\s*\{[^}]*border(?:-top|-bottom)?:/);
    expect(rows).not.toMatch(/data-design='tonal'\]\) \.importRow/);
  });

  it('is rendered in the list slot, not the pinned header', () => {
    const view = read('LibraryView.tsx');
    expect(view.indexOf('<ImportPanel')).toBeGreaterThan(view.indexOf('list={'));
  });
});
