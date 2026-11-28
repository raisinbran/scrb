// Change-presence check, not proof that STATUS.md is accurate: fails when a PR changes a file under docs/gates/
// (other than STATUS.md) without also changing docs/gates/STATUS.md, or when STATUS.md is missing.
// Locally a missing origin/main skips the comparison; in CI (CI env set) it is an error.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const STATUS = 'docs/gates/STATUS.md';

export function statusMissing(changed) {
  const gate = changed.filter((f) => f.startsWith('docs/gates/') && f !== STATUS);
  return gate.length > 0 && !changed.includes(STATUS) ? gate : [];
}

const git = (...a) =>
  execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    git('cat-file', '-e', `HEAD:${STATUS}`);
  } catch {
    console.error(`${STATUS} must exist.`);
    process.exit(1);
  }
  let hasBase = true;
  try {
    git('rev-parse', '--verify', '--quiet', 'origin/main');
  } catch {
    hasBase = false;
  }
  if (!hasBase) {
    if (process.env.CI) {
      console.error('check-gate-status: origin/main is missing in CI');
      process.exit(1);
    }
    console.log('check-gate-status: no origin/main, skipped (local run)');
    process.exit(0);
  }
  try {
    const base = git('merge-base', 'HEAD', 'origin/main');
    if (base === git('rev-parse', 'HEAD')) process.exit(0);
    // --no-renames lists both the old and new path of a move.
    const changed = git('diff', '--no-renames', '--name-only', base, 'HEAD')
      .split('\n')
      .filter(Boolean);
    const gate = statusMissing(changed);
    if (gate.length > 0) {
      console.error(`${STATUS} must change in the same PR as:\n  ${gate.join('\n  ')}`);
      process.exit(1);
    }
  } catch (e) {
    console.error(`check-gate-status: comparison failed: ${e.message}`);
    process.exit(1);
  }
}
