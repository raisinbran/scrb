import { describe, expect, it } from 'vitest';
import { parseTranscript } from '../eval/fixture.js';

const lf = '[00:00] A: Welcome everyone.\n[00:10] B: I will send the estimate.\n';

describe('transcript fixture parser', () => {
  it('reads LF and CRLF fixtures the same way', () => {
    const fromLf = parseTranscript(lf);
    expect(fromLf.lines).toHaveLength(2);
    expect(fromLf.lines[1]).toEqual({
      startSec: 10,
      speaker: 'B',
      text: 'I will send the estimate.',
    });
    expect(parseTranscript(lf.replace(/\n/g, '\r\n'))).toEqual(fromLf);
  });

  it('ignores a leading byte-order mark', () => {
    expect(parseTranscript(`\uFEFF${lf}`).lines[0]?.speaker).toBe('A');
  });

  it('fails when nothing parses instead of returning an empty transcript', () => {
    expect(() => parseTranscript('')).toThrow(/no '\[mm:ss\] Speaker: text' lines \(0 non-blank/);
    expect(() => parseTranscript('not a transcript\nstill not\n')).toThrow(/2 non-blank/);
  });
});
