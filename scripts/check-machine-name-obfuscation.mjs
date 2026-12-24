import { execFileSync } from 'node:child_process';

const forbidden = ['BCH', 'EN-W10'].join('').toLowerCase();

const trackedPaths = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
  .split('\0')
  .filter((file) => file.toLowerCase().includes(forbidden));

let contentMatches = '';
try {
  contentMatches = execFileSync('git', ['grep', '-n', '-I', '-i', '-F', forbidden, '--', '.'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
} catch (error) {
  if (error.status !== 1) {
    throw error;
  }
}

const findings = [
  ...trackedPaths.map((file) => `tracked path: ${file}`),
  contentMatches.trim(),
].filter(Boolean);

if (findings.length > 0) {
  console.error(`Unobfuscated machine-name references found:\n${findings.join('\n')}`);
  process.exitCode = 1;
}
