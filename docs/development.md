# Development

## Layout

| Folder | Holds |
|---|---|
| `src` | Interface: components, state and styles |
| `src-tauri` | Window, commands, permissions and packaging |
| `crates/fs-core` | Reading folders, drives and file identity |
| `crates/shell-ops` | File operations, clipboard and thumbnails |
| `crates/library` | Index, search, collections and storage insights |
| `scripts` | Checks that drive the real app |

## Tests

```powershell
cargo test --workspace
npm test
npx tsc --noEmit
```

The Rust tests change files only inside temporary folders they create.

## Checks on the running app

These start the real app with a temporary database and browser profile, so they don't touch your library or settings.

```powershell
npm run tauri build -- --no-bundle
$app = "target\release\explorerify.exe"
node scripts\check-ui.mjs $app out        # browsing, views, selection
node scripts\check-files.mjs $app out     # create, rename, delete, preview
node scripts\check-library.mjs $app out   # search, collections, insights
node scripts\measure.mjs $app             # speed and memory on real drives, read-only
```

`check-files` sends one small file of its own to the Recycle Bin, then removes it. It tests copy and paste only when it can restore your clipboard afterwards.

`scripts\check-install.ps1 -Setup <setup.exe>` installs, opens and uninstalls the app. It stops if Explorerify is already installed.

Not covered: dragging with the mouse, Windows' Replace or Skip prompt, video preview and removable drives. Please try these by hand when changing related code.

## Measured results

Release build on a laptop with 12 threads and 16 GB of memory:

| Measure | Result |
|---|---|
| Start, after the first launch | About 1 s |
| Open a folder of 5,000 items | 50 ms |
| First index of 765,000 items | 47 s, 167 MB on disk |
| Search by word or filter | 3–44 ms |
| Search by a single letter | 125 ms |
| Memory with drives indexed | 182–198 MB |
| Memory after browsing large folders | 238 MB |

## Notes

- `EXPLORERIFY_DATA` and `EXPLORERIFY_ROOT` point the app at another data folder and limit indexing to one folder. The checks use them.
- TypeScript is held at 5.9. Version 7 crashed when the project path was very long.
- Antivirus software may run each newly built program in a sandbox first, which can delay its first start by about 30 seconds.
