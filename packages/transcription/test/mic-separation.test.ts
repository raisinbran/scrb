import { describe, expect, it } from 'vitest';
import {
  assemble,
  decideMicSpeakers,
  isMicVoiceId,
  MIC_SEPARATION,
  MIC_UNSURE_ID,
  micShortTurns,
} from '../src/index.js';
import type { RawSegment } from '../src/sherpa.js';

/** Words every 500 ms with 400 ms duration over [from, to). */
function words(from: number, to: number) {
  const out: { text: string; startMs: number; endMs: number; confidence: number }[] = [];
  for (let t = from; t < to; t += 500)
    out.push({ text: `w${t}`, startMs: t, endMs: t + 400, confidence: 1 });
  return out;
}
const seg = (start: number, end: number, speaker: number): RawSegment => ({ start, end, speaker });
const emb = (segment: RawSegment, vector: number[]) => ({ segment, vector });

/** Owner 0-60 s on voice A; a guest 60-100 s on voice B (invented orthogonal embeddings). */
function twoVoices(guestSeconds: number, guestStretches = 2) {
  const a = seg(0, 60, 0);
  const guest: RawSegment[] = [];
  const each = guestSeconds / guestStretches;
  for (let i = 0; i < guestStretches; i++)
    guest.push(seg(60 + i * (each + 1), 60 + i * (each + 1) + each, 1));
  const end = guest.at(-1)!.end;
  return {
    raw: [a, ...guest],
    embedded: [emb(a, [1, 0]), ...guest.map((g) => emb(g, [0, 1]))],
    words: words(0, end * 1000),
  };
}

describe('mic separation (pure)', () => {
  it('is disabled by default', () => expect(MIC_SEPARATION).toBe(false));

  it('splits an established 35 s second voice and names it after the meeting speakers', () => {
    const f = twoVoices(35);
    const d = decideMicSpeakers({ ...f, meetingSpeakerCount: 0 })!;
    expect(d.speakers.map((s) => [s.id, s.label])).toEqual([['mic-1', 'Speaker 2']]);
    expect(d.ids[0]).toBe('you');
    expect(d.ids.at(-1)).toBe('mic-1');
    expect(d.speakers[0]!.embedding).toBeUndefined();
    const withMeeting = decideMicSpeakers({ ...f, meetingSpeakerCount: 2 })!;
    expect(withMeeting.speakers[0]!.label).toBe('Speaker 3');
  });

  it('keeps a 14 s voice with two long stretches, merges one with a single stretch', () => {
    expect(decideMicSpeakers({ ...twoVoices(14, 2), meetingSpeakerCount: 0 })).not.toBeNull();
    expect(decideMicSpeakers({ ...twoVoices(14, 1), meetingSpeakerCount: 0 })).toBeNull();
  });

  it("returns null (today's output) for a 9 s guest, a similar voice and a single cluster", () => {
    expect(decideMicSpeakers({ ...twoVoices(9, 2), meetingSpeakerCount: 0 })).toBeNull();
    const f = twoVoices(35);
    const close = f.embedded.map((e, i) => (i === 0 ? e : { ...e, vector: [0.95, 0.31] }));
    expect(decideMicSpeakers({ ...f, embedded: close, meetingSpeakerCount: 0 })).toBeNull();
    const one = seg(0, 60, 0);
    expect(
      decideMicSpeakers({
        raw: [one],
        embedded: [emb(one, [1, 0])],
        words: words(0, 60_000),
        meetingSpeakerCount: 0,
      }),
    ).toBeNull();
  });

  it('chooses You as the voice with the most kept speech', () => {
    const a = seg(0, 40, 0);
    const b = seg(40, 100, 1);
    const d = decideMicSpeakers({
      raw: [a, b],
      embedded: [emb(a, [1, 0]), emb(b, [0, 1])],
      words: words(0, 100_000),
      meetingSpeakerCount: 0,
    })!;
    expect(d.ids[0]).toBe('mic-1');
    expect(d.ids.at(-1)).toBe('you');
  });

  it('ignores a cluster mostly outside kept words (bleed)', () => {
    const f = twoVoices(35);
    // Guest region has words only for 10% of its time.
    const kept = f.words.filter((w) => w.startMs < 60_000 || w.startMs % 5000 === 0);
    expect(decideMicSpeakers({ ...f, words: kept, meetingSpeakerCount: 0 })).toBeNull();
  });

  it('treats a voice matching a time-overlapping meeting speaker as echo, words kept', () => {
    const f = twoVoices(35);
    const meeting = {
      speakers: [
        {
          id: 'speaker-1',
          label: 'Speaker 1',
          speechMs: 40_000,
          embedding: [0, 1],
          embeddingSegments: 3,
        },
      ],
      spans: [{ startMs: 60_000, endMs: 100_000, speakerId: 'speaker-1' }],
    };
    expect(decideMicSpeakers({ ...f, meeting, meetingSpeakerCount: 1 })).toBeNull();
  });

  it('keeps a same-sounding voice that never overlaps the meeting speaker', () => {
    const f = twoVoices(35);
    const meeting = {
      speakers: [
        {
          id: 'speaker-1',
          label: 'Speaker 1',
          speechMs: 40_000,
          embedding: [0, 1],
          embeddingSegments: 3,
        },
      ],
      spans: [{ startMs: 0, endMs: 30_000, speakerId: 'speaker-1' }],
    };
    expect(decideMicSpeakers({ ...f, meeting, meetingSpeakerCount: 1 })).not.toBeNull();
  });

  it('marks partially overlapping (ambiguous) voice uncertain, only with a second voice', () => {
    const a = seg(0, 60, 0);
    const b = seg(60, 100, 1);
    const c = seg(100, 140, 2);
    const meeting = {
      speakers: [
        {
          id: 'speaker-1',
          label: 'Speaker 1',
          speechMs: 1,
          embedding: [0, 0, 1],
          embeddingSegments: 1,
        },
      ],
      spans: [{ startMs: 100_000, endMs: 115_000, speakerId: 'speaker-1' }],
    };
    const d = decideMicSpeakers({
      raw: [a, b, c],
      embedded: [emb(a, [1, 0, 0]), emb(b, [0, 1, 0]), emb(c, [0, 0, 1])],
      words: words(0, 140_000),
      meeting,
      meetingSpeakerCount: 1,
    })!;
    expect(d.ids.at(-1)).toBe(MIC_UNSURE_ID);
    expect(d.speakers.map((s) => s.label)).toContain('Speaker ?');
  });
});

describe('rule 1b short interjections', () => {
  it('finds 0.4 to 1.5 s turns', () => {
    const w = [
      ...words(0, 1000).slice(0, 2), // 0-900 ms turn
      { text: 'x', startMs: 10_000, endMs: 10_100, confidence: 1 }, // 100 ms: too short
      { text: 'y', startMs: 20_000, endMs: 20_800, confidence: 1 },
    ];
    const t = micShortTurns(w);
    expect(t).toHaveLength(2);
    expect(t.every((x) => x.end - x.start >= 1)).toBe(true);
  });

  function withShort(vector: number[] | null, extra?: number[]) {
    const f = twoVoices(35);
    const w = [...f.words, { text: 'yes', startMs: 200_000, endMs: 200_600, confidence: 1 }];
    const turns = micShortTurns(w);
    const vectors = turns.map((t) => (t.first === w.length - 1 ? vector : (extra ?? [1, 0])));
    return decideMicSpeakers({
      ...f,
      words: w,
      shortTurnVectors: vectors,
      meetingSpeakerCount: 0,
    })!;
  }

  it('gives a clear match to the guest', () =>
    expect(withShort([0.05, 1]).ids.at(-1)).toBe('mic-1'));
  it('gives a clear match to You', () => expect(withShort([1, 0.05]).ids.at(-1)).toBe('you'));
  it('is uncertain when the margin is thin or there is no vector', () => {
    expect(withShort([0.7, 0.7]).ids.at(-1)).toBe(MIC_UNSURE_ID);
    expect(withShort(null).ids.at(-1)).toBe('you');
  });
  it('never labels short turns uncertain when no second voice exists', () => {
    const one = seg(0, 60, 0);
    const w = [...words(0, 60_000), { text: 'yes', startMs: 61_000, endMs: 61_600, confidence: 1 }];
    const turns = micShortTurns(w);
    expect(
      decideMicSpeakers({
        raw: [one],
        embedded: [emb(one, [1, 0])],
        words: w,
        shortTurnVectors: turns.map(() => [0.7, 0.7]),
        meetingSpeakerCount: 0,
      }),
    ).toBeNull();
  });
});

describe('assemble with mic labels', () => {
  const track = (): Parameters<typeof assemble>[0] => [
    { kind: 'mic', wavPath: 'm.wav', words: words(0, 3000) },
  ];
  it('is byte-identical with no labels and with unusable labels', () => {
    const base = JSON.stringify(assemble(track(), [], []));
    expect(JSON.stringify(assemble(track(), [], [], undefined, undefined))).toBe(base);
    expect(
      JSON.stringify(assemble(track(), [], [], undefined, { ids: ['you'], speakers: [] })),
    ).toBe(base);
  });
  it('applies labels and adds the extra speakers', () => {
    const ids = words(0, 3000).map((_, i) => (i < 3 ? 'you' : 'mic-1'));
    const t = assemble(track(), [], [], undefined, {
      ids,
      speakers: [{ id: 'mic-1', label: 'Speaker 2', speechMs: 1, embeddingSegments: 0 }],
    });
    expect(t.speakers.map((s) => s.id)).toEqual(['you', 'mic-1']);
    expect(t.words.at(-1)!.speakerId).toBe('mic-1');
    expect(isMicVoiceId('mic-1') && isMicVoiceId(MIC_UNSURE_ID) && !isMicVoiceId('you')).toBe(true);
  });
});

describe('enrolled owner voice (pure, invented embeddings)', () => {
  // Owner 0-20 s on voice A, guest 20-80 s on voice B: the guest talks more.
  function guestDominant() {
    const a = seg(0, 20, 0);
    const g = seg(20, 80, 1);
    return {
      raw: [a, g],
      embedded: [emb(a, [1, 0]), emb(g, [0, 1])],
      words: words(0, 80_000),
    };
  }

  it('without a self voice the dominant guest is You (slice 1 behaviour)', () => {
    const d = decideMicSpeakers({ ...guestDominant(), meetingSpeakerCount: 0 });
    expect(d).toBeNull();
  });

  it('with a self voice the owner is You even when a guest talks more', () => {
    const d = decideMicSpeakers({
      ...guestDominant(),
      meetingSpeakerCount: 0,
      selfVoice: [1, 0],
    })!;
    expect(d.ids[0]).toBe('you');
    expect(d.ids.at(-1)).toBe('mic-1');
  });

  it('labels nothing You when no cluster matches the self voice, and marks small ones uncertain', () => {
    const g = seg(0, 60, 0);
    const small = seg(60, 66, 1);
    const d = decideMicSpeakers({
      raw: [g, small],
      embedded: [emb(g, [0, 1]), emb(small, [0.1, 0.99])],
      words: words(0, 66_000),
      meetingSpeakerCount: 0,
      selfVoice: [1, 0],
    })!;
    expect(d.ids).not.toContain('you');
    expect(d.ids[0]).toBe('mic-1');
  });

  it('is deterministic without a self voice', () => {
    const f = twoVoices(35);
    expect(decideMicSpeakers({ ...f, meetingSpeakerCount: 0 })).toEqual(
      decideMicSpeakers({ ...f, meetingSpeakerCount: 0 }),
    );
  });

  it('candidate B splits a guest span out of the owner cluster only when enabled', () => {
    // One cluster holds the owner (voice A) for 60 s and a 40 s guest stretch (voice B).
    const own = seg(0, 60, 0);
    const guest = seg(60, 100, 0);
    const f = {
      raw: [own, guest],
      embedded: [emb(own, [1, 0]), emb(guest, [0.3, 0.95])],
      words: words(0, 100_000),
      meetingSpeakerCount: 0,
      selfVoice: [1, 0] as number[],
    };
    expect(decideMicSpeakers(f)).toBeNull();
    const d = decideMicSpeakers({ ...f, rules: { selfRejectLine: 0.5 } })!;
    expect(d.ids[0]).toBe('you');
    expect(d.ids.at(-1)).toBe('mic-1');
  });
});

describe('enrolled owner voice: short turns', () => {
  // Owner 0-60 s on voice A, guest 60-100 s on voice B, then a short turn after a gap.
  function base(shortVector: number[]) {
    const own = seg(0, 60, 0);
    const guest = seg(60, 100, 1);
    const w = [
      ...words(0, 100_000),
      { text: 'ok', startMs: 104_000, endMs: 104_800, confidence: 1 },
    ];
    return {
      raw: [own, guest],
      embedded: [emb(own, [1, 0]), emb(guest, [0, 1])],
      words: w,
      shortTurnVectors: [shortVector],
      meetingSpeakerCount: 0,
      selfVoice: [1, 0],
    };
  }
  const last = (r: ReturnType<typeof decideMicSpeakers>) => r!.ids.at(-1);

  it('is off by default (centroid rule unchanged)', () => {
    expect(last(decideMicSpeakers(base([0.1, 0.99])))).toBe('mic-1');
  });

  it('gives a turn close to the self voice to You, even if folded elsewhere', () => {
    expect(last(decideMicSpeakers({ ...base([0.9, 0.1]), rules: { selfShortLine: 0.3 } }))).toBe(
      'you',
    );
  });

  it('marks a turn between the two lines uncertain', () => {
    const r = decideMicSpeakers({
      ...base([0.2, 1]),
      rules: { selfShortLine: 0.5, selfShortLow: 0.1 },
    });
    expect(last(r)).toBe(MIC_UNSURE_ID);
  });
});

describe('no self voice: parity with the pre-self-voice behaviour (golden values from main)', () => {
  const counts = (r: ReturnType<typeof decideMicSpeakers>) => {
    const c: Record<string, number> = {};
    r?.ids.forEach((i) => (c[i] = (c[i] ?? 0) + 1));
    return c;
  };
  it('matches the recorded outputs', () => {
    expect(counts(decideMicSpeakers({ ...twoVoices(35), meetingSpeakerCount: 0 }))).toEqual({
      you: 120,
      'mic-1': 72,
    });
    expect(counts(decideMicSpeakers({ ...twoVoices(14, 2), meetingSpeakerCount: 0 }))).toEqual({
      you: 120,
      'mic-1': 30,
    });
    expect(decideMicSpeakers({ ...twoVoices(14, 1), meetingSpeakerCount: 0 })).toBeNull();
    expect(decideMicSpeakers({ ...twoVoices(9, 2), meetingSpeakerCount: 0 })).toBeNull();
  });
  it('ignores an unusable self voice exactly like no self voice', () => {
    const f = { ...twoVoices(35), meetingSpeakerCount: 0 };
    const base = decideMicSpeakers(f)!;
    for (const bad of [[], [0, 0], [Number.NaN, 1], [1, 0, 0]]) {
      expect(decideMicSpeakers({ ...f, selfVoice: bad })!.ids).toEqual(base.ids);
    }
  });
});

describe('enrolled no-match paths', () => {
  const f = () => {
    const g = seg(0, 60, 0);
    return {
      raw: [g],
      embedded: [emb(g, [0, 1])],
      words: words(0, 60_000),
      meetingSpeakerCount: 0,
    };
  };
  it('never falls back to You when a valid owner voice matches nothing', () => {
    const d = decideMicSpeakers({ ...f(), selfVoice: [1, 0] })!;
    expect(d.ids).not.toContain('you');
    expect(d.ids).toHaveLength(words(0, 60_000).length);
  });
  it('keeps every word uncertain when there are no spans at all', () => {
    const d = decideMicSpeakers({
      raw: [],
      embedded: [],
      words: words(0, 5_000),
      meetingSpeakerCount: 0,
      selfVoice: [1, 0],
    })!;
    expect(d.ids.every((i) => i === MIC_UNSURE_ID)).toBe(true);
    expect(
      decideMicSpeakers({ raw: [], embedded: [], words: words(0, 5_000), meetingSpeakerCount: 0 }),
    ).toBeNull();
  });
  it('reports no second voice when the owner matches and the other group is too small', () => {
    const own = seg(0, 60, 0);
    const small = seg(60, 72, 1);
    const d = decideMicSpeakers({
      raw: [own, small],
      embedded: [emb(own, [1, 0]), emb(small, [0, 1])],
      words: words(0, 72_000),
      meetingSpeakerCount: 0,
      selfVoice: [1, 0],
    });
    expect(d).toBeNull();
  });
  it('does not alias the first guest group with You when no group matches', () => {
    const a = seg(0, 60, 0);
    const b = seg(60, 120, 1);
    const d = decideMicSpeakers({
      raw: [a, b],
      embedded: [emb(a, [0, 1]), emb(b, [0.2, 0.98])],
      words: words(0, 120_000),
      meetingSpeakerCount: 0,
      selfVoice: [1, 0],
    })!;
    expect(d.ids).not.toContain('you');
  });
});
