import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadAmiAgenda } from '../../eval/model-test/agenda-ami.js';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('AMI decision references', () => {
  it('maps public word-pointer ranges to transcript evidence lines without topic files', () => {
    const root = mkdtempSync(join(tmpdir(), 'scrb-ami-decision-'));
    roots.push(root);
    for (const folder of ['words', 'decision/manual', 'abstractive'])
      mkdirSync(join(root, folder), { recursive: true });
    writeFileSync(
      join(root, 'words', 'ES2002a.A.words.xml'),
      [
        '<root>',
        '<w nite:id="ES2002a.A.words1" starttime="0.1" endtime="0.3">First</w>',
        '<w nite:id="ES2002a.A.words2" starttime="0.4" endtime="0.6">choice</w>',
        '</root>',
      ].join('\n'),
    );
    writeFileSync(
      join(root, 'words', 'ES2002a.B.words.xml'),
      [
        '<root>',
        '<w nite:id="ES2002a.B.words1" starttime="2.1" endtime="2.3">confirmed</w>',
        '</root>',
      ].join('\n'),
    );
    writeFileSync(
      join(root, 'decision', 'manual', 'ES2002a.decision.xml'),
      '<decision><nite:child href="ES2002a.A.words.xml#id(ES2002a.A.words1)..id(ES2002a.A.words2)"/><nite:child href="ES2002a.B.words.xml#id(ES2002a.B.words1)"/></decision>',
    );
    writeFileSync(join(root, 'abstractive', 'ES2002a.abssumm.xml'), '<root/>');

    const meeting = loadAmiAgenda(root, 'ES2002a');
    expect(meeting?.facts).toEqual([
      {
        topic: 'o3',
        kind: 'decision',
        text: 'First choice confirmed',
        evidenceLines: [1, 2],
      },
    ]);
  });
});
