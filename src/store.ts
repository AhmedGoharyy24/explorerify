import { create } from 'zustand';
import * as api from './api';
import { select, type SortKey, type View } from './model';
export type Place = { kind: 'home' } | { kind: 'drives' } | { kind: 'recent' } | { kind: 'favorites' } | { kind: 'storage' }
  | { kind: 'folder'; path: string } | { kind: 'collection'; id: number } | { kind: 'search'; query: string };
interface Prefs { view: View; sort: SortKey; desc: boolean }
const read = <T,>(k: string, d: T): T => { try { return JSON.parse(localStorage.getItem(k) ?? 'null') ?? d; } catch { return d; } };
const write = (k: string, v: unknown) => localStorage.setItem(k, JSON.stringify(v));
export const placeKey = (p: Place) => (p.kind === 'folder' ? p.path.toLowerCase() : p.kind === 'collection' ? `collection:${p.id}` : p.kind);
const prefsFor = (p: Place): Prefs => read<Record<string, Prefs>>('viewPrefs', {})[placeKey(p)]
  ?? (p.kind === 'folder' ? { view: 'grid', sort: 'name', desc: false } : { view: p.kind === 'search' || p.kind === 'recent' ? 'list' : 'grid', sort: 'order', desc: false });
export const isListing = (p: Place) => ['folder', 'collection', 'search', 'recent', 'favorites'].includes(p.kind);
interface State {
  history: Place[]; at: number; place: Place; entries: api.Entry[]; loading: boolean; error: api.FsError | null; prefs: Prefs; filter: string;
  selected: Set<string>; anchor: string | null; folders: api.KnownFolder[]; volumes: api.Volume[]; collections: api.Collection[]; covers: Map<string, string>; index: api.IndexStatus | null;
  sidebar: number; details: boolean; showHidden: boolean;
  init(): Promise<void>; go(p: Place): void; step(d: -1 | 1): void; search(q: string): void; reload(): Promise<void>; library(): Promise<void>; setPrefs(p: Partial<Prefs>): void;
  click(order: string[], path: string, m: { ctrl: boolean; shift: boolean }): void; set(p: Partial<Pick<State, 'filter' | 'selected' | 'sidebar' | 'details' | 'showHidden'>>): void;
}
let request = 0;
const load = async (p: Place, cs: api.Collection[]): Promise<api.Entry[]> => {
  switch (p.kind) {
    case 'folder': return api.listDir(p.path);
    case 'search': return api.search(p.query);
    case 'recent': return api.activity(false, 200);
    case 'favorites': return api.items(null);
    case 'collection': { const c = cs.find((x) => x.id === p.id); return c?.rule ? api.search(c.rule) : api.items(p.id); }
    default: return [];
  }
};
export const useStore = create<State>((set, get) => {
  const enter = (place: Place, history: Place[], at: number) => {
    set({ place, history, at, entries: [], selected: new Set(), anchor: null, filter: '', error: null, prefs: prefsFor(place) });
    void get().reload();
  };
  return {
    history: [{ kind: 'home' }], at: 0, place: { kind: 'home' }, entries: [], loading: false, error: null, prefs: prefsFor({ kind: 'home' }), filter: '',
    selected: new Set(), anchor: null, folders: [], volumes: [], collections: [], covers: new Map(), index: null, sidebar: read('sidebar', 248), details: read('details', true), showHidden: read('showHidden', false),
    async init() {
      try { const [folders, volumes, index] = await Promise.all([api.knownFolders(), api.volumes(), api.indexStatus()]); set({ folders, volumes, index }); await get().library(); }
      catch (e) { set({ error: api.toFsError(e) }); }
    },
    async library() { const [collections, covers] = await Promise.all([api.collections(), api.covers()]); set({ collections, covers: new Map(covers.map(([p, i]) => [p.toLowerCase(), i])) }); },
    go(p) { const { history, at } = get(); enter(p, [...history.slice(0, at + 1), p], at + 1); },
    step(d) { const { history, at } = get(); const p = history[at + d]; if (p) enter(p, history, at + d); },
    search(query) { const { place, history, at } = get(); const p: Place = { kind: 'search', query }; if (place.kind === 'search') { set({ place: p, history: [...history.slice(0, at), p], selected: new Set(), anchor: null }); void get().reload(); } else get().go(p); },
    async reload() {
      const { place } = get(); const id = ++request; // a slow folder must not overwrite a newer one
      if (!isListing(place)) { set({ loading: false }); try { const volumes = await api.volumes(); if (id === request) set({ volumes }); } catch { /* keep last known drives */ } return; }
      set({ loading: !get().entries.length });
      try {
        const entries = await load(place, get().collections); if (id !== request) return;
        const live = new Set(entries.map((e) => e.path)); set({ entries, error: null, loading: false, selected: new Set([...get().selected].filter((p) => live.has(p))) });
      } catch (e) { if (id === request) set({ entries: [], error: api.toFsError(e), loading: false }); }
    },
    setPrefs(p) { const prefs = { ...get().prefs, ...p }; set({ prefs }); write('viewPrefs', { ...read('viewPrefs', {}), [placeKey(get().place)]: prefs }); },
    click(order, path, m) { const s = get(); set(select(order, s.selected, s.anchor, path, m)); },
    set(p) { set(p); for (const k of ['sidebar', 'details', 'showHidden'] as const) if (k in p) write(k, p[k]); },
  };
});
