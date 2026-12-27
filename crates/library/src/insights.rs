//! Storage figures from the index, and duplicate detection by content.
use crate::{index::{reader, row, COLUMNS}, text, Res};
use fs_core::Entry;
use serde::Serialize;
use std::{collections::HashMap, io::Read, path::Path, sync::atomic::{AtomicBool, Ordering}};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Insights { pub files: i64, pub bytes: i64, pub types: Vec<(String, i64, i64)>, pub largest_files: Vec<Entry>, pub largest_folders: Vec<(String, i64, i64)> }
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Duplicates { pub size: u64, pub files: Vec<Entry> }

/// `root` is a drive such as `C:`. Folder totals include everything beneath them.
pub fn insights(db: &Path, root: &str) -> Res<Insights> {
    let c = reader(db)?; let root = root.trim_end_matches('\\');
    let (a, b) = (format!("{root}\\"), format!("{root}]"));
    let scope = "(d.path=?1 OR (d.path>?2 AND d.path<?3))";
    let run = || -> rusqlite::Result<Insights> {
        let args = rusqlite::params![root, a, b];
        let types: Vec<(String, i64, i64)> = c.prepare(&format!("SELECT e.ext,sum(e.size),count(*) FROM entries e JOIN dirs d ON d.id=e.dir WHERE {scope} AND e.is_dir=0 GROUP BY e.ext ORDER BY 2 DESC"))?.query_map(args, |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<Result<_, _>>()?;
        let largest_files = c.prepare(&format!("SELECT {COLUMNS} FROM entries e JOIN dirs d ON d.id=e.dir WHERE {scope} AND e.is_dir=0 ORDER BY e.size DESC LIMIT 50"))?.query_map(args, row)?.collect::<Result<_, _>>()?;
        let mut total: HashMap<String, (i64, i64)> = HashMap::new();
        let mut s = c.prepare(&format!("SELECT d.path,sum(e.size),count(*) FROM dirs d JOIN entries e ON e.dir=d.id AND e.is_dir=0 WHERE {scope} GROUP BY d.id"))?;
        let mut rows = s.query(args)?;
        while let Some(r) = rows.next()? {
            let (path, size, n): (String, i64, i64) = (r.get(0)?, r.get(1)?, r.get(2)?);
            let mut p = path.as_str();
            loop { let t = total.entry(p.to_string()).or_default(); t.0 += size; t.1 += n; if p.len() <= root.len() { break; } match p.rfind('\\') { Some(i) => p = &p[..i], None => break } }
        }
        let (bytes, files) = total.get(root).copied().unwrap_or_default();
        let mut f: Vec<_> = total.iter().filter(|(p, _)| p.len() > root.len()).map(|(p, t)| (p.clone(), t.0, t.1)).collect();
        f.sort_by_key(|x| std::cmp::Reverse(x.1));
        // A folder that only wraps a single large subfolder adds nothing, so show the inner one.
        let largest_folders = f.iter().filter(|(p, s, _)| !f.iter().take(400).any(|(q, t, _)| q.len() > p.len() && q.starts_with(p.as_str()) && q.as_bytes()[p.len()] == b'\\' && *t * 100 >= *s * 95)).take(30).cloned().collect();
        Ok(Insights { files, bytes, types, largest_files, largest_folders })
    };
    run().map_err(text)
}

fn digest(e: &Entry, limit: u64, stop: &AtomicBool) -> Option<[u8; 32]> {
    let mut f = std::fs::File::open(&e.path).ok()?.take(limit);
    let (mut h, mut b) = (blake3::Hasher::new(), vec![0u8; 1 << 18]);
    loop { if stop.load(Ordering::Relaxed) { return None; } match f.read(&mut b) { Ok(0) => return Some(*h.finalize().as_bytes()), Ok(n) => { h.update(&b[..n]); } Err(_) => return None } }
}
/// Compares size, then the first 64 KB, then the whole content. Online-only files and links are skipped.
/// `within` narrows the search to one drive or folder; `tick` receives files checked and total.
pub fn duplicates(db: &Path, within: &str, min: u64, stop: &AtomicBool, tick: impl Fn(usize, usize)) -> Res<Vec<Duplicates>> {
    let c = reader(db)?; let w = within.trim_end_matches('\\');
    let files: Vec<Entry> = (|| c.prepare(&format!("SELECT {COLUMNS} FROM entries e JOIN dirs d ON d.id=e.dir WHERE e.is_dir=0 AND e.flags&6=0 AND e.size>=?1 AND (d.path=?2 OR (d.path>?3 AND d.path<?4)) ORDER BY e.size DESC"))?.query_map(rusqlite::params![min as i64, w, format!("{w}\\"), format!("{w}]")], row)?.collect::<rusqlite::Result<_>>())().map_err(text)?;
    let groups: Vec<&[Entry]> = files.chunk_by(|a, b| a.size == b.size).filter(|g| g.len() > 1).collect();
    let total = groups.iter().map(|g| g.len()).sum(); let (mut done, mut out) = (0, vec![]);
    for g in groups {
        let split = |v: Vec<&Entry>, n: u64| { let mut m: HashMap<[u8; 32], Vec<Entry>> = HashMap::new(); for e in v { if let Some(d) = digest(e, n, stop) { m.entry(d).or_default().push(e.clone()); } } m.into_values().filter(|v| v.len() > 1).collect::<Vec<_>>() };
        for part in split(g.iter().collect(), 65_536) {
            let same = if g[0].size <= 65_536 { vec![part] } else { split(part.iter().collect(), u64::MAX) };
            for files in same {
                // Two names for one file (hard links) use no extra space.
                let mut ids = std::collections::HashSet::new();
                let files: Vec<Entry> = files.into_iter().filter(|e| fs_core::identity(&e.path).is_none_or(|i| ids.insert(i))).collect();
                if files.len() > 1 { out.push(Duplicates { size: files[0].size, files }); }
            }
        }
        done += g.len(); tick(done, total);
        if stop.load(Ordering::Relaxed) { return Err("Cancelled".into()); }
    }
    out.sort_by_key(|d| std::cmp::Reverse(d.size * (d.files.len() as u64 - 1)));
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::index::{Config, Index};
    #[test]
    fn totals_and_duplicates_match_the_disk() {
        let (d, t) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap()); let r = t.path();
        std::fs::create_dir_all(r.join("a/b")).unwrap();
        let mut other = vec![7u8; 200_000]; other[199_999] = 8;
        for (n, b) in [("a/one.bin", vec![7u8; 200_000]), ("a/b/two.bin", vec![7u8; 200_000]), ("a/b/differs.bin", other), ("z.txt", vec![1; 10])] { std::fs::write(r.join(n), b).unwrap(); }
        std::fs::hard_link(r.join("a/one.bin"), r.join("a/link.bin")).unwrap();
        let ix = Index::open(Config { db: d.path().join("i.db"), roots: vec![r.to_string_lossy().into()], first: vec![], exclude: vec![], watch: false }, || {}).unwrap();
        while ix.status().working { std::thread::sleep(std::time::Duration::from_millis(20)); }
        let i = insights(ix.db(), &r.to_string_lossy()).unwrap();
        assert_eq!((i.files, i.bytes), (5, 800_010));
        assert_eq!(i.types[0], ("bin".into(), 800_000, 4));
        assert!(i.largest_folders[0].0.ends_with("\\a") && i.largest_folders[0].1 == 800_000);
        let v = duplicates(ix.db(), &r.to_string_lossy(), 1, &AtomicBool::new(false), |_, _| {}).unwrap();
        assert_eq!(v.len(), 1); assert_eq!(v[0].files.len(), 2);
        assert!(duplicates(ix.db(), &r.to_string_lossy(), 1, &AtomicBool::new(true), |_, _| {}).is_err());
    }
}
