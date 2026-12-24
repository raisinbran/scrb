import { execFileSync } from 'node:child_process';

const forbidden = ['BCH', 'EN-W10'].join('');

try {
  const matches = execFileSync('git', ['grep', '-n', '-I', '-F', forbidden, '--', '.'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (matches.trim()) {
    console.error(`Unobfuscated machine-name references found:\n${matches}`);
    process.exitCode = 1;
  }
} catch (error) {
  if (error.status !== 1) {
    throw error;
  }
}
