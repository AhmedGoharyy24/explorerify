import type { Entry } from './api';
export type SortKey = 'order' | 'name' | 'modified' | 'size' | 'type' | 'accessed';
export type View = 'grid' | 'compactGrid' | 'list' | 'compactList';
export type Category = 'folder' | 'image' | 'video' | 'audio' | 'document' | 'code' | 'archive' | 'app' | 'other';

const groups: Record<Exclude<Category, 'folder' | 'other'>, string> = {
  image: 'jpg jpeg png gif webp bmp svg heic tiff ico raw avif', video: 'mp4 mkv mov avi webm wmv m4v',
  audio: 'mp3 wav flac aac ogg m4a wma opus', document: 'pdf doc docx xls xlsx ppt pptx txt md rtf odt csv epub',
  code: 'js ts tsx jsx py rs c cpp h cs java go html css json xml yml yaml toml sh ps1 sql ipynb',
  archive: 'zip rar 7z tar gz iso cab', app: 'exe msi msix bat cmd dll lnk',
};
const byExt = new Map(Object.entries(groups).flatMap(([c, l]) => l.split(' ').map((e) => [e, c as Category] as const)));
export const category = (e: Pick<Entry, 'isDir' | 'ext'>): Category => (e.isDir ? 'folder' : (byExt.get(e.ext) ?? 'other'));

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export function sortEntries(list: readonly Entry[], key: SortKey, desc: boolean): Entry[] {
  if (key === 'order') return desc ? [...list].reverse() : [...list];
  const dir = desc ? -1 : 1;
  return [...list].sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1; // folders first in both directions
    const d = key === 'name' ? 0 : key === 'type' ? collator.compare(a.ext, b.ext) : a[key] - b[key];
    return (d || collator.compare(a.name, b.name)) * dir;
  });
}
export function crumbs(path: string): { name: string; path: string }[] {
  const unc = path.startsWith('\\\\');
  const parts = path.split('\\').filter(Boolean);
  if (unc) { const root = `\\\\${parts.slice(0, 2).join('\\')}`; return parts.slice(1).map((n, i) => ({ name: i ? n : root, path: i ? `${root}\\${parts.slice(2, i + 2).join('\\')}` : root })); }
  return parts.map((name, i) => ({ name, path: i ? parts.slice(0, i + 1).join('\\') : `${name}\\` }));
}
export const parentOf = (path: string): string | null => crumbs(path).at(-2)?.path ?? null;
export const baseName = (path: string) => crumbs(path).at(-1)?.name ?? path;
export function formatSize(n: number): string {
  if (n === 1) return '1 byte';
  const u = ['bytes', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (n >= 1024 && i < 4) { n /= 1024; i++; }
  return `${i && n < 10 ? n.toFixed(1) : Math.round(n)} ${u[i]}`;
}
export const formatDate = (ms: number) => (ms ? new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Unknown');
/** Windows-style selection: click, Ctrl+click, Shift+click. */
export function select(paths: readonly string[], current: ReadonlySet<string>, anchor: string | null, target: string, m: { ctrl: boolean; shift: boolean }) {
  if (m.shift && anchor && paths.includes(anchor)) {
    const [a, b] = [paths.indexOf(anchor), paths.indexOf(target)].sort((x, y) => x - y) as [number, number];
    return { selected: new Set([...(m.ctrl ? current : []), ...paths.slice(a, b + 1)]), anchor };
  }
  if (m.ctrl) { const s = new Set(current); if (!s.delete(target)) s.add(target); return { selected: s, anchor: target }; }
  return { selected: new Set([target]), anchor: target };
}
