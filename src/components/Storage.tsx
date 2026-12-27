import { listen } from '@tauri-apps/api/event';
import { useEffect, useRef, useState } from 'react';
import * as api from '../api';
import type { Duplicates, Entry, Insights } from '../api';
import * as act from '../actions';
import { baseName, category, formatSize, type Category } from '../model';
import { useStore } from '../store';
// Eight hues separated in lightness as well as colour; every bar also carries its name and size.
const colors: Record<Exclude<Category, 'folder'>, string> = { video: '#f2a93b', image: '#5aa9e6', audio: '#c98bdb', document: '#7cc48d', code: '#e07a5f', archive: '#d9cf6b', app: '#8f9bd9', other: '#8a8178' };
const names: Record<string, string> = { video: 'Videos', image: 'Images', audio: 'Audio', document: 'Documents', code: 'Code', archive: 'Archives', app: 'Programs and libraries', other: 'Everything else' };
export function Storage() {
  const { volumes, go, index } = useStore(); const drives = volumes.filter((v) => v.ready && v.kind === 'fixed'); const [root, setRoot] = useState(''); const v = drives.find((d) => d.root === root) ?? drives[0];
  const [data, setData] = useState<Insights | null>(null); const [error, setError] = useState(''); const [dup, setDup] = useState<Duplicates[] | null>(null); const [progress, setProgress] = useState<[number, number] | null>(null); const run = useRef(0);
  const drive = v?.root; const finished = index?.finished;
  useEffect(() => { if (!drive) return; let live = true; setData(null); setError(''); api.insights(drive).then((d) => { if (live) setData(d); }, (e) => { if (live) setError(String(e)); }); return () => { live = false; }; }, [drive, finished]);
  useEffect(() => { setDup(null); setProgress(null); return () => { run.current++; void api.stopDuplicates(); }; }, [drive]);
  useEffect(() => { const off = listen<[number, number]>('duplicates-progress', (e) => setProgress((p) => (p ? e.payload : p))); return () => { void off.then((f) => f()); }; }, []);
  if (!v) return <div className="scroll pad"><h1>Storage insights</h1></div>;
  const used = v.total - v.free; const by = new Map<string, number>(); for (const [ext, size] of data?.types ?? []) { const c = category({ isDir: false, ext }); by.set(c, (by.get(c) ?? 0) + size); }
  const kinds = [...by].filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]); const bytes = data?.bytes ?? 0; const top = data?.largestFolders[0]?.[1] || 1; const topFile = data?.largestFiles[0]?.size || 1;
  const find = async () => { const id = ++run.current; setDup(null); setProgress([0, 0]); try { const d = await api.findDuplicates(v.root, 1 << 20); if (id === run.current) setDup(d); } catch (e) { if (id === run.current && e !== 'Cancelled') act.toast(String(e), true); } finally { if (id === run.current) setProgress(null); } };
  const wasted = dup?.reduce((n, d) => n + d.size * (d.files.length - 1), 0) ?? 0;
  const line = (key: string, name: string, path: string, size: number, max: number, onClick: () => void) => <button key={key} className="line" title={path} onClick={onClick}><i style={{ width: `${Math.max(1, (size / max) * 100)}%` }} /><span><b>{name}</b><small>{path}</small></span><em>{formatSize(size)}</em></button>;
  return <div className="scroll pad"><div className="titleRow"><h1>Storage insights</h1><label>Drive <select value={v.root} onChange={(e) => setRoot(e.target.value)}>{drives.map((d) => <option key={d.root} value={d.root}>{d.label || 'Local Disk'} ({baseName(d.root)})</option>)}</select></label></div>
    <div className="totals"><div><b>{formatSize(used)}</b><small>used</small></div><div><b>{formatSize(v.free)}</b><small>free</small></div><div><b>{formatSize(v.total)}</b><small>total</small></div></div>
    <div className="meter tall" role="img" aria-label={`${Math.round((used / v.total) * 100)} percent used`}><i style={{ width: `${(used / v.total) * 100}%` }} /></div>
    {error ? <div className="empty" role="alert"><h2>Storage figures aren’t available</h2><p>{error}</p></div> : !data ? <p className="hint">Adding up files…</p> : <>
      <h2>What’s using the space</h2><p className="hint">{data.files.toLocaleString()} indexed files, {formatSize(bytes)}. The Windows folder and protected folders aren’t included{index?.working ? ', and the index is still updating' : ''}.</p>
      <div className="split" role="img" aria-label={kinds.map(([k, s]) => `${names[k]} ${formatSize(s)}`).join(', ')}>{kinds.map(([k, s]) => <i key={k} title={`${names[k]}: ${formatSize(s)}`} style={{ flexGrow: s, background: colors[k as keyof typeof colors] }} />)}</div>
      <ul className="legend">{kinds.map(([k, s]) => <li key={k}><i style={{ background: colors[k as keyof typeof colors] }} />{names[k]}<b>{formatSize(s)}</b></li>)}</ul>
      <div className="columns2"><section><h2>Largest folders</h2>{data.largestFolders.slice(0, 12).map(([p, s]) => line(p, baseName(p), p, s, top, () => go({ kind: 'folder', path: p })))}</section>
        <section><h2>Largest files</h2>{data.largestFiles.slice(0, 12).map((e: Entry) => line(e.path, e.name, e.path, e.size, topFile, () => void act.goToFolder(e)))}</section></div>
      <h2>Duplicate files</h2><p className="hint">Compares the contents of files over 1 MB on this drive. Nothing is changed, and online-only files are skipped.</p>
      {progress ? <p role="status" className="act"><span>{progress[1] ? `Checked ${progress[0].toLocaleString()} of ${progress[1].toLocaleString()} possible matches` : 'Looking for files of the same size…'}</span><button onClick={() => void api.stopDuplicates()}>Stop</button></p> : <div className="act"><button className="primary" onClick={() => void find()}>{dup ? 'Check again' : 'Find duplicates'}</button></div>}
      {dup && (dup.length ? <><p className="found">{dup.length} sets of duplicates. The extra copies use {formatSize(wasted)}.</p>{dup.slice(0, 100).map((d) => <div className="dup" key={d.files[0]!.path}><b>{d.files[0]!.name}</b><small>{d.files.length} copies, {formatSize(d.size)} each</small>{d.files.map((f) => <button key={f.path} title="Go to its folder" onClick={() => void act.goToFolder(f)}>{f.path}</button>)}</div>)}{dup.length > 100 && <p className="hint">Showing the 100 sets that use the most space.</p>}</> : <p className="found">No duplicates over 1 MB on this drive.</p>)}</>}
  </div>;
}
