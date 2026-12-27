import { invoke } from '@tauri-apps/api/core';
export interface Entry { name: string; path: string; isDir: boolean; ext: string; size: number; modified: number; created: number; accessed: number; hidden: boolean; link: boolean; cloudOnly: boolean;
  /** Present in collections, favorites and recents. */ key?: number; missing?: boolean; at?: number; count?: number }
export interface Collection { id: number; name: string; parent: number | null; rule: string | null; cover: string | null; count: number }
export interface IndexStatus { working: boolean; firstRun: boolean; items: number; folder: string; finished: number }
export interface Insights { files: number; bytes: number; types: [string, number, number][]; largestFiles: Entry[]; largestFolders: [string, number, number][] }
export interface Duplicates { size: number; files: Entry[] }
export interface KnownFolder { id: string; path: string }
export interface Volume { root: string; label: string; fileSystem: string; kind: string; total: number; free: number; ready: boolean }
export interface FsError { kind: 'notFound' | 'accessDenied' | 'notReady' | 'invalidPath' | 'other'; message: string }
export const listDir = (path: string) => invoke<Entry[]>('list_dir', { path });
export const knownFolders = () => invoke<KnownFolder[]>('known_folders');
export const volumes = () => invoke<Volume[]>('volumes');
export const toFsError = (e: unknown): FsError =>
  e && typeof e === 'object' && 'kind' in e ? (e as FsError) : { kind: 'other', message: String(e) };
export type FileOp =
  | { kind: 'copy' | 'move'; paths: string[]; dest: string } | { kind: 'rename'; path: string; name: string }
  | { kind: 'newFolder'; parent: string; name: string } | { kind: 'recycle' | 'deleteForever'; paths: string[] };
export const fileOp = (op: FileOp) => invoke<'done' | 'cancelled'>('file_op', { op });
export const openItem = (path: string, how: 'open' | 'openWith' | 'properties') => invoke<void>('open_item', { path, how });
export const reveal = (path: string) => invoke<void>('reveal', { path });
export const clipboardWrite = (paths: string[], cut: boolean) => invoke<void>('clipboard_write', { paths, cut });
export const clipboardRead = () => invoke<[string[], boolean]>('clipboard_read');
export const dragOut = (paths: string[]) => invoke<void>('drag_out', { paths });
export const watch = (path: string | null) => invoke<void>('watch', { path });
export const coverImages = (path: string) => invoke<Entry[]>('cover_images', { path });
export const readText = (path: string) => invoke<[string, boolean] | null>('read_text', { path });
export const thumbUrl = (e: Pick<Entry, 'path' | 'modified' | 'cloudOnly'>, size: number, icon = false) =>
  `http://thumb.localhost/${encodeURIComponent(e.path)}?s=${size}&v=${e.modified}${icon ? '&icon=1' : ''}${e.cloudOnly ? '&cached=1' : ''}`;
export const search = (query: string) => invoke<Entry[]>('search', { query });
export const indexStatus = () => invoke<IndexStatus>('index_status');
export const rebuildIndex = () => invoke<void>('rebuild_index');
export const insights = (root: string) => invoke<Insights>('storage_insights', { root });
export const findDuplicates = (root: string, min: number) => invoke<Duplicates[]>('find_duplicates', { root, min });
export const stopDuplicates = () => invoke<void>('stop_duplicates');
export const collections = () => invoke<Collection[]>('collections');
export const createCollection = (name: string, parent: number | null, rule: string | null) => invoke<number>('create_collection', { name, parent, rule });
export const updateCollection = (id: number, name: string, rule: string | null) => invoke<void>('update_collection', { id, name, rule });
export const deleteCollection = (id: number) => invoke<void>('delete_collection', { id });
export const addItems = (collection: number | null, paths: string[]) => invoke<number>('add_items', { collection, paths });
export const removeItems = (keys: number[]) => invoke<void>('remove_items', { keys });
export const items = (collection: number | null) => invoke<Entry[]>('items', { collection });
export const activity = (frequent: boolean, limit: number) => invoke<Entry[]>('activity', { frequent, limit });
export const clearActivity = () => invoke<void>('clear_activity');
export const covers = () => invoke<[string, string][]>('covers');
export const setCover = (t: { collection?: number; folder?: string }, image: string | null) => invoke<void>('set_cover', { collection: t.collection ?? null, folder: t.folder ?? null, image });
export const pickFile = (images: boolean) => invoke<string | null>('pick_file', { images });
