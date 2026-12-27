import { create } from 'zustand';
import * as api from './api';
import type { Entry } from './api';
import { baseName } from './model';
import { useStore } from './store';
export type Dialog =
  | { kind: 'pick'; paths: string[] } | { kind: 'smart'; id: number | null; name: string; rule: string }
  | { kind: 'name'; title: string; value: string; action: string; free?: boolean; submit: (name: string) => Promise<boolean> }
  | { kind: 'confirm'; title: string; body: string; items: string[]; choices: { label: string; danger?: boolean; run: () => void }[] };
interface Ui { dialog: Dialog | null; menu: { x: number; y: number; items: Entry[] } | null; preview: Entry | null; busy: string | null; toast: { text: string; bad: boolean } | null; dropTarget: string | null }
export const useUi = create<Ui>(() => ({ dialog: null, menu: null, preview: null, busy: null, toast: null, dropTarget: null }));
let timer = 0;
export function toast(text: string, bad = false) { useUi.setState({ toast: { text, bad } }); clearTimeout(timer); timer = window.setTimeout(() => useUi.setState({ toast: null }), bad ? 8000 : 3500); }
export const attempt = (p: Promise<unknown>) => p.catch((e) => toast(typeof e === 'string' ? e : api.toFsError(e).message, true));
const count = (n: number) => `${n} item${n === 1 ? '' : 's'}`;
export const label = (paths: string[]) => (paths.length === 1 ? `“${baseName(paths[0]!)}”` : count(paths.length));

export async function run(op: api.FileOp, doing: string, done: string): Promise<boolean> {
  if (useUi.getState().busy) { toast('Wait for the current file operation to finish.', true); return false; }
  useUi.setState({ busy: doing });
  try { const r = await api.fileOp(op); toast(r === 'done' ? done : 'Cancelled. Anything already finished stays as it is.'); return r === 'done'; }
  catch (e) { toast(String(e), true); return false; }
  finally { useUi.setState({ busy: null }); void useStore.getState().reload(); }
}
export const here = () => { const p = useStore.getState().place; return p.kind === 'folder' ? p.path : null; };
export const selection = () => { const s = useStore.getState(); return s.entries.filter((e) => s.selected.has(e.path)); };
export const open = (e: Entry) => (e.missing ? lost(e) : e.isDir ? useStore.getState().go({ kind: 'folder', path: e.path }) : void attempt(api.openItem(e.path, 'open')));
export function copy(cut: boolean) { const p = selection().map((e) => e.path); if (p.length) void attempt(api.clipboardWrite(p, cut).then(() => toast(`${label(p)} ready to ${cut ? 'move' : 'copy'}. Paste where you want it.`))); }
export async function paste() {
  const dest = here(); if (!dest) return;
  try { const [paths, cut] = await api.clipboardRead(); if (!paths.length) return toast('There are no files on the clipboard.');
    await run({ kind: cut ? 'move' : 'copy', paths, dest }, `${cut ? 'Moving' : 'Copying'} ${label(paths)}…`, `${cut ? 'Moved' : 'Copied'} ${label(paths)}`); } catch (e) { toast(String(e), true); }
}
export function remove(forever: boolean) {
  // In a collection, Delete takes items off the list and leaves the files alone.
  if (!forever && listed()) return void takeOut();
  bin(forever);
}
export const recycle = () => bin(false);
function bin(forever: boolean) {
  const paths = selection().map((e) => e.path); if (!paths.length) return;
  useUi.setState({ dialog: { kind: 'confirm', items: paths.map(baseName), title: forever ? `Permanently delete ${label(paths)}?` : `Move ${label(paths)} to the Recycle Bin?`,
    body: forever ? 'This can’t be undone.' : 'You can restore from the Recycle Bin.',
    choices: [{ label: forever ? 'Delete permanently' : 'Move to Recycle Bin', danger: forever, run: () => void run({ kind: forever ? 'deleteForever' : 'recycle', paths }, `Removing ${label(paths)}…`, forever ? `Deleted ${label(paths)}` : `Moved ${label(paths)} to the Recycle Bin`) }] } });
}
export function drop(paths: string[], dest: string) {
  const parent = (p: string) => p.slice(0, p.lastIndexOf('\\')).toLowerCase(); const to = dest.replace(/\\$/, '').toLowerCase();
  const move = paths.filter((p) => parent(p) !== to && p.toLowerCase() !== to); if (!move.length) return;
  const go = (kind: 'copy' | 'move') => () => void run({ kind, paths: move, dest }, `${kind === 'copy' ? 'Copying' : 'Moving'} ${label(move)}…`, `${kind === 'copy' ? 'Copied' : 'Moved'} ${label(move)} to ${baseName(dest)}`);
  useUi.setState({ dialog: { kind: 'confirm', title: `Add ${label(move)} to ${baseName(dest)}?`, body: dest, items: move.map(baseName), choices: [{ label: 'Copy here', run: go('copy') }, { label: 'Move here', run: go('move') }] } });
}
export function rename() { const e = selection()[0]; if (e && selection().length === 1) useUi.setState({ dialog: { kind: 'name', title: 'Rename', value: e.name, action: 'Rename', submit: async (name) => name === e.name || run({ kind: 'rename', path: e.path, name }, 'Renaming…', `Renamed to ${name}`) } }); }
export function newFolder() { const parent = here(); if (parent) useUi.setState({ dialog: { kind: 'name', title: 'New folder', value: 'New folder', action: 'Create', submit: (name) => run({ kind: 'newFolder', parent, name }, 'Creating folder…', `Created ${name}`) } }); }
export const copyPath = () => { const p = selection().map((e) => e.path); if (p.length) void attempt(navigator.clipboard.writeText(p.join('\r\n')).then(() => toast('Path copied'))); };

/** True where items are references: favorites and hand-made collections. */
export const listed = () => { const s = useStore.getState(); return s.place.kind === 'favorites' || (s.place.kind === 'collection' && !currentCollection()?.rule); };
export const currentCollection = () => { const s = useStore.getState(); const p = s.place; return p.kind === 'collection' ? s.collections.find((c) => c.id === p.id) : undefined; };
const refresh = async () => { await useStore.getState().library(); await useStore.getState().reload(); };
export async function takeOut() {
  const s = selection(); const keys = s.flatMap((e) => (e.key ? [e.key] : [])); if (!keys.length) return;
  await attempt(api.removeItems(keys).then(refresh).then(() => toast(`Removed ${label(s.map((e) => e.path))} from this list. The files weren’t changed.`)));
}
export async function addTo(collection: number | null, paths: string[]) {
  const name = collection === null ? 'Favorites' : (useStore.getState().collections.find((c) => c.id === collection)?.name ?? 'collection');
  await attempt(api.addItems(collection, paths).then(async (n) => { toast(n ? `Added ${n === paths.length ? label(paths) : count(n)} to ${name}` : `Already in ${name}`); await refresh(); }));
}
export function newCollection(parent: number | null, paths: string[] = []) {
  useUi.setState({ dialog: { kind: 'name', free: true, title: 'New collection', value: '', action: 'Create', submit: async (name) => { await attempt(api.createCollection(name, parent, null).then(async (id) => { await useStore.getState().library(); if (paths.length) await addTo(id, paths); if (!paths.length) useStore.getState().go({ kind: 'collection', id }); })); return true; } } });
}
export const renameCollection = (c: api.Collection) => useUi.setState({ dialog: { kind: 'name', free: true, title: 'Rename collection', value: c.name, action: 'Rename', submit: async (name) => { await attempt(api.updateCollection(c.id, name, null).then(refresh)); return true; } } });
export const deleteCollection = (c: api.Collection) => useUi.setState({ dialog: { kind: 'confirm', title: `Delete the collection “${c.name}”?`, body: 'Your files stay where they are. Collections inside it are deleted too.', items: [], choices: [{ label: 'Delete collection', danger: true, run: () => void attempt(api.deleteCollection(c.id).then(async () => { await useStore.getState().library(); useStore.getState().go({ kind: 'home' }); })) }] } });
export async function chooseCover(reset = false, image?: string) {
  const p = useStore.getState().place; const t = p.kind === 'folder' ? { folder: p.path } : p.kind === 'collection' ? { collection: p.id } : null; if (!t) return;
  await attempt((async () => { const i = reset ? null : (image ?? (await api.pickFile(true))); if (i || reset) { await api.setCover(t, i); await useStore.getState().library(); } })());
}
function lost(e: Entry) {
  useUi.setState({ dialog: { kind: 'confirm', title: `“${e.name}” can’t be found`, body: `Last seen at ${e.path}. It may have been deleted, or its drive may be disconnected.`, items: [], choices: [
    { label: 'Remove from list', run: () => void attempt(api.removeItems([e.key!]).then(refresh)) },
    { label: 'Locate…', run: () => void attempt((async () => { const f = await api.pickFile(false); const p = useStore.getState().place; if (f) { await api.addItems(p.kind === 'collection' ? p.id : null, [f]); await api.removeItems([e.key!]); await refresh(); } })()) }] } });
}
export async function goToFolder(e: Entry) {
  const at = e.path.lastIndexOf('\\'); const parent = e.path.slice(0, at); const s = useStore.getState(); s.go({ kind: 'folder', path: parent.length === 2 ? `${parent}\\` : parent });
  const off = useStore.subscribe((n) => { if (n.entries.some((x) => x.path === e.path)) { off(); useStore.setState({ selected: new Set([e.path]), anchor: e.path }); } }); setTimeout(off, 5000);
}
