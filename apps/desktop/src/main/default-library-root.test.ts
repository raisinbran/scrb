import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultLibraryRoot } from './default-library-root';

const docs = path.join('home', 'Documents');
const scribe = path.join(docs, 'Scribe');
const legacy = path.join(docs, 'Meeting Scribe');

describe('defaultLibraryRoot', () => {
  it('uses Scribe on a fresh install', () => {
    expect(defaultLibraryRoot(docs, () => false)).toBe(scribe);
  });
  it('keeps using the old folder when only it exists', () => {
    expect(defaultLibraryRoot(docs, (p) => p === legacy)).toBe(legacy);
  });
  it('keeps the old folder when Scribe is empty', () => {
    expect(defaultLibraryRoot(docs, (p) => p === legacy)).toBe(legacy);
  });
  it('prefers Scribe when both have content', () => {
    expect(defaultLibraryRoot(docs, () => true)).toBe(scribe);
  });
});
