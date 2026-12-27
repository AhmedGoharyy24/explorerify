import { convertFileSrc } from '@tauri-apps/api/core';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as api from '../api';
import type { Entry } from '../api';
import * as act from '../actions';
import { useUi, type Dialog } from '../actions';
import { category, formatSize } from '../model';
import { useStore } from '../store';
import { Cover } from './Cover';
function Modal({ label, close, children, wide }: { label: string; close: () => void; children: React.ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; const back = document.activeElement as HTMLElement | null; d.showModal(); d.querySelector<HTMLElement>('[data-first]')?.focus(); return () => { d.close(); back?.focus(); }; }, []);
  return <dialog ref={ref} aria-label={label} className={wide ? 'wide' : ''} onCancel={(e) => { e.preventDefault(); close(); }} onClick={(e) => { if (e.target === e.currentTarget) close(); }}><div className="sheet">{children}</div></dialog>;
}
function NameDialog({ d }: { d: Extract<Dialog, { kind: 'name' }> }) {
  const [v, setV] = useState(d.value); const input = useRef<HTMLInputElement>(null); const close = () => useUi.setState({ dialog: null });
  useEffect(() => { const dot = d.value.lastIndexOf('.'); input.current?.focus(); input.current?.setSelectionRange(0, dot > 0 && d.action === 'Rename' ? dot : d.value.length); }, [d]);
  const bad = d.free ? '' : /[\\/:*?"<>|]/.test(v) ? 'A name can’t contain \\ / : * ? " < > |' : /[. ]$/.test(v) ? 'A name can’t end with a space or a full stop' : '';
  return <Modal label={d.title} close={close}><form onSubmit={(e) => { e.preventDefault(); if (v && !bad) { close(); void d.submit(v); } }}><h2>{d.title}</h2>
    <input ref={input} aria-label="Name" value={v} onChange={(e) => setV(e.target.value)} />{bad && <p className="bad" role="alert">{bad}</p>}
    <footer><button type="button" onClick={close}>Cancel</button><button className="primary" disabled={!v || !!bad}>{d.action}</button></footer></form></Modal>;
}
function Pick({ paths }: { paths: string[] }) {
  const cs = useStore((s) => s.collections).filter((c) => !c.rule); const close = () => useUi.setState({ dialog: null });
  return <Modal label="Add to collection" close={close}><h2>Add to collection</h2><p>{act.label(paths)} will be linked, not copied or moved.</p>
    <div className="choices"><button onClick={() => { close(); void act.addTo(null, paths); }}>Favorites</button>{cs.map((c) => <button key={c.id} onClick={() => { close(); void act.addTo(c.id, paths); }}>{c.name}<small>{c.count}</small></button>)}</div>
    <footer><button onClick={close}>Cancel</button><button className="primary" onClick={() => { close(); act.newCollection(null, paths); }}>New collection</button></footer></Modal>;
}
function Smart({ d }: { d: Extract<Dialog, { kind: 'smart' }> }) {
  const [name, setName] = useState(d.name); const [rule, setRule] = useState(d.rule); const [n, setN] = useState<number | null>(null); const close = () => useUi.setState({ dialog: null });
  useEffect(() => { let live = true; const t = setTimeout(() => { if (rule.trim()) api.search(rule).then((r) => { if (live) setN(r.length); }, () => { if (live) setN(null); }); else setN(null); }, 200); return () => { live = false; clearTimeout(t); }; }, [rule]);
  const save = async () => { const s = useStore.getState(); if (d.id === null) { const id = await api.createCollection(name, null, rule.trim()); await s.library(); s.go({ kind: 'collection', id }); } else { await api.updateCollection(d.id, name, rule.trim()); await s.library(); await s.reload(); } };
  return <Modal label="Smart collection" close={close}><form onSubmit={(e) => { e.preventDefault(); close(); void act.attempt(save()); }}><h2>{d.id === null ? 'New smart collection' : 'Edit smart collection'}</h2><p>It fills itself with everything that matches the rule.</p>
    <label>Name<input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label><label>Rule<input value={rule} spellCheck={false} placeholder="ext:pdf size:>1mb modified:week" onChange={(e) => setRule(e.target.value)} /></label>
    <p className="hint">Combine words with ext:pdf,docx · kind:image, video, audio, document, code, archive, app or folder · size:&gt;1gb · modified:today, week, month or year · in:downloads · -word to leave out.</p>
    <p role="status">{n === null ? ' ' : n >= 500 ? 'Matches 500 or more items' : `Matches ${n} item${n === 1 ? '' : 's'}`}</p>
    <footer><button type="button" onClick={close}>Cancel</button><button className="primary" disabled={!name.trim() || !rule.trim()}>Save</button></footer></form></Modal>;
}
function Confirm({ d }: { d: Extract<Dialog, { kind: 'confirm' }> }) {
  const close = () => useUi.setState({ dialog: null });
  return <Modal label={d.title} close={close}><h2>{d.title}</h2><p>{d.body}</p>{d.items.length > 1 && <ul>{d.items.slice(0, 6).map((n, i) => <li key={i}>{n}</li>)}{d.items.length > 6 && <li>and {d.items.length - 6} more</li>}</ul>}
    <footer><button data-first onClick={close}>Cancel</button>{d.choices.map((c) => <button key={c.label} className={c.danger ? 'danger' : 'primary'} onClick={() => { close(); c.run(); }}>{c.label}</button>)}</footer></Modal>;
}
function Menu({ m }: { m: { x: number; y: number; items: Entry[] } }) {
  const ref = useRef<HTMLDivElement>(null); const [pos, setPos] = useState({ left: m.x, top: m.y }); const close = () => useUi.setState({ menu: null });
  useLayoutEffect(() => { const b = ref.current!.getBoundingClientRect(); setPos({ left: Math.min(m.x, innerWidth - b.width - 8), top: Math.min(m.y, innerHeight - b.height - 8) }); ref.current!.querySelector('button')?.focus(); }, [m]);
  useEffect(() => { const k = () => close(); window.addEventListener('blur', k); window.addEventListener('resize', k); return () => { window.removeEventListener('blur', k); window.removeEventListener('resize', k); }; }, []);
  const one = m.items.length === 1 ? m.items[0]! : null; const place = act.here();
  type Item = [string, string, () => void] | null;
  const paths = m.items.map((i) => i.path); const place_ = useStore.getState().place; const gone = m.items.some((i) => i.missing); const refs = act.listed();
  const list: Item[] = gone ? [['Remove from list', 'Delete', () => void act.takeOut()], ...(one ? [['Locate…', '', () => act.open(one)] as Item] : [])] : m.items.length ? [
    ...(one ? [['Open', 'Enter', () => act.open(one)] as Item, ...(one.isDir ? [] : [['Preview', 'Space', () => useUi.setState({ preview: one })] as Item, ['Open with…', '', () => void act.attempt(api.openItem(one.path, 'openWith'))] as Item]), ...(place_.kind !== 'folder' ? [['Go to its folder', '', () => void act.goToFolder(one)] as Item] : []), ['Show in File Explorer', '', () => void act.attempt(api.reveal(one.path))] as Item, null] : []),
    ['Add to collection…', '', () => useUi.setState({ dialog: { kind: 'pick', paths } })], ...(refs ? [['Remove from this list', 'Delete', () => void act.takeOut()] as Item] : [['Add to Favorites', '', () => void act.addTo(null, paths)] as Item]),
    ...(one && category(one) === 'image' && (place || place_.kind === 'collection') ? [['Use as cover here', '', () => void act.chooseCover(false, one.path)] as Item] : []), null,
    ['Cut', 'Ctrl+X', () => act.copy(true)], ['Copy', 'Ctrl+C', () => act.copy(false)], ['Copy path', 'Ctrl+Shift+C', act.copyPath], null,
    ...(one ? [['Rename', 'F2', act.rename] as Item] : []), ['Move to Recycle Bin', refs ? '' : 'Delete', () => act.recycle()], ['Delete permanently', 'Shift+Delete', () => act.remove(true)],
    ...(one ? [null, ['Properties', 'Alt+Enter', () => void act.attempt(api.openItem(one.path, 'properties'))] as Item] : []),
  ] : [...(place ? [['New folder', 'Ctrl+Shift+N', act.newFolder] as Item, ['Paste', 'Ctrl+V', () => void act.paste()] as Item] : []), ['Refresh', 'F5', () => void useStore.getState().reload()], ...(place ? [null, ['Properties', '', () => void act.attempt(api.openItem(place, 'properties'))] as Item] : [])];
  const move = (e: React.KeyboardEvent) => { const b = [...ref.current!.querySelectorAll('button')]; const i = b.indexOf(document.activeElement as HTMLButtonElement); if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); b[(i + (e.key === 'ArrowDown' ? 1 : -1) + b.length) % b.length]?.focus(); } if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); close(); } e.stopPropagation(); };
  return <div className="veil" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }} onContextMenu={(e) => { e.preventDefault(); close(); }}><div className="menu" role="menu" ref={ref} style={pos} onKeyDown={move}>
    {list.map((i, n) => (i ? <button role="menuitem" key={n} onClick={() => { close(); i[2](); }}><span>{i[0]}</span><kbd>{i[1]}</kbd></button> : <hr key={n} />))}</div></div>;
}
function TextPreview({ e }: { e: Entry }) {
  const [t, setT] = useState<[string, boolean] | null | undefined>(); useEffect(() => { let live = true; api.readText(e.path).then((v) => { if (live) setT(v); }, () => { if (live) setT(null); }); return () => { live = false; }; }, [e.path]);
  return t === undefined ? <p className="hint">Reading…</p> : t === null ? <NoPreview e={e} /> : <pre tabIndex={0}>{t[0]}{t[1] && '\n\n— Preview ends here. Open the file to see the rest. —'}</pre>;
}
const NoPreview = ({ e }: { e: Entry }) => <div className="nopreview"><div><Cover {...e} size={72} pixels={512} /></div><p>There’s no built-in preview for this type.</p></div>;
function Preview({ e }: { e: Entry }) {
  const close = () => useUi.setState({ preview: null }); const c = category(e); const [allow, setAllow] = useState(!e.cloudOnly); const src = convertFileSrc(e.path);
  useEffect(() => setAllow(!e.cloudOnly), [e]);
  const web = /^(jpe?g|png|gif|webp|bmp|svg|ico|avif)$/; const text = c === 'code' || /^(txt|md|csv|log|ini|cfg|conf|rtf|bat|cmd|gitignore)$/.test(e.ext) || (!e.ext && e.size < 1e6);
  const step = (d: number) => { const s = useStore.getState(); const files = s.entries.filter((x) => !x.isDir && (s.showHidden || !x.hidden)); const n = files[files.findIndex((x) => x.path === e.path) + d]; if (n) { s.set({ selected: new Set([n.path]) }); useUi.setState({ preview: n }); } };
  return <Modal label={`Preview of ${e.name}`} close={close} wide><div className="previewHead" onKeyDown={(k) => { if (k.key === 'ArrowRight' || k.key === 'ArrowLeft') { k.preventDefault(); step(k.key === 'ArrowRight' ? 1 : -1); } k.stopPropagation(); }}><h2>{e.name}</h2><small>{formatSize(e.size)}</small><button onClick={() => step(-1)}>Previous</button><button onClick={() => step(1)}>Next</button><button onClick={() => act.open(e)}>Open</button><button data-first onClick={close}>Close</button></div>
    <div className="stage">{!allow ? <div className="nopreview"><p>This file is online only. Previewing it will download it.</p><button className="primary" onClick={() => setAllow(true)}>Download and preview</button></div>
      : web.test(e.ext) ? <img src={src} alt={e.name} /> : c === 'image' ? <img src={api.thumbUrl(e, 1024)} alt={e.name} /> : c === 'video' ? <video key={src} src={src} controls /> : c === 'audio' ? <audio key={src} src={src} controls /> : e.ext === 'pdf' ? <iframe title={e.name} src={src} /> : text ? <TextPreview e={e} /> : <NoPreview e={e} />}</div></Modal>;
}
export function Overlays() {
  const { dialog, menu, preview, busy, toast } = useUi();
  return <>{menu && <Menu m={menu} />}{preview && <Preview e={preview} />}{dialog?.kind === 'name' && <NameDialog d={dialog} />}{dialog?.kind === 'pick' && <Pick paths={dialog.paths} />}{dialog?.kind === 'smart' && <Smart d={dialog} />}{dialog?.kind === 'confirm' && <Confirm d={dialog} />}
    <div className="status" role="status" aria-live="polite">{busy ? <div className="bar"><i />{busy}</div> : toast && <div className={`bar ${toast.bad ? 'bad' : ''}`}>{toast.text}</div>}</div></>;
}
