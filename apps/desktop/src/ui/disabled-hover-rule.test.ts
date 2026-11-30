import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function styles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'mocks' ? [] : styles(path);
    return name.endsWith('.css') ? [path] : [];
  });
}

// A disabled button must not light up, animate or change tone on hover: Show in transcript
// (aria-disabled) once did, because its hover rule only checked :enabled. Hover rules on
// buttons that can be disabled must exclude both forms. Rules for controls that are never
// disabled (rows, menu items, links, tabs) are listed here on purpose.
const NEVER_DISABLED = [
  'speaker-label',
  'option',
  'item',
  'dismiss',
  'link',
  'snippet',
  'tab',
  'meetingTitle',
  'dateButton',
  'importButton',
  'chipRemove',
  'filterButton',
  'row',
  'segment',
  'segmentActive',
  'trash',
  'info',
  'navItem',
  'trigger',
  'label',
];

describe('hover on disabled buttons', () => {
  it('every button hover rule excludes disabled and aria-disabled', () => {
    const offenders: string[] = [];
    for (const file of styles(join(__dirname))) {
      const css = readFileSync(file, 'utf8');
      for (const match of css.matchAll(/([^{}]*:hover[^{}]*)\{/g)) {
        for (const selector of (match[1] as string).split(',')) {
          if (!selector.includes(':hover')) continue;
          const guarded = /:not\(:disabled\)|:enabled|:where\(:not\(:disabled\)\)/.test(selector);
          const guardsAria = /\[aria-disabled/.test(selector);
          const classes = [...selector.matchAll(/\.([\w-]+)/g)].map((c) => c[1] as string);
          const exempt = classes.some((c) => NEVER_DISABLED.includes(c));
          if (exempt || selector.includes('data-tip')) continue;
          // aria-disabled buttons live in the Recordings screen (Show in transcript) and the
          // shared Button; their hover rules must exclude it too.
          const usesAria =
            /recordings\.module|components\/Button\.module/.test(file) &&
            classes.some((c) => ['button', 'dangerQuiet', 'showButton'].includes(c));
          if (!guarded || (usesAria && !guardsAria)) offenders.push(`${file}: ${selector.trim()}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
