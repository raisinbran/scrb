// Usage: tsx match.mts <hypDir>. Needs speakers.json (decide.mts) and spkmap.json (map_speakers.py).
import { readFileSync } from 'node:fs';
import { matchVoices, DEFAULT_MATCH_POLICY } from '../../../packages/transcription/src/profiles.js';
const H = process.argv[2]!;
const map = JSON.parse(readFileSync(`${H}/spkmap.json`, 'utf8'));
const series = (p: string) =>
  p.startsWith('FEO') || p.startsWith('MEE07')
    ? 'ES2004'
    : p.startsWith('FIE') || p.startsWith('FIO')
      ? 'IS1009'
      : p.startsWith('MTD')
        ? 'TS3003'
        : 'EN2002';
interface P {
  id: string;
  person: string;
  meeting: string;
  embedding: number[];
  segments: number;
}
const all: P[] = [];
for (const m of Object.keys(map)) {
  const sp = JSON.parse(readFileSync(`${H}/${m}.speakers.json`, 'utf8')) as {
    id: string;
    embedding?: number[];
    embeddingSegments: number;
  }[];
  for (const s of sp) {
    const mm = map[m][s.id];
    if (!mm || !s.embedding) continue;
    all.push({
      id: `${m}/${s.id}`,
      person: mm.person,
      meeting: m,
      embedding: s.embedding,
      segments: s.embeddingSegments,
    });
  }
}
function run(label: string, include: (t: P, p: P) => boolean, minPurity = 0) {
  let voices = 0,
    auto = 0,
    wrongAuto = 0,
    sugg = 0,
    wrongSugg = 0,
    rightAuto = 0;
  const wrong: string[] = [];
  for (const m of Object.keys(map)) {
    const test = all.filter(
      (p) => p.meeting === m && map[m][p.id.split('/')[1]].purity >= minPurity,
    );
    for (const t of test) {
      const pool = all.filter((p) => p.meeting !== m && include(t, p));
      const profiles = pool.map((p) => ({
        id: p.id,
        name: p.person,
        embedding: p.embedding,
        segments: p.segments,
      }));
      const r = matchVoices(
        [{ speakerId: t.id, embedding: t.embedding, segments: t.segments }],
        profiles,
        DEFAULT_MATCH_POLICY,
      ).get(t.id)!;
      voices++;
      if (r.kind === 'unknown') continue;
      const hit = pool.find((p) => p.id === r.profileId)!;
      const ok = hit.person === t.person;
      if (r.kind === 'auto') {
        auto++;
        if (ok) rightAuto++;
        else {
          wrongAuto++;
          wrong.push(`${t.id}->${hit.id} ${r.score.toFixed(2)}`);
        }
      } else {
        sugg++;
        if (!ok) wrongSugg++;
      }
    }
  }
  console.log(
    label,
    JSON.stringify({
      voices,
      auto,
      rightAuto,
      wrongAuto,
      wrongAutoRateOfVoices: +(wrongAuto / voices).toFixed(4),
      wrongAutoRateOfAuto: auto ? +(wrongAuto / auto).toFixed(4) : null,
      sugg,
      wrongSugg,
      wrong,
    }),
  );
}
run('cross-session (own series in pool)', () => true);
run('cross-session, pure speakers only (purity>=0.9)', () => true, 0.9);
run('stranger (own series excluded)', (t, p) => series(t.person) !== series(p.person));
