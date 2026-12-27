# Architecture

```mermaid
flowchart TB
  UI["Interface<br/>React + TypeScript in WebView2"]
  APP["src-tauri<br/>commands, events, thumbnail protocol"]
  FS["fs-core<br/>folders, drives, file identity"]
  SH["shell-ops<br/>file operations, clipboard, thumbnails"]
  LIB["library<br/>index, search, collections, insights"]
  DB[("SQLite<br/>index.db + library.db")]
  WIN["Windows APIs"]
  UI <--> APP
  APP --> FS & SH & LIB
  LIB --> FS & DB
  FS & SH --> WIN
```

The interface changes files only through named commands, and paths are checked before Windows is asked to change anything. For previews, it can also read local files directly through Tauri's asset protocol.

## Why Tauri and Rust

Most of this app is Windows API work: shell operations, thumbnails, drive information and file identity. Rust calls those directly. Tauri uses the WebView2 runtime already on Windows, so the installer is about 3 MB.

## Reading folders

`FindFirstFileExW` returns names, sizes and dates together, so no file is opened to list a folder. Long paths work. Access-denied, missing and not-ready folders are separate errors, so the interface can explain each one.

The open folder is watched for changes, and bursts of changes become one refresh.

## Changing files

Every change goes through `crates/shell-ops/src/ops.rs`, which drives `IFileOperation`, the engine behind File Explorer. Windows shows its own conflict, permission and progress dialogs. Requests to change a whole drive, use relative paths or move a folder inside itself are refused first.

## Index and search

- **First run:** user folders, then each fixed drive. Rows are loaded in bulk and the lookup tables are built at the end.
- **While running:** drive change notices update only the folders affected. If notices are lost, the drive is compared again.
- **At startup:** a low-priority pass picks up changes made while the app was closed.
- **Searching:** a trigram index answers terms of three or more characters. Results rank by exact name, prefix, word start, then date.
- **Skipped:** the Windows folder, Recycle Bin, recovery data and antivirus sandboxes. A sandbox can repeat a user profile many times over.

The index is a cache in its own file. Rebuilding it can't affect collections.

## Collections

A collection stores each item's path with its volume serial and NTFS file ID. If the path stops working, the ID finds the file elsewhere on the same drive and the new path is saved. If both fail, the item is shown as missing and can be located or removed. It is never dropped silently.

A smart collection stores a search rule, using the same language as the search box.

## Duplicates

Files are grouped by size, then by a hash of the first 64 KB, then by a hash of the whole content. Hard links count as one file. Results are only a report.

## Memory

Lists draw only visible rows. The database cache shrinks once the first index is complete, and thumbnails come from the Windows cache at the size needed.
