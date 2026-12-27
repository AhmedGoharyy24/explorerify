<div align="center">

<img src="src-tauri/icons/128x128.png" width="88" alt="">

# Explorerify

**A fast, local-only Windows file manager that feels like a music library.**

Collections, instant search, folder covers and storage insights.

[Features](#features) · [Build and run](#build-and-run) · [Search rules](#search-rules) · [Shortcuts](#keyboard-shortcuts) · [Docs](#documentation)

</div>

![A folder page with a cover made from its pictures](docs/images/folder.png)

Explorerify works on your real files. Everything runs on your computer: no account, no server, no telemetry.

## Features

- **Folder pages** with covers made from the pictures inside, or one you choose.
- **Collections** that link to files and folders without copying or moving them. A file renamed or moved on the same drive is still found.
- **Smart collections** that fill themselves from a rule, such as files over 1 GB or PDFs changed this week.
- **Search as you type** across file and folder names on your internal drives.
- **Previews** of images, video, audio, PDF and text.
- **File operations** through the same Windows engine File Explorer uses, with the Recycle Bin and Windows' own name-clash prompts.
- **Storage insights**: largest files and folders, space by type, and duplicates found by comparing contents.
- Recent files, favorites, drag and drop, multi-selection, four view sizes and keyboard shortcuts.

| Collections | Search |
|---|---|
| ![A collection page](docs/images/collection.png) | ![Search results](docs/images/search.png) |

## Build and run

You need Windows 10 or 11 and:

- [Node.js](https://nodejs.org) 24 or later
- [Rust](https://rustup.rs) (stable, MSVC toolchain)
- [Microsoft C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) with the "Desktop development with C++" workload
- [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/), which Windows 11 already includes

```powershell
git clone https://github.com/AhmedGoharyy24/explorerify.git
cd explorerify
npm install
npm run tauri dev
```

To build the installer:

```powershell
npm run tauri build
```

It is saved in `target\release\bundle\nsis`. It installs for the current user and needs no administrator rights. It isn't code-signed, so Windows or your antivirus may check it or show a warning the first time.

## Search rules

Use these in the search box and in smart collections. They can be combined.

| Rule | Finds |
|---|---|
| `tax report` | Names containing both words |
| `"tax report"` | Names containing the exact phrase |
| `ext:pdf,docx` | These extensions |
| `kind:image` | Also `video`, `audio`, `document`, `code`, `archive`, `app`, `folder`, `file` |
| `size:>1gb` `size:<5mb` | Larger or smaller files |
| `modified:week` | Also `today`, `month`, `year`, or a number of days |
| `in:downloads` | Items whose folder path contains this |
| `-draft` | Leaves out names containing this |

## Keyboard shortcuts

| Keys | Action |
|---|---|
| `Ctrl+K` | Search |
| `Ctrl+L` | Type a folder path |
| `Alt+←` `Alt+→` `Alt+↑` | Back, forward, up |
| `Enter` · `Space` | Open · Preview |
| `Ctrl+C` `Ctrl+X` `Ctrl+V` | Copy, cut, paste |
| `Ctrl+Shift+N` · `F2` | New folder · Rename |
| `Delete` | Move to the Recycle Bin. In a collection it only removes the link |
| `Shift+Delete` | Delete permanently |
| `Alt+Enter` · `F5` | Properties · Refresh |

## File safety

- Deleting always asks first, and `Enter` on that question cancels.
- Nothing is overwritten without a choice.
- The app runs without administrator rights and shows protected folders as unavailable.
- Online-only cloud files aren't opened for thumbnails, covers or duplicate checks.

## Your data

Everything is in `%LOCALAPPDATA%\local.explorerify.app`:

| File | Holds |
|---|---|
| `library.db` | Collections, favorites, history and chosen covers |
| `index.db` | The search index. Safe to delete; it is rebuilt |

## Limits

- Search covers names, types, sizes and dates, not text inside files.
- The Windows folder isn't indexed, so storage figures leave it out.
- Removable and network drives can be browsed but aren't indexed.
- Recent files and "Opened most" count only what is opened in Explorerify.

## Documentation

- [Architecture](docs/architecture.md): how the app is put together, and why
- [Development](docs/development.md): project layout, tests and checks

## License

[MIT](LICENSE). Explorerify is an independent project and isn't affiliated with or endorsed by Microsoft or Spotify.
