//! The file index. One thread writes; searches use their own read-only connection.
use crate::{now, query, text, Res};
use fs_core::{list_dir, Entry};
use notify::{RecursiveMode, Watcher};
use rusqlite::{params, params_from_iter, Connection, OpenFlags, Transaction};
use serde::Serialize;
use std::cell::Cell;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS dirs(id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE COLLATE NOCASE);
CREATE TABLE IF NOT EXISTS entries(id INTEGER PRIMARY KEY, dir INTEGER NOT NULL, name TEXT NOT NULL, ext TEXT NOT NULL, is_dir INTEGER NOT NULL,
  size INTEGER NOT NULL, modified INTEGER NOT NULL, created INTEGER NOT NULL, accessed INTEGER NOT NULL, flags INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS e_dir ON entries(dir);
CREATE VIRTUAL TABLE IF NOT EXISTS names USING fts5(name, content='entries', content_rowid='id', tokenize='trigram', detail='none');";
/// Built once after the first crawl: far cheaper than keeping them current for every new file.
const FINISH: &str = "
CREATE INDEX IF NOT EXISTS e_name ON entries(name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS e_size ON entries(size) WHERE is_dir=0;
CREATE INDEX IF NOT EXISTS e_ext ON entries(ext, modified);
CREATE INDEX IF NOT EXISTS e_mod ON entries(modified);
INSERT INTO names(names) VALUES('rebuild');
PRAGMA user_version=2;";
const RESET: &str = "PRAGMA user_version=0; DROP INDEX IF EXISTS e_name; DROP INDEX IF EXISTS e_size; DROP INDEX IF EXISTS e_ext; DROP INDEX IF EXISTS e_mod; INSERT INTO names(names) VALUES('delete-all'); DELETE FROM entries; DELETE FROM dirs;";

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status { pub working: bool, pub first_run: bool, pub items: u64, pub folder: String, pub finished: i64 }
pub struct Config { pub db: PathBuf, pub roots: Vec<String>, pub first: Vec<String>, pub exclude: Vec<String>, pub watch: bool }
enum Msg { Changed(Vec<PathBuf>), Rescan, Rebuild }

pub struct Index { db: PathBuf, read: Mutex<Connection>, tx: mpsc::Sender<Msg>, status: Arc<Mutex<Status>>, _watchers: Vec<notify::RecommendedWatcher> }

/// Folders that hold system data or copies, on any drive. An antivirus sandbox can repeat a whole user profile many times.
const NEVER: [&str; 6] = ["$recycle.bin", "system volume information", "$windows.~bt", "$winreagent", "avg sandbox", "avast! sandbox"];
fn trim(p: &str) -> &str { p.trim_end_matches('\\') }
fn listable(p: &str) -> String { if p.len() == 2 { format!("{p}\\") } else { p.into() } }
fn flags(e: &Entry) -> i64 { e.hidden as i64 | (e.link as i64) << 1 | (e.cloud_only as i64) << 2 }

pub fn reader(db: &Path) -> Res<Connection> {
    let c = Connection::open_with_flags(db, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX).map_err(text)?;
    c.busy_timeout(Duration::from_secs(3)).map_err(text)?;
    c.execute_batch("PRAGMA cache_size=-6000").map_err(text)?;
    Ok(c)
}
pub(crate) const COLUMNS: &str = "e.name, d.path, e.is_dir, e.ext, e.size, e.modified, e.created, e.accessed, e.flags";
pub(crate) fn row(r: &rusqlite::Row) -> rusqlite::Result<Entry> {
    let (name, dir, f): (String, String, i64) = (r.get(0)?, r.get(1)?, r.get(8)?);
    Ok(Entry { path: format!("{dir}\\{name}"), name, is_dir: r.get(2)?, ext: r.get(3)?, size: r.get::<_, i64>(4)? as u64, modified: r.get(5)?, created: r.get(6)?, accessed: r.get(7)?, hidden: f & 1 != 0, link: f & 2 != 0, cloud_only: f & 4 != 0 })
}

/// `bulk` is true until the first crawl finishes. Until then the name index is empty and searches scan names instead.
struct Writer { bulk: bool, items: Cell<i64>, c: Connection, exclude: Vec<String>, status: Arc<Mutex<Status>>, notify: Box<dyn Fn() + Send> }
impl Writer {
    fn excluded(&self, p: &str) -> bool {
        let l = p.to_lowercase();
        l.split('\\').any(|part| NEVER.contains(&part))
            || self.exclude.iter().any(|x| l == *x || (l.starts_with(x.as_str()) && l.as_bytes().get(x.len()) == Some(&b'\\')))
    }
    fn remove_tree(&self, t: &Transaction, path: &str) -> rusqlite::Result<()> {
        let (a, b) = (format!("{path}\\"), format!("{path}]"));
        let ids: Vec<i64> = t.prepare_cached("SELECT id FROM dirs WHERE path=?1 OR (path>?2 AND path<?3)")?.query_map(params![path, a, b], |r| r.get(0))?.collect::<Result<_, _>>()?;
        for id in ids {
            if !self.bulk { t.prepare_cached("INSERT INTO names(names,rowid,name) SELECT 'delete',id,name FROM entries WHERE dir=?")?.execute([id])?; }
            let n = t.prepare_cached("DELETE FROM entries WHERE dir=?")?.execute([id])?;
            self.items.set(self.items.get() - n as i64);
            t.prepare_cached("DELETE FROM dirs WHERE id=?")?.execute([id])?;
        }
        Ok(())
    }
    /// Makes one folder's rows match the disk. Returns its subfolders: (path, is new).
    fn sync(&self, t: &Transaction, dir: &str) -> rusqlite::Result<Vec<(String, bool)>> {
        let list = match list_dir(&listable(dir)) { Ok(l) => l, Err(fs_core::FsError::NotFound(_)) => { self.remove_tree(t, dir)?; return Ok(vec![]); } Err(_) => return Ok(vec![]) };
        let first_visit = t.prepare_cached("INSERT OR IGNORE INTO dirs(path) VALUES(?)")?.execute([dir])? == 1;
        let id: i64 = t.prepare_cached("SELECT id FROM dirs WHERE path=?")?.query_row([dir], |r| r.get(0))?;
        let mut old: HashMap<String, (i64, bool, i64, i64, i64)> = if first_visit { HashMap::new() } else { t.prepare_cached("SELECT name,id,is_dir,size,modified,flags FROM entries WHERE dir=?")?
            .query_map([id], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?))))?.collect::<Result<_, _>>()? };
        let mut fresh = vec![]; let mut subs = vec![];
        for e in &list {
            let known = match old.get(&e.name) { Some(o) if o.1 == e.is_dir => old.remove(&e.name), _ => None };
            if e.is_dir && !e.link && !e.cloud_only { let p = format!("{dir}\\{}", e.name); if !self.excluded(&p) { subs.push((p, known.is_none())); } }
            match known {
                None => fresh.push(e),
                Some((eid, _, s, m, f)) if s != e.size as i64 || m != e.modified || f != flags(e) => { t.prepare_cached("UPDATE entries SET size=?,modified=?,accessed=?,flags=? WHERE id=?")?.execute(params![e.size as i64, e.modified, e.accessed, flags(e), eid])?; }
                _ => {}
            }
        }
        for (name, (eid, is_dir, ..)) in old {
            if !self.bulk { t.prepare_cached("INSERT INTO names(names,rowid,name) VALUES('delete',?,?)")?.execute(params![eid, name])?; }
            self.items.set(self.items.get() - 1);
            t.prepare_cached("DELETE FROM entries WHERE id=?")?.execute([eid])?;
            if is_dir { self.remove_tree(t, &format!("{dir}\\{name}"))?; }
        }
        self.items.set(self.items.get() + fresh.len() as i64);
        for e in fresh {
            t.prepare_cached("INSERT INTO entries(dir,name,ext,is_dir,size,modified,created,accessed,flags) VALUES(?,?,?,?,?,?,?,?,?)")?.execute(params![id, e.name, e.ext, e.is_dir, e.size as i64, e.modified, e.created, e.accessed, flags(e)])?;
            if !self.bulk { t.prepare_cached("INSERT INTO names(rowid,name) VALUES(?,?)")?.execute(params![t.last_insert_rowid(), e.name])?; }
        }
        Ok(subs)
    }
    fn walk(&mut self, start: Vec<String>, all: bool, seen: &mut HashSet<String>) -> Res<()> {
        let mut stack = start; let mut last = Instant::now();
        while !stack.is_empty() {
            // Short transactions keep the log small and let searches see progress.
            let t = self.c.unchecked_transaction().map_err(text)?; let begun = Instant::now();
            while let Some(d) = stack.pop() {
                if !seen.insert(d.to_lowercase()) { continue; }
                let subs = self.sync(&t, &d).map_err(text)?;
                stack.extend(subs.into_iter().filter(|(_, new)| all || *new).map(|(p, _)| p));
                if last.elapsed() > Duration::from_millis(400) { last = Instant::now(); if all { self.report(true, &d); } }
                if begun.elapsed() > Duration::from_millis(300) { break; }
            }
            t.commit().map_err(text)?;
        }
        Ok(())
    }
    fn report(&self, working: bool, folder: &str) {
        if let Ok(mut s) = self.status.lock() { s.working = working; s.items = self.items.get().max(0) as u64; s.folder = folder.into(); if !working { s.finished = now(); s.first_run = false; } }
        (self.notify)();
    }
    fn full(&mut self, roots: &[String], first: &[String]) -> Res<()> {
        let mut seen = HashSet::new();
        for r in first.iter().chain(roots) { self.walk(vec![trim(r).into()], true, &mut seen)?; }
        // Roots no longer indexed and folders now excluded are dropped.
        let t = self.c.unchecked_transaction().map_err(text)?;
        for x in &self.exclude { self.remove_tree(&t, x).map_err(text)?; }
        t.commit().map_err(text)?;
        if self.bulk {
            let t = self.c.unchecked_transaction().map_err(text)?;
            t.execute_batch(FINISH).map_err(text)?;
            t.commit().map_err(text)?;
            self.bulk = false;
        }
        // The crawl needs a larger cache than the quiet life after it.
        self.c.execute_batch("PRAGMA optimize; PRAGMA wal_checkpoint(TRUNCATE); PRAGMA cache_size=-2000; PRAGMA shrink_memory;").map_err(text)?;
        self.report(false, "");
        Ok(())
    }
}

impl Index {
    pub fn open(cfg: Config, on_status: impl Fn() + Send + 'static) -> Res<Self> {
        let make = || -> rusqlite::Result<Connection> {
            let c = Connection::open(&cfg.db)?;
            c.busy_timeout(Duration::from_secs(5))?;
            c.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA cache_size=-16000; PRAGMA journal_size_limit=16000000;")?;
            c.execute_batch(SCHEMA)?;
            c.set_prepared_statement_cache_capacity(32);
            Ok(c)
        };
        // The index holds nothing that cannot be rebuilt, so a damaged one is replaced.
        let c = make().or_else(|_| { for x in ["", "-wal", "-shm"] { let _ = std::fs::remove_file(format!("{}{x}", cfg.db.display())); } make() }).map_err(text)?;
        let items: i64 = c.query_row("SELECT count(*) FROM entries", [], |r| r.get(0)).unwrap_or(0);
        let bulk = c.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0)).unwrap_or(0) != 2;
        let status = Arc::new(Mutex::new(Status { working: true, first_run: bulk, items: items as u64, ..Default::default() }));
        let (tx, rx) = mpsc::channel::<Msg>();
        let mut watchers = vec![];
        if cfg.watch { for r in &cfg.roots {
            let tx = tx.clone();
            let w = notify::recommended_watcher(move |e: notify::Result<notify::Event>| { let _ = match e { Ok(e) if e.need_rescan() => tx.send(Msg::Rescan), Ok(e) if !e.kind.is_access() => tx.send(Msg::Changed(e.paths)), Ok(_) => Ok(()), Err(_) => tx.send(Msg::Rescan) }; });
            if let Ok(mut w) = w { if w.watch(Path::new(r), RecursiveMode::Recursive).is_ok() { watchers.push(w); } }
        } }
        let own = cfg.db.parent().map(|p| p.to_string_lossy().to_lowercase()).unwrap_or_default();
        let mut w = Writer { bulk, items: Cell::new(items), c, exclude: cfg.exclude.iter().map(|x| trim(x).to_lowercase()).chain([own]).collect(), status: status.clone(), notify: Box::new(on_status) };
        let (roots, first) = (cfg.roots.clone(), cfg.first.clone());
        std::thread::spawn(move || {
            use windows::Win32::System::Threading::*;
            unsafe { let _ = SetThreadPriority(GetCurrentThread(), if bulk { THREAD_PRIORITY_BELOW_NORMAL } else { THREAD_MODE_BACKGROUND_BEGIN }); }
            let _ = w.full(&roots, &first);
            let mut last_full = Instant::now();
            while let Ok(m) = rx.recv() {
                std::thread::sleep(Duration::from_millis(700)); // let bursts settle
                let (mut dirs, mut full) = (HashSet::new(), false);
                for m in std::iter::once(m).chain(rx.try_iter()) {
                    match m {
                        Msg::Changed(ps) => for p in ps { if let Some(d) = p.parent() { let d = trim(&d.to_string_lossy()).to_string(); if !w.excluded(&d) && !w.excluded(&p.to_string_lossy()) { dirs.insert(d); } } },
                        Msg::Rescan => full = true,
                        Msg::Rebuild => { if w.c.execute_batch(RESET).is_ok() { w.bulk = true; w.items.set(0); if let Ok(mut s) = w.status.lock() { s.first_run = true; } } full = true; last_full -= Duration::from_secs(120); }
                    }
                }
                if full && last_full.elapsed() < Duration::from_secs(60) { full = false; } // a noisy drive must not cause endless rescans
                let r = if full || dirs.len() > 5000 { let r = w.full(&roots, &[]); last_full = Instant::now(); r } else if dirs.is_empty() { Ok(()) } else { let before = w.c.total_changes(); let r = w.walk(dirs.into_iter().collect(), false, &mut HashSet::new()); if w.c.total_changes() != before { (w.notify)(); } r };
                if let Err(e) = r { eprintln!("index: {e}"); }
            }
        });
        Ok(Index { read: Mutex::new(reader(&cfg.db)?), db: cfg.db, tx, status, _watchers: watchers })
    }
    pub fn status(&self) -> Status { self.status.lock().map(|s| s.clone()).unwrap_or_default() }
    pub fn rebuild(&self) { let _ = self.tx.send(Msg::Rebuild); }
    pub fn changed(&self, paths: Vec<PathBuf>) { let _ = self.tx.send(Msg::Changed(paths)); }
    pub fn db(&self) -> &Path { &self.db }

    /// Best matches first: exact name, then prefix, then word start, then the most recent.
    pub fn search(&self, q: &str, limit: usize) -> Res<Vec<Entry>> {
        let q = query::parse(q, now());
        if q.is_empty() { return Ok(vec![]); }
        let (cond, vals) = q.sql(!self.status().first_run);
        // Walking newest-first is quick when matches are common; otherwise let the narrowest filter lead.
        let order = if q.selective() { "+e.modified DESC" } else { "e.modified DESC" };
        let c = self.read.lock().map_err(text)?;
        let run = |extra: &str, more: Vec<rusqlite::types::Value>, order: &str, n: usize| -> rusqlite::Result<Vec<Entry>> {
            let sql = format!("SELECT {COLUMNS} FROM entries e JOIN dirs d ON d.id=e.dir WHERE {cond}{extra} ORDER BY {order} LIMIT {n}");
            c.prepare_cached(&sql)?.query_map(params_from_iter(vals.iter().cloned().chain(more)), row)?.collect()
        };
        let mut out = run("", vec![], order, limit.max(300)).map_err(text)?;
        if let Some(t) = q.terms.first() {
            // An old file with the exact name must not be lost behind many newer partial matches.
            let mut have: HashSet<String> = out.iter().map(|e| e.path.clone()).collect();
            out.extend(run(" AND e.name>=? COLLATE NOCASE AND e.name<? COLLATE NOCASE", vec![t.clone().into(), format!("{t}\u{10ffff}").into()], "+e.modified DESC", 100).map_err(text)?.into_iter().filter(|e| have.insert(e.path.clone())));
            let t = t.to_lowercase();
            let score = |e: &Entry| { let n = e.name.to_lowercase(); let stem = n.rsplit_once('.').map_or(n.as_str(), |x| x.0); if n == t || stem == t { 0 } else if n.starts_with(&t) { 1 } else if n.split(|c: char| !c.is_alphanumeric()).any(|w| w.starts_with(&t)) { 2 } else { 3 } };
            out.sort_by_cached_key(|e| (score(e), std::cmp::Reverse(e.modified)));
        }
        out.truncate(limit);
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    fn wait(ix: &Index, f: impl Fn(&Index) -> bool) -> bool { for _ in 0..300 { if f(ix) { return true; } std::thread::sleep(Duration::from_millis(40)); } false }
    fn open(db: &Path, root: &Path) -> Index { Index::open(Config { db: db.join("i.db"), roots: vec![root.to_string_lossy().into()], first: vec![], exclude: vec![root.join("skip").to_string_lossy().into()], watch: true }, || {}).unwrap() }
    fn names(ix: &Index, q: &str) -> Vec<String> { ix.search(q, 50).unwrap().into_iter().map(|e| e.name).collect() }

    #[test]
    fn indexes_ranks_and_follows_changes() {
        let (d, t) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let r = t.path();
        fs::create_dir_all(r.join("Work/deep")).unwrap(); fs::create_dir(r.join("skip")).unwrap(); fs::create_dir_all(r.join("AVG sandbox/r1")).unwrap(); fs::write(r.join("AVG sandbox/r1/report.pdf"), "x").unwrap();
        for f in ["Work/old report.pdf", "Work/deep/report.pdf", "Work/myreporting.txt", "skip/report-hidden.pdf", "Work/100%_x.txt"] { fs::write(r.join(f), vec![0; 2000]).unwrap(); }
        let ix = open(d.path(), r);
        assert!(wait(&ix, |i| !i.status().working));
        assert_eq!(names(&ix, "report"), ["report.pdf", "old report.pdf", "myreporting.txt"]);
        assert_eq!(names(&ix, "ext:pdf size:>1kb in:deep"), ["report.pdf"]);
        assert_eq!(names(&ix, "0%_"), ["100%_x.txt"]);
        assert_eq!(names(&ix, "kind:folder work"), ["Work"]);
        assert!(names(&ix, "' OR 1=1 --").is_empty());
        // Live: new nested folder, folder rename, delete.
        fs::create_dir_all(r.join("New/inner")).unwrap(); fs::write(r.join("New/inner/fresh.txt"), "x").unwrap();
        assert!(wait(&ix, |i| names(i, "fresh") == ["fresh.txt"]));
        fs::rename(r.join("New"), r.join("Moved")).unwrap();
        assert!(wait(&ix, |i| { let v = i.search("fresh", 9).unwrap(); v.len() == 1 && v[0].path.ends_with(r"\Moved\inner\fresh.txt") }));
        fs::remove_dir_all(r.join("Moved")).unwrap();
        assert!(wait(&ix, |i| names(i, "fresh").is_empty()));
    }
    #[test]
    fn catches_up_with_changes_made_while_closed() {
        let (d, t) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        fs::write(t.path().join("alpha.txt"), "x").unwrap();
        { let ix = open(d.path(), t.path()); assert!(wait(&ix, |i| names(i, "alpha").len() == 1 && !i.status().working)); }
        fs::remove_file(t.path().join("alpha.txt")).unwrap(); fs::write(t.path().join("bravo.txt"), "x").unwrap();
        let ix = open(d.path(), t.path());
        assert!(wait(&ix, |i| names(i, "alpha").is_empty() && names(i, "bravo").len() == 1));
    }
}
