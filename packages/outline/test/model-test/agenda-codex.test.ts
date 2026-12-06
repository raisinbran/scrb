import { describe, expect, it } from 'vitest';
import { codexArgs, parseUsage } from '../../eval/model-test/agenda-codex.js';

describe('agenda-codex adapter', () => {
  it('builds a sandboxed, ephemeral, stdin-prompt command in a given directory', () => {
    const a = codexArgs('gpt-x', 'low', '/tmp/empty', '/tmp/last');
    expect(a).toContain('--ephemeral');
    expect(a.join(' ')).toContain('-s read-only');
    expect(a.join(' ')).toContain('-C /tmp/empty');
    expect(a).toContain('web_search="disabled"');
    expect(a.at(-1)).toBe('-');
    expect(a).not.toContain('--dangerously-bypass-approvals-and-sandbox');
  });

  it('refuses efforts above medium and odd model names', () => {
    expect(() => codexArgs('gpt-x', 'high' as never, '/t', '/l')).toThrow('E_EFFORT_CAPPED');
    expect(() => codexArgs('x; rm', 'low', '/t', '/l')).toThrow('E_MODEL_NAME');
  });

  it('sums usage over turn.completed events and ignores other lines', () => {
    const jsonl = [
      '{"type":"thread.started"}',
      'not json',
      '{"type":"turn.completed","usage":{"input_tokens":100,"cached_input_tokens":40,"output_tokens":7}}',
      '{"type":"turn.completed","usage":{"input_tokens":5,"output_tokens":1}}',
    ].join('\n');
    expect(parseUsage(jsonl)).toEqual({ input: 105, cached: 40, output: 8 });
  });
});
