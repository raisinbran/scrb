import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
for (const base of process.argv.slice(2)) {
  const dir = mkdtempSync(join(base, 'diag-'));
  const t0 = performance.now();
  const db = new DatabaseSync(join(dir, 'i.sqlite'));
  db.exec('PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL; create table t(a)');
  const t1 = performance.now();
  for (let i = 0; i < 100; i++) db.prepare('insert into t values (?)').run(i);
  const t2 = performance.now();
  db.close();
  rmSync(dir, { recursive: true, force: true });
  console.log(`${base}: open ${(t1 - t0).toFixed(0)} ms, 100 commits ${(t2 - t1).toFixed(0)} ms`);
}
