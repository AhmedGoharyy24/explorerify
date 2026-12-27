#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use fs_core::{Entry, FsError, KnownFolder, Volume};
use library::{index::{Config, Index, Status}, insights::{self, Duplicates, Insights}, user::{Collection, Item, User}};
use notify::{RecursiveMode, Watcher};
use shell_ops::{clipboard, ops, thumbs};
use std::{path::PathBuf, sync::{atomic::{AtomicBool, Ordering}, mpsc, Arc, Mutex}, time::Duration};
use tauri_plugin_dialog::DialogExt;
use tauri::{http, AppHandle, Emitter, Manager, State, WebviewWindow};

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())
}
fn owner(w: &WebviewWindow) -> isize { w.hwnd().map(|h| h.0 as isize).unwrap_or(0) }

#[tauri::command]
async fn list_dir(path: String) -> Result<Vec<Entry>, FsError> { blocking(move || fs_core::list_dir(&path)).await.map_err(FsError::Other)? }
#[tauri::command]
async fn known_folders() -> Result<Vec<KnownFolder>, String> { blocking(fs_core::known_folders).await }
#[tauri::command]
async fn volumes() -> Result<Vec<Volume>, String> { blocking(fs_core::volumes).await }
#[tauri::command]
async fn cover_images(path: String) -> Result<Vec<Entry>, String> { blocking(move || fs_core::cover_images(&path)).await }
#[tauri::command]
async fn read_text(path: String) -> Result<Option<(String, bool)>, FsError> { blocking(move || fs_core::read_text(&path, 200_000)).await.map_err(FsError::Other)? }

#[tauri::command]
async fn file_op(window: WebviewWindow, op: ops::Op) -> Result<ops::Outcome, String> { let o = owner(&window); blocking(move || ops::run(op, o)).await? }
#[tauri::command]
fn open_item(window: WebviewWindow, path: String, how: String) -> Result<(), String> {
    let verb = match how.as_str() { "open" => "open", "openWith" => "openas", "properties" => "properties", _ => return Err("Unknown action".into()) };
    // Runs on the main thread, which owns the message loop the shell's own windows need.
    let r = shell_ops::shell_verb(path.clone(), verb, owner(&window));
    if r.is_ok() && verb == "open" { let _ = window.state::<User>().opened(&path); }
    r
}
#[tauri::command]
async fn reveal(path: String) -> Result<(), String> { blocking(move || shell_ops::reveal(path)).await? }
#[tauri::command]
async fn clipboard_write(paths: Vec<String>, cut: bool) -> Result<(), String> { blocking(move || clipboard::write(&paths, cut)).await? }
#[tauri::command]
async fn clipboard_read() -> Result<(Vec<String>, bool), String> { blocking(clipboard::read).await? }
#[tauri::command]
fn drag_out(window: WebviewWindow, paths: Vec<String>) -> Result<(), String> {
    let icon = drag::Image::Raw(include_bytes!("../icons/64x64.png").to_vec());
    drag::start_drag(&window, drag::DragItem::Files(paths.into_iter().map(Into::into).collect()), icon, |_, _| {}, Default::default()).map_err(|e| e.to_string())
}

#[derive(Default)]
struct StopDuplicates(Arc<AtomicBool>);

/// Database work off the UI thread. State lives as long as the app, so it is looked up on the worker.
async fn with<S: Send + Sync + 'static, T: Send + 'static>(app: AppHandle, f: impl FnOnce(&S) -> Result<T, String> + Send + 'static) -> Result<T, String> { blocking(move || f(&app.state::<S>())).await? }
#[tauri::command]
async fn search(app: AppHandle, query: String) -> Result<Vec<Entry>, String> { with(app, move |i: &Index| i.search(&query, 500)).await }
#[tauri::command]
fn index_status(index: State<Index>) -> Status { index.status() }
#[tauri::command]
fn rebuild_index(index: State<Index>) { index.rebuild(); }
#[tauri::command]
async fn storage_insights(app: AppHandle, root: String) -> Result<Insights, String> { with(app, move |i: &Index| insights::insights(i.db(), &root)).await }
#[tauri::command]
async fn find_duplicates(app: AppHandle, root: String, min: u64) -> Result<Vec<Duplicates>, String> {
    let stop = app.state::<StopDuplicates>().0.clone(); stop.store(false, Ordering::Relaxed); let a = app.clone();
    with(app, move |i: &Index| { let last = Mutex::new(std::time::Instant::now()); insights::duplicates(i.db(), &root, min.max(1), &stop, |done, total| { if let Ok(mut l) = last.lock() { if l.elapsed().as_millis() > 150 || done == total { *l = std::time::Instant::now(); let _ = a.emit("duplicates-progress", (done, total)); } } }) }).await
}
#[tauri::command]
fn stop_duplicates(stop: State<StopDuplicates>) { stop.0.store(true, Ordering::Relaxed); }
#[tauri::command]
async fn collections(app: AppHandle) -> Result<Vec<Collection>, String> { with(app, |u: &User| u.collections()).await }
#[tauri::command]
async fn create_collection(app: AppHandle, name: String, parent: Option<i64>, rule: Option<String>) -> Result<i64, String> { with(app, move |u: &User| u.create(&name, parent, rule)).await }
#[tauri::command]
async fn update_collection(app: AppHandle, id: i64, name: String, rule: Option<String>) -> Result<(), String> { with(app, move |u: &User| u.update(id, &name, rule)).await }
#[tauri::command]
async fn delete_collection(app: AppHandle, id: i64) -> Result<(), String> { with(app, move |u: &User| u.delete(id)).await }
#[tauri::command]
async fn add_items(app: AppHandle, collection: Option<i64>, paths: Vec<String>) -> Result<usize, String> { with(app, move |u: &User| u.add(collection, &paths)).await }
#[tauri::command]
async fn remove_items(app: AppHandle, keys: Vec<i64>) -> Result<(), String> { with(app, move |u: &User| u.remove(&keys)).await }
#[tauri::command]
async fn items(app: AppHandle, collection: Option<i64>) -> Result<Vec<Item>, String> { with(app, move |u: &User| u.items(collection)).await }
#[tauri::command]
async fn activity(app: AppHandle, frequent: bool, limit: usize) -> Result<Vec<Item>, String> { with(app, move |u: &User| u.activity(frequent, limit)).await }
#[tauri::command]
async fn clear_activity(app: AppHandle) -> Result<(), String> { with(app, |u: &User| u.clear_activity()).await }
#[tauri::command]
async fn covers(app: AppHandle) -> Result<Vec<(String, String)>, String> { with(app, |u: &User| u.covers()).await }
#[tauri::command]
async fn set_cover(app: AppHandle, collection: Option<i64>, folder: Option<String>, image: Option<String>) -> Result<(), String> { with(app, move |u: &User| u.set_cover(collection, folder, image)).await }
#[tauri::command]
async fn pick_file(window: WebviewWindow, images: bool) -> Result<Option<String>, String> {
    blocking(move || {
        let mut d = window.dialog().file().set_parent(&window);
        if images { d = d.add_filter("Images", &["jpg", "jpeg", "png", "webp", "gif", "bmp", "heic", "avif"]); }
        d.blocking_pick_file().and_then(|f| f.into_path().ok()).map(|p| p.to_string_lossy().into_owned())
    }).await
}

fn start(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    // Automated checks point these at temporary folders so they never touch the real library.
    let data = std::env::var_os("EXPLORERIFY_DATA").map(PathBuf::from).map_or_else(|| app.path().app_local_data_dir(), Ok)?;
    std::fs::create_dir_all(&data)?;
    app.manage(User::open(&data.join("library.db"))?);
    let test_root = std::env::var("EXPLORERIFY_ROOT").ok();
    let env = |k: &str| std::env::var(k).ok();
    let roots = test_root.clone().map_or_else(|| fs_core::volumes().into_iter().filter(|v| v.ready && v.kind == "fixed").map(|v| v.root).collect(), |r| vec![r]);
    let first = if test_root.is_some() { vec![] } else { env("USERPROFILE").into_iter().collect() };
    let handle = app.handle().clone();
    let cfg = Config { db: data.join("index.db"), roots, first, exclude: env("SystemRoot").into_iter().collect(), watch: true };
    app.manage(Index::open(cfg, move || { let _ = handle.emit("index-changed", handle.try_state::<Index>().map(|i| i.status())); })?);
    Ok(())
}

/// Watches the open folder only. Bursts of changes become one refresh.
#[derive(Default)]
struct FolderWatch(Mutex<Option<notify::RecommendedWatcher>>);
#[tauri::command]
fn watch(app: AppHandle, state: State<FolderWatch>, path: Option<String>) -> Result<(), String> {
    let mut slot = state.0.lock().map_err(|e| e.to_string())?;
    *slot = None;
    let Some(path) = path else { return Ok(()) };
    let (tx, rx) = mpsc::channel();
    let mut w = notify::recommended_watcher(move |e: notify::Result<notify::Event>| { if !matches!(e, Ok(ref e) if e.kind.is_access()) { let _ = tx.send(()); } }).map_err(|e| e.to_string())?;
    w.watch(std::path::Path::new(&path), RecursiveMode::NonRecursive).map_err(|e| e.to_string())?;
    *slot = Some(w);
    std::thread::spawn(move || while rx.recv().is_ok() {
        std::thread::sleep(Duration::from_millis(250));
        while rx.try_recv().is_ok() {}
        if app.emit("folder-changed", &path).is_err() { break; }
    });
    Ok(())
}

fn thumb_request(uri: &http::Uri) -> Option<thumbs::Request> {
    let path = percent_encoding::percent_decode_str(uri.path().trim_start_matches('/')).decode_utf8().ok()?.into_owned();
    if !std::path::Path::new(&path).is_absolute() { return None; }
    let q = uri.query().unwrap_or("");
    let has = |k: &str| q.split('&').any(|p| p == k);
    let size = q.split('&').find_map(|p| p.strip_prefix("s=")).and_then(|s| s.parse().ok()).unwrap_or(256).clamp(16, 1024);
    Some(thumbs::Request { path, size, icon: has("icon=1"), cached: has("cached=1") })
}

fn main() {
    tauri::Builder::default()
        .manage(thumbs::Pool::new(3))
        .manage(FolderWatch::default())
        .manage(StopDuplicates::default())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| start(app))
        .register_asynchronous_uri_scheme_protocol("thumb", |ctx, req, responder| {
            let reply = |png: Option<Vec<u8>>| http::Response::builder()
                .status(if png.is_some() { 200 } else { 404 }).header("Content-Type", "image/png")
                .header("Cache-Control", if png.is_some() { "max-age=86400" } else { "no-store" }).body(png.unwrap_or_default()).expect("valid response");
            match thumb_request(req.uri()) {
                Some(r) => ctx.app_handle().state::<thumbs::Pool>().get(r, Box::new(move |png| responder.respond(reply(png)))),
                None => responder.respond(reply(None)),
            }
        })
        .invoke_handler(tauri::generate_handler![list_dir, known_folders, volumes, cover_images, read_text, file_op, open_item, reveal, clipboard_write, clipboard_read, drag_out, watch,
            search, index_status, rebuild_index, storage_insights, find_duplicates, stop_duplicates, collections, create_collection, update_collection, delete_collection,
            add_items, remove_items, items, activity, clear_activity, covers, set_cover, pick_file])
        .run(tauri::generate_context!())
        .expect("Explorerify could not start");
}
