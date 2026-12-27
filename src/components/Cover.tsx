import { useEffect, useState } from 'react';
import { coverImages, thumbUrl, type Entry } from '../api';
import { category } from '../model';
import { useStore } from '../store';
import { Icon } from './Icon';
const hues: Record<string, number> = { image: 330, video: 285, audio: 155, document: 215, code: 185, archive: 45, app: 10, other: 30 };
const hash = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
export const hueOf = (name: string) => hash(name.toLowerCase()) % 360;
const covers = new Map<string, Promise<Entry[]>>();
const imagesIn = (path: string, stamp: number) => {
  const k = `${path}|${stamp}`; let p = covers.get(k);
  if (!p) { if (covers.size > 400) covers.delete(covers.keys().next().value!); p = coverImages(path).catch(() => []); covers.set(k, p); }
  return p;
};
type Props = Pick<Entry, 'name' | 'isDir' | 'ext'> & Partial<Pick<Entry, 'path' | 'modified' | 'cloudOnly'>> & { size?: number; pixels?: number; custom?: string | null; from?: Entry[] };
/** Pictures inside a folder make its cover. Otherwise the cover is drawn from its name. */
export function Cover({ name, isDir, ext, path, modified = 0, cloudOnly = false, size = 40, pixels = 256, custom, from }: Props) {
  const chosen = useStore((s) => (isDir && path ? s.covers.get(path.toLowerCase()) : undefined)) ?? custom;
  const c = category({ isDir, ext }); const h = isDir ? hueOf(name) : (hues[c] ?? 30); const r = hash(name);
  const [inside, setInside] = useState<Entry[]>([]); const [bad, setBad] = useState('');
  useEffect(() => { let live = true; setInside([]); if (isDir && path && !chosen) void imagesIn(path, modified).then((v) => { if (live) setInside(v); }); return () => { live = false; }; }, [isDir, path, modified, chosen]);
  const pool = from?.filter((e) => category(e) === 'image' && !e.cloudOnly && !e.missing).slice(0, 4) ?? inside;
  const background = isDir
    ? `radial-gradient(circle at ${20 + (r % 60)}% ${10 + ((r >> 6) % 50)}%, hsl(${h} 62% 58%), transparent 62%), linear-gradient(${r % 180}deg, hsl(${(h + 50) % 360} 45% 34%), hsl(${h} 42% 19%))`
    : `linear-gradient(160deg, hsl(${h} 24% 25%), hsl(${h} 20% 15%))`;
  const src = !isDir && path ? thumbUrl({ path, modified, cloudOnly }, pixels, c === 'app') : '';
  const tiles = pool.length === 4 ? pool : pool.slice(0, 1);
  return <div className="cover" style={{ background }}>
    <Icon name={c} size={size} />{!isDir && ext && size > 30 && <span>{ext.slice(0, 5)}</span>}
    {src && bad !== src && <img className={c === 'app' ? 'icon' : ''} src={src} alt="" loading="lazy" draggable={false} onError={() => setBad(src)} />}
    {chosen ? <img key={chosen} src={thumbUrl({ path: chosen, modified: 0, cloudOnly: false }, pixels)} alt="" draggable={false} onError={(ev) => { ev.currentTarget.style.visibility = 'hidden'; }} /> : tiles.length > 0 && <div className={`mosaic n${tiles.length}`}>{tiles.map((e) => <img key={e.path} src={thumbUrl(e, tiles.length > 1 ? Math.round(pixels / 2) : pixels)} alt="" draggable={false} onError={(ev) => { ev.currentTarget.style.visibility = 'hidden'; }} />)}</div>}
  </div>;
}
