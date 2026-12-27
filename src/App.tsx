import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as act from './actions';
import { activity, clearActivity, openItem, watch, type Entry, type IndexStatus, type Volume } from './api';
import { Cover, hueOf } from './components/Cover';
import { Icon } from './components/Icon';
import { Items } from './components/Items';
import { Overlays } from './components/Overlays';
import { Sidebar } from './components/Sidebar';
import { Storage } from './components/Storage';
import { baseName, crumbs, formatDate, formatSize, parentOf, sortEntries, type SortKey, type View } from './model';
import { isListing, placeKey, useStore } from './store';
const errors = { notFound: ['This folder is no longer here', 'It may have been moved, renamed or deleted.'], accessDenied: ['You don’t have access to this folder', 'Windows has restricted it. Explorerify won’t try to work around that.'], notReady: ['This drive isn’t ready', 'Check that it’s connected, then refresh.'], invalidPath: ['That isn’t a folder path', 'Choose a folder from the sidebar.'], other: ['This folder couldn’t be opened', ''] } as const;
function Drive({ v }: { v: Volume }) {
  const go = useStore((s) => s.go); const used = v.total - v.free;
  return <button className="drive" onClick={() => go({ kind: 'folder', path: v.root })}><Icon name="drives" size={30} /><strong>{v.label || 'Local Disk'} ({baseName(v.root)})</strong>
    {v.ready ? <><div className="meter"><i style={{ width: `${(used / v.total) * 100}%` }} /></div><small>{formatSize(v.free)} free of {formatSize(v.total)}</small></> : <small>Not ready</small>}</button>;
}
function Row({ title, items }: { title: string; items: Entry[] }) {
  if (!items.length) return null;
  return <><h2>{title}</h2><div className="shelf">{items.slice(0, 12).map((e) => <button key={e.path} title={e.path} className="card" onClick={() => act.open(e)}><Cover {...e} /><strong>{e.name}</strong><small>In {e.path.split('\\').at(-2)}</small></button>)}</div></>;
}
function Overview({ home }: { home: boolean }) {
  const { folders, volumes, collections, go } = useStore(); const [recent, setRecent] = useState<Entry[]>([]); const [often, setOften] = useState<Entry[]>([]);
  useEffect(() => { if (!home) return; let live = true; void Promise.all([activity(false, 12), activity(true, 12)]).then(([a, b]) => { if (live) { setRecent(a); setOften(b); } }).catch(() => { /* the shelves stay hidden */ }); return () => { live = false; }; }, [home]);
  const mine = collections.filter((c) => !c.rule);
  return <div className="scroll pad"><h1>{home ? 'Home' : 'All Files'}</h1>
    {home && <><Row title="Recently opened" items={recent} />{mine.length > 0 && <><h2>Your collections</h2><div className="tiles">{mine.slice(0, 8).map((c) => <button className="tile" key={c.id} onClick={() => go({ kind: 'collection', id: c.id })}><Cover name={c.name} custom={c.cover} isDir ext="" size={24} pixels={128} /><strong>{c.name}</strong></button>)}</div></>}
      <Row title="Opened most" items={often} /><h2>Your folders</h2><div className="tiles">{folders.map((f) => <button className="tile" key={f.id} onClick={() => go({ kind: 'folder', path: f.path })}><Cover name={f.id} path={f.path} isDir ext="" size={24} pixels={128} /><strong>{baseName(f.path)}</strong></button>)}</div></>}
    <h2>Storage devices</h2><div className="drives">{volumes.map((v) => <Drive key={v.root} v={v} />)}</div></div>;
}
const chips = [['All', ''], ['Folders', 'kind:folder'], ['Images', 'kind:image'], ['Videos', 'kind:video'], ['Audio', 'kind:audio'], ['Documents', 'kind:document'], ['Programs', 'kind:app']] as const;
function Listing() {
  const { place, entries, prefs, setPrefs, filter, set, showHidden, loading, error, search, index, covers } = useStore(); const c = act.currentCollection(); const all = useStore((s) => s.collections); const go = useStore((s) => s.go);
  const path = place.kind === 'folder' ? place.path : null; const query = place.kind === 'search' ? place.query : null;
  const items = useMemo(() => { const q = filter.trim().toLowerCase(); return sortEntries(entries.filter((e) => (showHidden || path === null || !e.hidden) && (!q || e.name.toLowerCase().includes(q))), prefs.sort, prefs.desc); }, [entries, filter, showHidden, path, prefs.sort, prefs.desc]);
  const bytes = items.reduce((n, e) => n + (e.isDir ? 0 : e.size), 0);
  const name = path ? baseName(path) : c?.name ?? ({ search: 'Search', recent: 'Recent Files', favorites: 'Favorites' } as Record<string, string>)[place.kind] ?? 'Collection';
  const kind = path ? 'Folder' : c ? (c.rule ? 'Smart collection' : 'Collection') : query !== null ? 'Everything on this computer' : 'Your library';
  const many = entries.length >= 500 && (query !== null || !!c?.rule); const custom = path ? covers.has(path.toLowerCase()) : !!c?.cover;
  const inside = c ? all.filter((x) => x.parent === c.id) : [];
  const empty: Record<string, [string, string]> = { recent: ['Nothing opened yet', 'Files you open in Explorerify appear here.'], favorites: ['No favorites yet', 'Right-click a file or folder and choose Add to Favorites, or drag it onto Favorites.'], search: ['No matches', index?.working ? 'The search index is still being built, so results may appear shortly.' : 'Check the spelling or remove a filter.'],
    collection: c?.rule ? ['Nothing matches this rule yet', c.rule] : ['This collection is empty', 'Drag files here or onto its name in the sidebar. They stay where they are.'], folder: ['This folder is empty', ''] };
  const header = <>{query === null ? <header className="hero" style={{ background: `linear-gradient(hsl(${hueOf(name)} 38% 27%), transparent)` }}><div className="heroCover"><Cover name={name} path={path ?? undefined} custom={c?.cover} from={path ? undefined : entries} isDir ext="" size={64} pixels={400} /></div>
    <div><small>{kind}</small><h1 title={path ?? name}>{name}</h1><p>{error ? 'Unavailable' : loading ? 'Loading…' : `${many ? 'First ' : ''}${items.length.toLocaleString()} item${items.length === 1 ? '' : 's'} · ${formatSize(bytes)} in files here`}{c?.rule && ` · ${c.rule}`}</p></div></header>
    : <header className="searchHead"><h1>{loading ? 'Searching…' : `${many ? 'First ' : ''}${items.length.toLocaleString()} result${items.length === 1 ? '' : 's'}`}</h1><div className="chips">{chips.map(([l, k]) => { const base = query.replace(/\s*kind:\S+/g, '').trim(); return <button key={l} aria-pressed={k ? query.includes(k) : !/kind:/.test(query)} onClick={() => search(`${base} ${k}`.trim())}>{l}</button>; })}<button onClick={() => act.useUi.setState({ dialog: { kind: 'smart', id: null, name: query, rule: query } })}>Save as smart collection</button></div></header>}
    {inside.length > 0 && <div className="tiles inset">{inside.map((x) => <button className="tile" key={x.id} onClick={() => go({ kind: 'collection', id: x.id })}><Cover name={x.name} custom={x.cover} isDir ext="" size={24} pixels={128} /><strong>{x.name}</strong></button>)}</div>}
    <div className="tools">{path && <button onClick={act.newFolder} disabled={!!error}>New folder</button>}{c && (c.rule ? <button onClick={() => act.useUi.setState({ dialog: { kind: 'smart', id: c.id, name: c.name, rule: c.rule! } })}>Edit rule</button> : <><button onClick={() => act.renameCollection(c)}>Rename</button><button onClick={() => act.newCollection(c.id)}>New inside</button></>)}
      {(path || c) && <button onClick={() => void act.chooseCover(custom)}>{custom ? 'Reset cover' : 'Choose cover'}</button>}{c && <button onClick={() => act.deleteCollection(c)}>Delete collection</button>}{place.kind === 'recent' && entries.length > 0 && <button onClick={() => void act.attempt(clearActivity().then(reloadAll))}>Clear history</button>}
      <input type="search" aria-label="Filter this list" placeholder="Filter this list" value={filter} onChange={(e) => set({ filter: e.target.value })} />
      <label>Sort <select value={prefs.sort} onChange={(e) => setPrefs({ sort: e.target.value as SortKey })}>{!path && <option value="order">Default</option>}<option value="name">Name</option><option value="modified">Date modified</option><option value="size">Size</option><option value="type">Type</option><option value="accessed">Last accessed</option></select></label>
      <button aria-label={prefs.desc ? 'Descending. Switch to ascending' : 'Ascending. Switch to descending'} onClick={() => setPrefs({ desc: !prefs.desc })}>{prefs.desc ? '↓' : '↑'}</button>
      <label>View <select value={prefs.view} onChange={(e) => setPrefs({ view: e.target.value as View })}><option value="grid">Grid</option><option value="compactGrid">Compact grid</option><option value="list">List</option><option value="compactList">Compact list</option></select></label>
      {path && <label><input type="checkbox" checked={showHidden} onChange={(e) => set({ showHidden: e.target.checked })} /> Hidden</label>}</div>
    {error ? <div className="empty" role="alert"><h2>{errors[error.kind][0]}</h2><p>{errors[error.kind][1] || error.message}</p></div>
      : !loading && !items.length && !inside.length && <div className="empty"><h2>{filter ? 'Nothing matches that filter' : empty[place.kind]?.[0]}</h2><p>{!filter && empty[place.kind]?.[1]}</p></div>}</>;
  return <Items items={items} header={header} />;
}
const reloadAll = () => useStore.getState().reload();
function Search() {
  const { place, search } = useStore(); const now = place.kind === 'search' ? place.query : ''; const [v, setV] = useState(now); const ref = useRef<HTMLInputElement>(null); const typed = useRef(now);
  useEffect(() => { if (now !== typed.current.trim()) { typed.current = now; setV(now); } }, [now]);
  useEffect(() => { if (typed.current.trim() === now || !typed.current.trim()) return; const t = setTimeout(() => search(typed.current.trim()), 120); return () => clearTimeout(t); }, [v, now, search]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.ctrlKey && ['k', 'f'].includes(e.key.toLowerCase())) { e.preventDefault(); ref.current?.focus(); ref.current?.select(); } }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, []);
  return <div className="search"><Icon name="search" size={18} /><input ref={ref} type="search" aria-label="Search everything" placeholder="Search everything (Ctrl+K)" spellCheck={false} value={v} onChange={(e) => { typed.current = e.target.value; setV(e.target.value); }}
    onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'Enter') { e.preventDefault(); document.querySelector<HTMLElement>('.scroll')?.focus(); } }} /></div>;
}
function Details() {
  const { entries, selected } = useStore(); const s = entries.filter((e) => selected.has(e.path)); const e = s[0];
  return <aside className="details panel" aria-label="Details">{!e ? <p className="hint">Select an item to see its details.</p> : s.length > 1
    ? <><h2>{s.length} items selected</h2><p>{formatSize(s.reduce((n, x) => n + x.size, 0))} in files</p></>
    : <><div className="big"><Cover {...e} size={72} pixels={512} /></div><h2>{e.name}</h2>{!e.missing && <div className="act"><button className="primary" onClick={() => act.open(e)}>Open</button>{!e.isDir && <button onClick={() => act.useUi.setState({ preview: e })}>Preview</button>}</div>}<dl><dt>Type</dt><dd>{e.link ? 'Link' : e.isDir ? 'Folder' : e.ext ? `${e.ext.toUpperCase()} file` : 'File'}</dd>{!e.isDir && <><dt>Size</dt><dd>{formatSize(e.size)}</dd></>}<dt>Modified</dt><dd>{formatDate(e.modified)}</dd><dt>Created</dt><dd>{formatDate(e.created)}</dd><dt>Last accessed</dt><dd>{formatDate(e.accessed)}</dd><dt>Location</dt><dd>{e.path}</dd>{e.cloudOnly && <><dt>Availability</dt><dd>Online only</dd></>}</dl></>}</aside>;
}
function Location({ path }: { path: string }) {
  const go = useStore((s) => s.go); const [edit, setEdit] = useState<string | null>(null);
  useEffect(() => { setEdit(null); const k = (e: KeyboardEvent) => { if (e.ctrlKey && e.key.toLowerCase() === 'l') { e.preventDefault(); setEdit(path); } }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [path]);
  if (edit !== null) return <form className="crumbs" onSubmit={(e) => { e.preventDefault(); const p = edit.trim().replace(/^"|"$/g, '').replace(/\//g, '\\'); setEdit(null); if (p) go({ kind: 'folder', path: /^[a-z]:$/i.test(p) ? `${p}\\` : p.length > 3 ? p.replace(/\\+$/, '') : p }); }}>
    <input aria-label="Folder path" autoFocus value={edit} onFocus={(e) => e.target.select()} onChange={(e) => setEdit(e.target.value)} onBlur={() => setEdit(null)} onKeyDown={(e) => { if (e.key === 'Escape') setEdit(null); e.stopPropagation(); }} /></form>;
  return <div className="crumbs" aria-label="Location" title="Press Ctrl+L to type a path" onClick={(e) => { if (e.target === e.currentTarget) setEdit(path); }}>{crumbs(path).map((c) => <button key={c.path} data-folder={c.path} onClick={() => go({ kind: 'folder', path: c.path })}>{c.name}</button>)}</div>;
}
export function App() {
  const { place, at, history, init, go, step, reload, details, set } = useStore();
  const up = place.kind === 'folder' ? parentOf(place.path) : null;
  const goUp = () => go(up ? { kind: 'folder', path: up } : { kind: 'drives' });
  useEffect(() => { void init(); }, [init]);
  const path = place.kind === 'folder' ? place.path : null;
  useEffect(() => { void watch(path).catch(() => { /* drives without change notices still refresh with F5 */ }); }, [path]);
  useEffect(() => { const off = listen<string>('folder-changed', (e) => { const p = useStore.getState().place; if (p.kind === 'folder' && p.path === e.payload) void reload(); }); return () => { void off.then((f) => f()); }; }, [reload]);
  useEffect(() => { let last = 0; const off = listen<IndexStatus | null>('index-changed', (e) => { if (e.payload) useStore.setState({ index: e.payload }); const p = useStore.getState().place; const live = p.kind === 'search' || !!act.currentCollection()?.rule; if (live && Date.now() - last > 2500) { last = Date.now(); void reload(); } }); return () => { void off.then((f) => f()); }; }, [reload]);
  useEffect(() => { // Files dragged within the app or in from other apps arrive here.
    const at = (p: { x: number; y: number }) => document.elementFromPoint(p.x / devicePixelRatio, p.y / devicePixelRatio)?.closest<HTMLElement>('[data-folder],[data-collection]')?.dataset;
    const off = getCurrentWebview().onDragDropEvent(({ payload: p }) => {
      if (p.type === 'over') { const d = at(p.position); const t = d?.folder ?? (d?.collection === 'favorites' ? 'favorites' : d?.collection ? `collection:${d.collection}` : null); if (t !== act.useUi.getState().dropTarget) act.useUi.setState({ dropTarget: t }); }
      else if (p.type === 'drop') { act.useUi.setState({ dropTarget: null }); const d = at(p.position); const c = act.currentCollection();
        if (d?.collection) void act.addTo(d.collection === 'favorites' ? null : Number(d.collection), p.paths); else if (d?.folder ?? act.here()) act.drop(p.paths, (d?.folder ?? act.here())!); else if (c && !c.rule) void act.addTo(c.id, p.paths); }
      else if (p.type === 'leave') act.useUi.setState({ dropTarget: null });
    }); return () => { void off.then((f) => f()); }; }, []);
  useEffect(() => { const k = (e: KeyboardEvent) => {
    if ((e.target as Element).closest?.('input,select,dialog')) return;
    const c = e.ctrlKey && !e.altKey; const key = e.key.toLowerCase(); const does = (f: () => void) => { e.preventDefault(); f(); };
    if (c && e.shiftKey && key === 'n') return does(act.newFolder); if (c && e.shiftKey && key === 'c') return does(act.copyPath);
    if (c && key === 'c') return does(() => act.copy(false)); if (c && key === 'x') return does(() => act.copy(true)); if (c && key === 'v') return does(() => void act.paste());
    if (e.key === 'F2') return does(act.rename); if (e.key === 'Delete') return does(() => act.remove(e.shiftKey));
    if (e.altKey && e.key === 'Enter') { const s = act.selection()[0]; if (s) return does(() => void act.attempt(openItem(s.path, 'properties'))); }
    if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); step(-1); } else if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); step(1); }
    else if (e.altKey && e.key === 'ArrowUp' && place.kind === 'folder') { e.preventDefault(); goUp(); } else if (e.key === 'F5') { e.preventDefault(); void reload(); }
  }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); });
  return <div className="app"><div className="topbar">
      <button className="round" aria-label="Back" disabled={!at} onClick={() => step(-1)}><Icon name="back" /></button><button className="round" aria-label="Forward" disabled={at >= history.length - 1} onClick={() => step(1)}><Icon name="forward" /></button>
      <button className="round" aria-label="Up" disabled={place.kind !== 'folder'} onClick={goUp}><Icon name="up" /></button><button className="round" aria-label="Refresh" onClick={() => void reload()}><Icon name="refresh" /></button>
      {place.kind === 'folder' ? <Location path={place.path} /> : <div className="crumbs"><span>{{ home: 'Home', drives: 'All Files', recent: 'Recent Files', favorites: 'Favorites', storage: 'Storage insights', search: 'Search', collection: act.currentCollection()?.name ?? 'Collection' }[place.kind]}</span></div>}
      <Search />
      <button className="round" aria-label="Details panel" aria-pressed={details} onClick={() => set({ details: !details })}><Icon name="panel" /></button></div>
    <div className="body"><Sidebar /><main className="panel">{place.kind === 'storage' ? <Storage /> : isListing(place) ? <Listing key={place.kind === 'search' ? 'search' : placeKey(place)} /> : <Overview home={place.kind === 'home'} />}</main>{details && isListing(place) && <Details />}</div><Overlays /></div>;
}
