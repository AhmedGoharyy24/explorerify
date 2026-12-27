//! Collections, favourites, activity and custom covers. Kept apart from the index so rebuilding it cannot lose them.
//! Nothing here touches the files themselves.
use crate::{now, text, Res};
use fs_core::Entry;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::{path::Path, sync::Mutex};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Collection { pub id: i64, pub name: String, pub parent: Option<i64>, pub rule: Option<String>, pub cover: Option<String>, pub count: i64 }
/// `key` identifies the row to remove. `missing` means neither the path nor the file ID leads anywhere.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Item { #[serde(flatten)] pub entry: Entry, pub key: i64, pub missing: bool, pub at: i64, pub count: i64 }
pub struct User(Mutex<Connection>);

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS collections(id INTEGER PRIMARY KEY, name TEXT NOT NULL, parent INTEGER REFERENCES collections(id) ON DELETE CASCADE, rule TEXT, cover TEXT, pos INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS refs(id INTEGER PRIMARY KEY, collection INTEGER REFERENCES collections(id) ON DELETE CASCADE, path TEXT NOT NULL COLLATE NOCASE, is_dir INTEGER NOT NULL, serial INTEGER, file INTEGER, added INTEGER NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS refs_once ON refs(ifnull(collection,0), path);
CREATE TABLE IF NOT EXISTS activity(path TEXT PRIMARY KEY COLLATE NOCASE, last INTEGER NOT NULL, count INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS covers(path TEXT PRIMARY KEY COLLATE NOCASE, image TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);";
const SMART: [(&str, &str); 6] = [("Larger than 1 GB", "size:>1gb"), ("Modified this week", "modified:week kind:file"), ("PDF documents", "ext:pdf"), ("Recent downloads", "in:downloads modified:month kind:file"), ("Screenshots", "kind:image screenshot"), ("Programs", "ext:exe,msi,msix")];

fn name_of(p: &str) -> String { Path::new(p).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| p.into()) }
fn clean(name: &str) -> Res<String> { let n = name.trim(); if n.is_empty() { Err("Enter a name".into()) } else { Ok(n.chars().take(120).collect()) } }

impl User {
    pub fn open(db: &Path) -> Res<Self> {
        let c = Connection::open(db).map_err(text)?;
        c.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA cache_size=-1000;").map_err(text)?;
        c.execute_batch(SCHEMA).map_err(text)?;
        // Starter smart collections appear once. If deleted, they stay deleted.
        if c.execute("INSERT OR IGNORE INTO settings VALUES('seeded','1')", []).map_err(text)? == 1 {
            for (i, (n, r)) in SMART.iter().enumerate() { c.execute("INSERT INTO collections(name,rule,pos) VALUES(?,?,?)", params![n, r, i as i64]).map_err(text)?; }
        }
        Ok(User(Mutex::new(c)))
    }
    fn with<T>(&self, f: impl FnOnce(&Connection) -> rusqlite::Result<T>) -> Res<T> { f(&*self.0.lock().map_err(text)?).map_err(text) }

    pub fn collections(&self) -> Res<Vec<Collection>> {
        self.with(|c| c.prepare_cached("SELECT id,name,parent,rule,cover,(SELECT count(*) FROM refs WHERE collection=c.id) FROM collections c ORDER BY rule IS NOT NULL, pos, name COLLATE NOCASE")?
            .query_map([], |r| Ok(Collection { id: r.get(0)?, name: r.get(1)?, parent: r.get(2)?, rule: r.get(3)?, cover: r.get(4)?, count: r.get(5)? }))?.collect())
    }
    pub fn create(&self, name: &str, parent: Option<i64>, rule: Option<String>) -> Res<i64> { let n = clean(name)?; self.with(|c| { c.execute("INSERT INTO collections(name,parent,rule) VALUES(?,?,?)", params![n, parent, rule])?; Ok(c.last_insert_rowid()) }) }
    pub fn update(&self, id: i64, name: &str, rule: Option<String>) -> Res<()> { let n = clean(name)?; self.with(|c| c.execute("UPDATE collections SET name=?, rule=CASE WHEN rule IS NULL THEN NULL ELSE ifnull(?,rule) END WHERE id=?", params![n, rule, id]).map(|_| ())) }
    /// Removes the collection only. Its files stay where they are.
    pub fn delete(&self, id: i64) -> Res<()> { self.with(|c| c.execute("DELETE FROM collections WHERE id=?", [id]).map(|_| ())) }
    pub fn set_cover(&self, collection: Option<i64>, folder: Option<String>, image: Option<String>) -> Res<()> {
        self.with(|c| { match (collection, folder, image) {
            (Some(id), _, i) => c.execute("UPDATE collections SET cover=? WHERE id=?", params![i, id])?,
            (_, Some(f), Some(i)) => c.execute("INSERT INTO covers VALUES(?1,?2) ON CONFLICT(path) DO UPDATE SET image=?2", params![f, i])?,
            (_, Some(f), None) => c.execute("DELETE FROM covers WHERE path=?", [f])?, _ => 0 }; Ok(()) })
    }
    pub fn covers(&self) -> Res<Vec<(String, String)>> { self.with(|c| c.prepare_cached("SELECT path,image FROM covers")?.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect()) }

    /// `collection` of None means favourites. Returns how many were new.
    pub fn add(&self, collection: Option<i64>, paths: &[String]) -> Res<usize> {
        let rows: Vec<_> = paths.iter().filter_map(|p| Some((p, fs_core::stat(p).ok()?.is_dir, fs_core::identity(p)))).collect();
        self.with(|c| {
            if let Some(id) = collection { if c.query_row("SELECT rule IS NOT NULL FROM collections WHERE id=?", [id], |r| r.get::<_, bool>(0))? { return Ok(0); } }
            let t = c.unchecked_transaction()?; let mut n = 0;
            for (p, d, id) in rows { n += t.execute("INSERT OR IGNORE INTO refs(collection,path,is_dir,serial,file,added) VALUES(?,?,?,?,?,?)", params![collection, p, d, id.map(|x| x.0), id.map(|x| x.1 as i64), now()])?; }
            t.commit()?; Ok(n)
        })
    }
    pub fn remove(&self, keys: &[i64]) -> Res<()> { self.with(|c| { let t = c.unchecked_transaction()?; for k in keys { t.execute("DELETE FROM refs WHERE id=?", [k])?; } t.commit() }) }
    /// Looks each reference up by path, then by file ID, and remembers a new location.
    pub fn items(&self, collection: Option<i64>) -> Res<Vec<Item>> {
        type Row = (i64, String, bool, Option<u32>, Option<i64>, i64);
        let rows: Vec<Row> = self.with(|c| c.prepare_cached("SELECT id,path,is_dir,serial,file,added FROM refs WHERE collection IS ? ORDER BY added,id")?.query_map([collection], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))?.collect())?;
        let mut out = vec![];
        for (key, path, is_dir, serial, file, at) in rows {
            let mut found = fs_core::stat(&path).ok();
            if found.is_none() { if let (Some(s), Some(f)) = (serial, file) { if let Some(p) = fs_core::locate(s, f as u64) { found = fs_core::stat(&p).ok(); if found.is_some() { let _ = self.with(|c| c.execute("UPDATE OR IGNORE refs SET path=? WHERE id=?", params![p, key])); } } } }
            let missing = found.is_none();
            out.push(Item { entry: found.unwrap_or_else(|| Entry { name: name_of(&path), ext: Path::new(&path).extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default(), path, is_dir, ..Default::default() }), key, missing, at, count: 0 });
        }
        Ok(out)
    }
    pub fn opened(&self, path: &str) -> Res<()> { self.with(|c| c.execute("INSERT INTO activity VALUES(?1,?2,1) ON CONFLICT(path) DO UPDATE SET last=?2, count=count+1", params![path, now()]).map(|_| ())) }
    pub fn activity(&self, frequent: bool, limit: usize) -> Res<Vec<Item>> {
        let sql = if frequent { "SELECT path,last,count FROM activity WHERE count>1 ORDER BY count DESC,last DESC LIMIT 200" } else { "SELECT path,last,count FROM activity ORDER BY last DESC LIMIT 400" };
        let rows: Vec<(String, i64, i64)> = self.with(|c| c.prepare_cached(sql)?.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect())?;
        Ok(rows.into_iter().filter_map(|(p, at, count)| Some(Item { entry: fs_core::stat(&p).ok()?, key: 0, missing: false, at, count })).take(limit).collect())
    }
    pub fn clear_activity(&self) -> Res<()> { self.with(|c| c.execute("DELETE FROM activity", []).map(|_| ())) }
    pub fn rule(&self, id: i64) -> Res<Option<String>> { self.with(|c| c.query_row("SELECT rule FROM collections WHERE id=?", [id], |r| r.get(0)).optional().map(Option::flatten)) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    #[test]
    fn collections_reference_files_and_follow_moves() {
        let t = tempfile::tempdir().unwrap(); let p = |n: &str| t.path().join(n).to_string_lossy().into_owned();
        fs::create_dir(p("sub")).unwrap(); fs::write(p("a.txt"), "x").unwrap(); fs::write(p("b.txt"), "x").unwrap();
        let u = User::open(&t.path().join("u.db")).unwrap();
        let (one, two) = (u.create("University", None, None).unwrap(), u.create("Work", None, None).unwrap());
        assert_eq!(u.add(Some(one), &[p("a.txt"), p("b.txt"), p("a.txt"), p("nope")]).unwrap(), 2);
        assert_eq!(u.add(Some(two), &[p("a.txt")]).unwrap(), 1);
        u.add(None, &[p("a.txt")]).unwrap();
        fs::rename(p("a.txt"), p("sub\\renamed.txt")).unwrap(); fs::remove_file(p("b.txt")).unwrap();
        let v = u.items(Some(one)).unwrap();
        assert!(v[0].entry.path.ends_with(r"\sub\renamed.txt") && !v[0].missing);
        assert!(v[1].missing && v[1].entry.name == "b.txt");
        u.remove(&[v[0].key]).unwrap(); u.delete(two).unwrap();
        assert!(fs::exists(p("sub\\renamed.txt")).unwrap());
        assert_eq!((u.items(Some(one)).unwrap().len(), u.items(Some(two)).unwrap().len(), u.items(None).unwrap().len()), (1, 0, 1));
    }
    #[test]
    fn activity_and_starter_collections() {
        let t = tempfile::tempdir().unwrap(); let f = t.path().join("f.txt").to_string_lossy().into_owned(); fs::write(&f, "x").unwrap();
        let db = t.path().join("u.db");
        { let u = User::open(&db).unwrap(); u.opened(&f).unwrap(); u.opened(&f).unwrap(); assert_eq!(u.activity(true, 9).unwrap()[0].count, 2);
          let s = u.collections().unwrap(); assert_eq!(s.len(), 6); assert_eq!(u.add(Some(s[0].id), &[f.clone()]).unwrap(), 0); for c in s { u.delete(c.id).unwrap(); } }
        assert!(User::open(&db).unwrap().collections().unwrap().is_empty());
    }
}
