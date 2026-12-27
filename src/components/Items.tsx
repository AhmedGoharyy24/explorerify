import { useVirtualizer } from '@tanstack/react-virtual';
import { useEffect, useRef, useState } from 'react';
import { dragOut, type Entry } from '../api';
import { attempt, open, useUi } from '../actions';
import { category, formatDate, formatSize, type SortKey } from '../model';
import { useStore } from '../store';
import { Cover } from './Cover';
import { Icon } from './Icon';
const typeName = (e: Entry) => (e.isDir ? 'Folder' : e.ext ? `${e.ext.toUpperCase()} file` : 'File');
const parentName = (e: Entry) => `In ${e.path.split('\\').at(-2) ?? ''}`;
export function Items({ items, header }: { items: Entry[]; header: React.ReactNode }) {
  const place = useStore((s) => s.place); const mixed = place.kind !== 'folder'; const when = place.kind === 'recent' ? 'Opened' : place.kind === 'favorites' || (place.kind === 'collection' && items.some((e) => e.key)) ? 'Added' : null;
  const { prefs, setPrefs, selected, click, set } = useStore(); const target = useUi((s) => s.dropTarget); const press = useRef<{ x: number; y: number; path: string } | null>(null);
  const scroll = useRef<HTMLDivElement>(null); const head = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800); const [top, setTop] = useState(0);
  useEffect(() => { const el = scroll.current!; const ro = new ResizeObserver(() => { setWidth(el.clientWidth - 48); setTop(head.current?.offsetHeight ?? 0); }); ro.observe(el); if (head.current) ro.observe(head.current); return () => ro.disconnect(); }, []);
  const grid = prefs.view === 'grid' || prefs.view === 'compactGrid';
  const cols = grid ? Math.max(1, Math.floor((width + 12) / (prefs.view === 'grid' ? 188 : 136))) : 1;
  const cell = (width - (cols - 1) * 12) / cols;
  const rowH = grid ? Math.round(cell + (prefs.view === 'grid' ? 62 : 44)) : prefs.view === 'list' ? 56 : 34;
  const v = useVirtualizer({ count: Math.ceil(items.length / cols), getScrollElement: () => scroll.current, estimateSize: () => rowH, overscan: 4, scrollMargin: top });
  useEffect(() => v.measure(), [rowH, cols, v]);
  const order = items.map((i) => i.path);
  const keys = (ev: React.KeyboardEvent) => {
    const cur = order.findIndex((p) => selected.has(p));
    const by = ({ ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols } as Record<string, number>)[ev.key];
    if (by !== undefined && !ev.altKey) { ev.preventDefault(); const n = Math.min(items.length - 1, Math.max(0, cur < 0 ? 0 : cur + by)); const t = order[n]; if (t) { set({ selected: new Set([t]) }); useStore.setState({ anchor: t }); v.scrollToIndex(Math.floor(n / cols)); } }
    else if (ev.key === 'Enter') { const it = items[cur]; if (it && !ev.altKey) open(it); }
    else if (ev.key === ' ') { ev.preventDefault(); const it = items[cur]; if (it && !it.isDir && !it.missing) useUi.setState({ preview: it }); }
    else if (ev.key.toLowerCase() === 'a' && ev.ctrlKey) { ev.preventDefault(); set({ selected: new Set(order) }); }
    else if (ev.key === 'Escape') set({ selected: new Set() });
  };
  const column = (k: SortKey, label: string) => (
    <button onClick={() => setPrefs({ sort: k, desc: prefs.sort === k && !prefs.desc })}>{label}{prefs.sort === k ? (prefs.desc ? ' ↓' : ' ↑') : ''}</button>);
  return (
    <div className="scroll" ref={scroll} tabIndex={0} role="listbox" aria-multiselectable="true" aria-label="Files and folders" onKeyDown={keys} onClick={(e) => { if (!(e.target as Element).closest('[role=option],.tools,.columns')) set({ selected: new Set() }); }}
      onContextMenu={(e) => { e.preventDefault(); if (!(e.target as Element).closest('[role=option]')) { set({ selected: new Set() }); useUi.setState({ menu: { x: e.clientX, y: e.clientY, items: [] } }); } }}>
      <div ref={head}>{header}{!grid && <div className="row columns">{column('name', 'Name')}{column('modified', 'Modified')}{when ? <button onClick={() => setPrefs({ sort: 'order', desc: prefs.sort === 'order' && !prefs.desc })}>{when}</button> : column('accessed', 'Last accessed')}{column('type', 'Type')}{column('size', 'Size')}</div>}</div>
      <div style={{ height: v.getTotalSize(), position: 'relative', margin: '0 24px 24px' }}>
        {v.getVirtualItems().map((r) => (
          <div key={r.key} className={grid ? 'cards' : ''} style={{ position: 'absolute', insetInline: 0, height: rowH, transform: `translateY(${r.start - top}px)`, gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))` }}>
            {items.slice(r.index * cols, r.index * cols + cols).map((e) => (
              <div key={e.path} role="option" aria-selected={selected.has(e.path)} title={e.name} className={`${grid ? 'card' : 'row'} ${prefs.view} ${e.hidden || e.missing ? 'hidden' : ''} ${target === e.path ? 'dropping' : ''}`} data-folder={e.isDir ? e.path : undefined}
                onClick={(ev) => { click(order, e.path, { ctrl: ev.ctrlKey, shift: ev.shiftKey }); }} onDoubleClick={() => open(e)}
                onContextMenu={(ev) => { ev.preventDefault(); const keep = selected.has(e.path); if (!keep) { set({ selected: new Set([e.path]) }); useStore.setState({ anchor: e.path }); } useUi.setState({ menu: { x: ev.clientX, y: ev.clientY, items: keep ? items.filter((i) => selected.has(i.path)) : [e] } }); }}
                onPointerDown={(ev) => { if (ev.button === 0) press.current = { x: ev.clientX, y: ev.clientY, path: e.path }; }} onPointerUp={() => { press.current = null; }}
                onPointerMove={(ev) => { const p = press.current; if (p && p.path === e.path && ev.buttons === 1 && Math.hypot(ev.clientX - p.x, ev.clientY - p.y) > 6) { press.current = null; const paths = selected.has(e.path) ? [...selected] : [e.path]; if (!selected.has(e.path)) set({ selected: new Set(paths) }); void attempt(dragOut(paths)); } }}>
                {grid ? <><Cover {...e} size={prefs.view === 'grid' ? 44 : 32} /><strong>{e.name}</strong>{prefs.view === 'grid' && <small>{e.missing ? 'Missing' : mixed ? parentName(e) : e.isDir ? 'Folder' : `${typeName(e)} · ${formatSize(e.size)}`}</small>}</>
                  : <><span className="name">{prefs.view === 'list' ? <Cover {...e} size={20} pixels={96} /> : <Icon name={category(e)} size={18} />}<span className="title"><b>{e.name}</b>{mixed && prefs.view === 'list' && <small>{e.missing ? 'Missing' : e.path.slice(0, e.path.lastIndexOf('\\'))}</small>}</span>{e.cloudOnly && <Icon name="cloud" size={14} />}</span><span>{formatDate(e.modified)}</span><span>{formatDate(when ? (e.at ?? 0) : e.accessed)}</span><span>{typeName(e)}</span><span>{e.isDir ? '' : formatSize(e.size)}</span></>}
              </div>))}
          </div>))}
      </div>
    </div>);
}
