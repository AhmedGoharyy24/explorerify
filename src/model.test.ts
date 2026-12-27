import { expect, test } from 'vitest';
import type { Entry } from './api';
import { baseName, category, crumbs, formatSize, parentOf, select, sortEntries } from './model';
const e = (name: string, o: Partial<Entry> = {}): Entry => ({ name, path: `C:\\${name}`, isDir: false, ext: name.split('.')[1] ?? '', size: 0, modified: 0, created: 0, accessed: 0, hidden: false, link: false, cloudOnly: false, ...o });
test('sorts naturally with folders first in both directions', () => {
  const l = [e('f10.txt'), e('f2.txt'), e('z', { isDir: true })];
  expect(sortEntries(l, 'name', false).map((x) => x.name)).toEqual(['z', 'f2.txt', 'f10.txt']);
  expect(sortEntries(l, 'name', true).map((x) => x.name)).toEqual(['z', 'f10.txt', 'f2.txt']);
});
test('sorts by size', () => expect(sortEntries([e('a', { size: 9 }), e('b', { size: 1 })], 'size', false)[0]!.name).toBe('b'));
test('builds breadcrumbs for drives and shares', () => {
  expect(crumbs('C:\\Users\\A').map((c) => c.path)).toEqual(['C:\\', 'C:\\Users', 'C:\\Users\\A']);
  expect(crumbs('\\\\srv\\share\\x\\y').map((c) => c.path)).toEqual(['\\\\srv\\share', '\\\\srv\\share\\x', '\\\\srv\\share\\x\\y']);
  expect(parentOf('C:\\Users')).toBe('C:\\'); expect(parentOf('C:\\')).toBeNull(); expect(baseName('C:\\Users\\A')).toBe('A');
});
test('selects ranges, toggles and single items', () => {
  const p = ['a', 'b', 'c', 'd'];
  expect([...select(p, new Set(['b']), 'b', 'd', { ctrl: false, shift: true }).selected]).toEqual(['b', 'c', 'd']);
  expect([...select(p, new Set(['a', 'b']), 'a', 'b', { ctrl: true, shift: false }).selected]).toEqual(['a']);
  expect([...select(p, new Set(['a', 'b']), 'a', 'c', { ctrl: false, shift: false }).selected]).toEqual(['c']);
});
test('formats and categorises', () => { expect(formatSize(1536)).toBe('1.5 KB'); expect(formatSize(12)).toBe('12 bytes'); expect(formatSize(1)).toBe('1 byte'); expect(category(e('a.pdf'))).toBe('document'); });
