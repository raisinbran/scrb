import { execFileSync } from 'node:child_process';

// Joined here so this file does not match itself. The name was recorded with both endings.
const forbidden = ['EN-W10', 'EN-WIN10'].map((rest) => ['BCH', rest].join('').toLowerCase());

const trackedPaths = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
  .split('\0')
  .filter((file) => forbidden.some((name) => file.toLowerCase().includes(name)));

let contentMatches = '';
try {
  const patterns = forbidden.flatMap((name) => ['-e', name]);
  contentMatches = execFileSync('git', ['grep', '-n', '-I', '-i', '-F', ...patterns, '--', '.'], {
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
