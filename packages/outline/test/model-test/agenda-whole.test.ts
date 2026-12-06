import { existsSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  parseWhole,
  promptWhole,
  runWhole,
  writeWholeResult,
} from '../../eval/model-test/agenda-whole.js';
import type { Backend } from '../../eval/model-test/backend.js';

const good = {
  kind: 'decision',
  lines: 'L3-L5',
  claim: 'The team chose a simple battery for the remote.',
};

describe('parseWhole', () => {
  it('keeps valid claims and drops bad kinds, ranges and duplicates', () => {
    const r = parseWhole(
      {
        claims: [
          good,
          { ...good },
          { ...good, kind: 'info', claim: 'The team chose a different battery for it.' },
          { ...good, lines: 'L9-L99', claim: 'The team chose rubber for the buttons here.' },
          { ...good, lines: 'nonsense', claim: 'The team chose wood for the case material.' },
          {
            ...good,
            lines: 'L7',
            kind: 'Action',
            claim: 'Sam will send the minutes to everyone today.',
          },
        ],
      },
      20,
    );
    expect(r.claims.map((c) => c.lines)).toEqual(['L3-L5', 'L7']);
    expect(r.dropped).toBe(4);
    expect(r.error).toBeUndefined();
  });

  it('keeps valid rows when other rows are null, wrong-typed or not objects', () => {
    const r = parseWhole(
      {
        claims: [
          null,
          7,
          'x',
          { kind: 3, lines: 'L1', claim: 'A claim with enough words in it.' },
          good,
        ],
      },
      20,
    );
    expect(r.claims.length).toBe(1);
    expect(r.dropped).toBe(4);
    expect(r.error).toBeUndefined();
  });

  it('separates a wrong-shape reply from a genuinely empty list', () => {
    expect(parseWhole({ claims: 'x' }, 5)).toMatchObject({ claims: [], error: 'E_SHAPE' });
    expect(parseWhole({}, 5)).toMatchObject({ error: 'E_SHAPE' });
    expect(parseWhole(null, 5)).toMatchObject({ error: 'E_SHAPE' });
    expect(parseWhole([], 5)).toMatchObject({ error: 'E_SHAPE' });
    expect(parseWhole({ claims: [] }, 5)).toEqual({ claims: [], dropped: 0 });
  });

  it('has a second prompt variant that asks for outcomes and whole-discussion ranges', () => {
    expect(promptWhole('L1 A: hi', 'v2')).toContain('L1 A: hi');
    expect(promptWhole('L1 A: hi', 'v2')).toContain('OUTCOME');
    expect(promptWhole('L1 A: hi')).not.toContain('OUTCOME');
  });

  it('puts the transcript in the prompt', () => {
    expect(promptWhole('L1 A: hi')).toContain('L1 A: hi');
  });
});

describe('runWhole', () => {
  const lines = Array.from({ length: 10 }, (_, i) => ({ speaker: 'A', text: `line ${i}` }));
  const backend = (reply: string | Error): Backend => ({
    id: 't',
    complete: async () => {
      if (reply instanceof Error) throw reply;
      return reply;
    },
  });
  it('returns fixed error codes, never the exception message', async () => {
    expect(await runWhole(backend(new Error('secret path /x')), lines)).toMatchObject({
      error: 'E_BACKEND',
    });
    expect(await runWhole(backend('not json at all'), lines)).toMatchObject({ error: 'E_PARSE' });
    expect(await runWhole(backend('{"claims":5}'), lines)).toMatchObject({ error: 'E_SHAPE' });
    const ok = await runWhole(backend(JSON.stringify({ claims: [good] })), lines);
    expect(ok.claims.length).toBe(1);
    expect(ok.error).toBeUndefined();
  });
});

describe('writeWholeResult', () => {
  it('writes a plain file, and refuses a live or dangling output link without following it', () => {
    const d = mkdtempSync(join(tmpdir(), 'whole-out-'));
    const plain = join(d, 'out.json');
    writeWholeResult(plain, [{ meeting: 'm' }]);
    expect(JSON.parse(readFileSync(plain, 'utf8'))).toEqual([{ meeting: 'm' }]);
    const target = join(d, 'target.json');
    writeFileSync(target, 'keep');
    const live = join(d, 'live.json');
    symlinkSync(target, live);
    expect(() => writeWholeResult(live, [])).toThrow('E_OUT_NOT_PLAIN_FILE');
    expect(readFileSync(target, 'utf8')).toBe('keep');
    const dangling = join(d, 'dangling.json');
    symlinkSync(join(d, 'missing.json'), dangling);
    expect(() => writeWholeResult(dangling, [])).toThrow('E_OUT_NOT_PLAIN_FILE');
    expect(existsSync(join(d, 'missing.json'))).toBe(false);
  });
});
