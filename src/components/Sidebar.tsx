import type { Collection } from '../api';
import * as act from '../actions';
import { baseName } from '../model';
import { placeKey, useStore, type Place } from '../store';
import { Icon } from './Icon';
const labels: Record<string, string> = { downloads: 'Downloads', documents: 'Documents', pictures: 'Pictures', videos: 'Videos', music: 'Music', desktop: 'Desktop' };
export function Sidebar() {
  const { place, go, folders, volumes, collections, sidebar, set, index } = useStore(); const target = act.useUi((s) => s.dropTarget);
  const item = (p: Place, icon: string, label: string, depth = 0) => (
    <button key={placeKey(p)} className={`nav ${target === placeKey(p) || (p.kind === 'folder' && target === p.path) ? 'dropping' : ''}`} style={depth ? { paddingLeft: 12 + depth * 16 } : undefined} title={label}
      data-folder={p.kind === 'folder' ? p.path : undefined} data-collection={p.kind === 'collection' && !collections.find((c) => c.id === p.id)?.rule ? p.id : p.kind === 'favorites' ? 'favorites' : undefined}
      aria-current={placeKey(p) === placeKey(place) ? 'page' : undefined} onClick={() => go(p)}><Icon name={icon} /><span>{label}</span></button>);
  const tree = (parent: number | null, depth: number): React.ReactNode[] => collections.filter((c: Collection) => c.parent === parent && !c.rule).flatMap((c) => [item({ kind: 'collection', id: c.id }, 'collection', c.name, depth), ...tree(c.id, depth + 1)]);
  const resize = (w: number) => set({ sidebar: Math.min(420, Math.max(72, w)) });
  return (
    <div className={`sidebar panel ${sidebar < 150 ? 'narrow' : ''}`} style={{ width: sidebar }}><nav aria-label="Places">
      {item({ kind: 'home' }, 'home', 'Home')}{item({ kind: 'drives' }, 'drives', 'All Files')}{item({ kind: 'recent' }, 'recent', 'Recent Files')}{item({ kind: 'favorites' }, 'star', 'Favorites')}
      <h2>Library</h2>{Object.keys(labels).map((id) => { const f = folders.find((x) => x.id === id); return f && item({ kind: 'folder', path: f.path }, id, labels[id]!); })}
      <h2>My Collections<button aria-label="New collection" title="New collection" onClick={() => act.newCollection(null)}><Icon name="plus" size={16} /></button></h2>{tree(null, 0)}
      <h2>Smart Collections<button aria-label="New smart collection" title="New smart collection" onClick={() => act.useUi.setState({ dialog: { kind: 'smart', id: null, name: '', rule: '' } })}><Icon name="plus" size={16} /></button></h2>
      {collections.filter((c) => c.rule).map((c) => item({ kind: 'collection', id: c.id }, 'smart', c.name))}
      <h2>Storage Devices</h2>{volumes.map((v) => item({ kind: 'folder', path: v.root }, 'drives', `${v.label || 'Local Disk'} (${baseName(v.root)})`))}{item({ kind: 'storage' }, 'chart', 'Storage insights')}
    </nav>{index?.working && index.firstRun && <p className="indexing" role="status">Building the search index: {index.items.toLocaleString()} items so far</p>}
      <div className="resizer" role="separator" aria-label="Resize sidebar" aria-orientation="vertical" aria-valuenow={sidebar} aria-valuemin={72} aria-valuemax={420} tabIndex={0}
        onKeyDown={(e) => { if (e.key === 'ArrowLeft') resize(sidebar - 16); if (e.key === 'ArrowRight') resize(sidebar + 16); }}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); }} onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(e.clientX - 8); }} />
    </div>);
}
