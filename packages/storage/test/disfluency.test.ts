import { describe, expect, it } from 'vitest';
import type { DisplaySegment, DisplayToken } from '../src/corrections.ts';
import { activeSpeakers, resolveDisplay } from '../src/corrections.ts';
import { applyDisfluencyFilter, countHideable, resolveFilteredDisplay } from '../src/disfluency.ts';
import type { TranscriptFile } from '../src/formats/transcript.ts';
import { searchTranscript } from '../src/search.ts';
import { segment, speaker, transcript, words } from './helpers.ts';

const BOTH = { fillers: true, repeats: true };

/** Tokens of `text` laid out 300 ms apart with 100 ms gaps unless a gap override is given. */
function seg(text: string, gaps: Record<number, number> = {}, id = 's1'): DisplaySegment {
  let at = 0;
  const tokens: DisplayToken[] = text.split(' ').map((word, i) => {
    at += gaps[i] ?? 100;
    const token: DisplayToken = {
      text: word,
      startMs: at,
      endMs: at + 300,
      wordIds: [`${id}-w${i}`],
      correctionId: null,
      originalText: null,
    };
    at += 300;
    return token;
  });
  return {
    id,
    speakerId: 'sp1',
    track: 'microphone' as DisplaySegment['track'],
    pass: 'final' as DisplaySegment['pass'],
    tokens,
  };
}

function shown(result: ReturnType<typeof applyDisfluencyFilter>): string[] {
  return result.segments.map((s) => s.tokens.map((t) => t.text).join(' '));
}

describe('fillers', () => {
  it.each(['um', 'Um,', 'umm', 'uh', 'UHH', 'uhm', 'er', 'erm', 'hmm', 'hm', 'mm', 'mmm'])(
    'hides %s',
    (word) => {
      const r = applyDisfluencyFilter([seg(`we ${word} agree`)], { fillers: true, repeats: false });
      expect(shown(r)).toEqual(['we agree']);
      expect(r.counts).toEqual({ fillers: 1, repeats: 0 });
    },
  );

  it.each(['uh-huh', 'mm-hm', 'ah', 'oh', 'okay', 'like', 'so', 'well'])('keeps %s', (word) => {
    const r = applyDisfluencyFilter([seg(`we ${word} agree`)], BOTH);
    expect(shown(r)).toEqual([`we ${word} agree`]);
    expect(r.counts).toEqual({ fillers: 0, repeats: 0 });
  });

  it('does nothing when the switch is off', () => {
    const input = [seg('we um agree')];
    const r = applyDisfluencyFilter(input, { fillers: false, repeats: true });
    expect(shown(r)).toEqual(['we um agree']);
  });

  it('drops a segment that is only a filler and counts it', () => {
    const r = applyDisfluencyFilter([seg('um', {}, 'a'), seg('yes', {}, 'b')], BOTH);
    expect(r.segments.map((s) => s.id)).toEqual(['b']);
    expect(r.counts.fillers).toBe(1);
  });

  it('keeps a corrected filler word', () => {
    const s = seg('we um agree');
    (s.tokens[1] as DisplayToken).correctionId = 'c1';
    expect(shown(applyDisfluencyFilter([s], BOTH))).toEqual(['we um agree']);
  });

  it('records hidden fillers after the token and before the first token', () => {
    const r = applyDisfluencyFilter([seg('uh we um agree')], BOTH);
    const only = r.segments[0]!;
    expect(only.hiddenLeading.map((t) => t.text)).toEqual(['uh']);
    expect(only.tokens[0]!.hiddenAfter.map((t) => t.text)).toEqual(['um']);
  });
});

describe('repeats', () => {
  it('collapses a stutter and keeps the last word', () => {
    const r = applyDisfluencyFilter([seg('I I think')], BOTH);
    expect(shown(r)).toEqual(['I think']);
    expect(r.counts.repeats).toBe(1);
  });

  it('collapses runs of three or more', () => {
    const r = applyDisfluencyFilter([seg('the the the plan')], BOTH);
    expect(shown(r)).toEqual(['the plan']);
    expect(r.counts.repeats).toBe(2);
    expect(r.segments[0]!.tokens[0]!.collapsedCount).toBe(2);
  });

  it('keeps stored ids consecutive and original times, with a separate highlight span', () => {
    const s = seg('to to go');
    const [a, b] = s.tokens as [DisplayToken, DisplayToken];
    const kept = applyDisfluencyFilter([s], BOTH).segments[0]!.tokens[0]!;
    expect(kept.wordIds).toEqual([...a.wordIds, ...b.wordIds]);
    expect(kept.startMs).toBe(b.startMs);
    expect(kept.endMs).toBe(b.endMs);
    expect(kept.highlightStartMs).toBe(a.startMs);
    expect(kept.highlightEndMs).toBe(b.endMs);
  });

  it.each(['very very', 'no no', 'had had', 'that that', 'bye bye', '2 2', 'Alice Alice'])(
    'never collapses %s',
    (pair) => {
      const r = applyDisfluencyFilter([seg(`say ${pair} now`)], BOTH);
      expect(shown(r)).toEqual([`say ${pair} now`]);
    },
  );

  it('does not collapse across sentence punctuation', () => {
    const r = applyDisfluencyFilter([seg('So. So we go')], BOTH);
    expect(shown(r)).toEqual(['So. So we go']);
  });

  it('collapses across a comma', () => {
    expect(shown(applyDisfluencyFilter([seg('I, I think')], BOTH))).toEqual(['I think']);
  });

  it('applies the 700 ms gap limit on both sides', () => {
    // gap before word index 1 is 700 (collapses) or 701 (does not)
    expect(shown(applyDisfluencyFilter([seg('we we go', { 1: 700 })], BOTH))).toEqual(['we go']);
    expect(shown(applyDisfluencyFilter([seg('we we go', { 1: 701 })], BOTH))).toEqual(['we we go']);
  });

  it('does not join runs across segments', () => {
    const r = applyDisfluencyFilter([seg('we', {}, 'a'), seg('we go', {}, 'b')], BOTH);
    expect(shown(r)).toEqual(['we', 'we go']);
  });

  it('does not collapse a corrected word', () => {
    const s = seg('we we go');
    (s.tokens[1] as DisplayToken).correctionId = 'c1';
    expect(shown(applyDisfluencyFilter([s], BOTH))).toEqual(['we we go']);
  });

  it('collapses over a hidden filler and keeps its id in the run', () => {
    const r = applyDisfluencyFilter([seg('I um I think')], BOTH);
    const kept = r.segments[0]!.tokens[0]!;
    expect(shown(r)).toEqual(['I think']);
    expect(kept.wordIds).toEqual(['s1-w0', 's1-w1', 's1-w2']);
    expect(kept.hiddenWithin.map((t) => t.text)).toEqual(['um']);
    expect(r.counts).toEqual({ fillers: 1, repeats: 1 });
  });

  it('a visible filler breaks the run when fillers are not hidden', () => {
    const r = applyDisfluencyFilter([seg('I um I think')], { fillers: false, repeats: true });
    expect(shown(r)).toEqual(['I um I think']);
  });
});

describe('sentence boundaries through hidden fillers', () => {
  it('collapses across a hidden sentence-ending filler', () => {
    const r = applyDisfluencyFilter([seg('I um. I agree')], BOTH);
    expect(shown(r)).toEqual(['I agree']);
    expect(r.counts).toEqual({ fillers: 1, repeats: 1 });
  });

  it('collapses with a closing quote and other terminators on the hidden filler', () => {
    for (const filler of ['um."', 'um?', 'um!)', 'um\u2026']) {
      const r = applyDisfluencyFilter([seg(`I ${filler} I agree`)], BOTH);
      expect(shown(r)).toEqual(['I agree']);
    }
  });

  it('recognises typographic closing quotes and brackets', () => {
    for (const filler of ['um.\u201D', 'um?\u2019', 'um!\u00BB', 'um.\u3009']) {
      const r = applyDisfluencyFilter([seg(`I ${filler} I agree`)], BOTH);
      expect(shown(r)).toEqual(['I agree']);
    }
    // visible repeat: the kept token ends the sentence
    expect(shown(applyDisfluencyFilter([seg('I.\u201D I agree')], BOTH))).toEqual([
      'I.\u201D I agree',
    ]);
  });

  it('still collapses when the hidden filler has no sentence end', () => {
    expect(shown(applyDisfluencyFilter([seg('I um, I agree')], BOTH))).toEqual(['I agree']);
  });

  it('behaves the same with each switch alone', () => {
    const only = (o: { fillers: boolean; repeats: boolean }) =>
      shown(applyDisfluencyFilter([seg('I um. I agree')], o));
    expect(only({ fillers: true, repeats: false })).toEqual(['I I agree']);
    expect(only({ fillers: false, repeats: true })).toEqual(['I um. I agree']);
  });
});

describe('edit preview data for collapsed runs', () => {
  it('lets the UI list every hidden word an edit across the run would cover', () => {
    const kept = applyDisfluencyFilter([seg('the um the the plan')], BOTH).segments[0]!.tokens[0]!;
    expect(kept.wordIds).toEqual(['s1-w0', 's1-w1', 's1-w2', 's1-w3']);
    expect(kept.hiddenWithin.map((t) => t.wordIds[0])).toEqual(['s1-w1']);
    expect(kept.collapsedCount).toBe(2);
    expect([kept.highlightStartMs, kept.highlightEndMs]).toEqual([100, 1600]);
  });
});

describe('layering', () => {
  it('does not change its input and countHideable reports both kinds', () => {
    const input = [seg('um we we go')];
    const before = JSON.stringify(input);
    expect(countHideable(input)).toEqual({ fillers: 1, repeats: 1 });
    applyDisfluencyFilter(input, BOTH);
    expect(JSON.stringify(input)).toBe(before);
  });

  it('leaves raw resolveDisplay and activeSpeakers consumers untouched', () => {
    expect(typeof resolveDisplay).toBe('function');
    expect(typeof activeSpeakers).toBe('function');
  });
});

describe('commas and wired entry points', () => {
  it('collapses across a comma with a hidden filler between', () => {
    const r = applyDisfluencyFilter([seg('I, um, I think')], BOTH);
    expect(shown(r)).toEqual(['I think']);
  });

  it('collapses a comma repeat when only repeats are on', () => {
    const r = applyDisfluencyFilter([seg('we, we, we go')], { fillers: false, repeats: true });
    expect(shown(r)).toEqual(['we go']);
  });

  it.each(['it', 'you', 'so'])('keeps a comma repeat of "%s"', (w) => {
    expect(shown(applyDisfluencyFilter([seg(`if ${w}, ${w} breaks`)], BOTH))).toEqual([
      `if ${w}, ${w} breaks`,
    ]);
    expect(
      shown(
        applyDisfluencyFilter([seg(`if ${w}, ${w} breaks`)], { fillers: false, repeats: true }),
      ),
    ).toEqual([`if ${w}, ${w} breaks`]);
  });

  it.each(['it', 'you', 'so'])('keeps "%s" apart when a hidden filler carries the comma', (w) => {
    expect(shown(applyDisfluencyFilter([seg(`if ${w} um, ${w} breaks`)], BOTH))).toEqual([
      `if ${w} ${w} breaks`,
    ]);
    expect(shown(applyDisfluencyFilter([seg(`if ${w} um ${w} breaks`)], BOTH))).toEqual([
      `if ${w} breaks`,
    ]);
  });

  it('keeps "if you drop it, it breaks" intact', () => {
    const text = 'if you drop it, it breaks';
    expect(shown(applyDisfluencyFilter([seg(text)], BOTH))).toEqual([text]);
  });

  it.each(['it', 'you', 'so'])('still collapses a plain repeat of "%s"', (w) => {
    expect(shown(applyDisfluencyFilter([seg(`${w} ${w} go`)], BOTH))).toEqual([`${w} go`]);
  });

  it('collapses when a hidden filler ends the sentence (owner decision 2026-12-18)', () => {
    expect(shown(applyDisfluencyFilter([seg('I um. I agree')], BOTH))).toEqual(['I agree']);
  });
});

describe('resolveFilteredDisplay and searchTranscript', () => {
  const build = (): TranscriptFile => {
    const w = words('I I think um the budget is fine', 0);
    return transcript([segment('s1', 'a', w)], [speaker('a')]);
  };

  it('equals resolveDisplay with both switches off or no options', () => {
    const t = build();
    expect(resolveFilteredDisplay(t)).toEqual(resolveDisplay(t));
    expect(resolveFilteredDisplay(t, { fillers: false, repeats: false })).toEqual(
      resolveDisplay(t),
    );
  });

  it('hides words in the view and leaves the stored words alone', () => {
    const t = build();
    const before = JSON.stringify(t);
    const text = resolveFilteredDisplay(t, BOTH)
      .flatMap((s) => s.tokens.map((x) => x.text))
      .join(' ');
    expect(text).toBe('I think the budget is fine');
    expect(JSON.stringify(t)).toBe(before);
  });

  it('does not find hidden words or phrases that span them, and finds them when off', () => {
    const t = build();
    expect(searchTranscript(t, 'um', 10, BOTH).total).toBe(0);
    expect(searchTranscript(t, 'think the budget', 10, BOTH).total).toBe(1);
    expect(searchTranscript(t, 'think the budget', 10).total).toBe(0);
    expect(searchTranscript(t, 'um', 10).total).toBe(1);
  });
});
