//! The search language, shared by the search box and smart collections.
//! Example: `invoice ext:pdf,docx size:>1mb modified:week kind:image in:downloads`
use rusqlite::types::Value;

#[derive(Debug, Default, PartialEq)]
pub struct Query { pub terms: Vec<String>, pub filters: Vec<Filter> }
#[derive(Debug, PartialEq, Clone)]
pub enum Filter { Ext(Vec<String>), Min(u64), Max(u64), After(i64), Folder(bool), Within(String), Not(String) }

pub fn kind(k: &str) -> Option<&'static str> {
    Some(match k {
        "image" => "jpg jpeg png gif webp bmp svg heic tiff ico raw avif",
        "video" => "mp4 mkv mov avi webm wmv m4v",
        "audio" | "music" => "mp3 wav flac aac ogg m4a wma opus",
        "document" => "pdf doc docx xls xlsx ppt pptx txt md rtf odt csv epub",
        "code" => "js ts tsx jsx py rs c cpp h cs java go html css json xml yml yaml toml sh ps1 sql ipynb",
        "archive" => "zip rar 7z tar gz iso cab",
        "app" => "exe msi msix bat cmd",
        _ => return None,
    })
}
fn bytes(s: &str) -> Option<u64> {
    let at = s.find(|c: char| !c.is_ascii_digit() && c != '.').unwrap_or(s.len());
    let m = match &s[at..] { "" | "b" => 1u64, "k" | "kb" => 1 << 10, "m" | "mb" => 1 << 20, "g" | "gb" => 1 << 30, "t" | "tb" => 1 << 40, _ => return None };
    Some((s[..at].parse::<f64>().ok()? * m as f64) as u64)
}
fn words(s: &str) -> Vec<String> {
    let (mut out, mut cur, mut quoted) = (vec![], String::new(), false);
    for c in s.chars() {
        match c { '"' => quoted = !quoted, c if c.is_whitespace() && !quoted => if !cur.is_empty() { out.push(std::mem::take(&mut cur)) }, c => cur.push(c) }
    }
    if !cur.is_empty() { out.push(cur); }
    out
}
pub fn parse(s: &str, now: i64) -> Query {
    let mut q = Query::default();
    for w in words(s) {
        let f = w.split_once(':').and_then(|(k, v)| {
            let v = v.to_lowercase();
            Some(match k.to_lowercase().as_str() {
                "ext" => Filter::Ext(v.split(',').map(|e| e.trim_start_matches('.').to_string()).filter(|e| !e.is_empty()).collect()),
                "kind" if v == "folder" => Filter::Folder(true),
                "kind" if v == "file" => Filter::Folder(false),
                "kind" => Filter::Ext(kind(&v)?.split(' ').map(Into::into).collect()),
                "size" => if let Some(n) = v.strip_prefix('<') { Filter::Max(bytes(n)?) } else { Filter::Min(bytes(v.trim_start_matches(['>', '=']))?) },
                "modified" => { let d = match v.as_str() { "today" | "day" => 1, "week" => 7, "month" => 30, "year" => 365, n => n.trim_end_matches('d').parse().ok()? }; Filter::After(now - d * 86_400_000) }
                "in" => Filter::Within(v),
                _ => return None,
            })
        });
        match f { Some(f) => q.filters.push(f), None => match w.strip_prefix('-') { Some(n) if n.len() > 1 => q.filters.push(Filter::Not(n.into())), _ => q.terms.push(w) } }
    }
    q
}
pub fn like(s: &str) -> String { format!("%{}%", s.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_")) }

impl Query {
    pub fn is_empty(&self) -> bool { self.terms.is_empty() && self.filters.is_empty() }
    pub fn selective(&self) -> bool { self.terms.iter().any(|t| t.chars().count() >= 3) || self.filters.iter().any(|f| matches!(f, Filter::Min(n) if *n >= 1 << 24)) }
    /// SQL conditions over `e` (entries) and `d` (dirs). Values are always bound, never spliced in.
    pub fn sql(&self, names: bool) -> (String, Vec<Value>) {
        let (mut c, mut v): (Vec<String>, Vec<Value>) = (vec![], vec![]);
        for t in &self.terms {
            v.push(like(t).into());
            // The trigram index answers terms of three or more characters. It has no escape support, so names are checked again.
            if names && t.chars().count() >= 3 && !t.contains(['%', '_', '\\']) { c.push("e.id IN (SELECT rowid FROM names WHERE name LIKE ?)".into()); } else { c.push("e.name LIKE ? ESCAPE '\\'".into()); }
        }
        for f in &self.filters {
            match f {
                Filter::Ext(x) => { c.push(format!("e.is_dir=0 AND e.ext IN ({})", vec!["?"; x.len()].join(","))); v.extend(x.iter().cloned().map(Value::from)); }
                Filter::Min(n) => { c.push("e.is_dir=0 AND e.size>=?".into()); v.push((*n as i64).into()); }
                Filter::Max(n) => { c.push("e.is_dir=0 AND e.size<?".into()); v.push((*n as i64).into()); }
                Filter::After(t) => { c.push("e.modified>=?".into()); v.push((*t).into()); }
                Filter::Folder(b) => c.push(format!("e.is_dir={}", *b as i32)),
                Filter::Within(p) => { c.push("d.path LIKE ? ESCAPE '\\'".into()); v.push(like(p).into()); }
                Filter::Not(p) => { c.push("e.name NOT LIKE ? ESCAPE '\\'".into()); v.push(like(p).into()); }
            }
        }
        (if c.is_empty() { "1".into() } else { c.join(" AND ") }, v)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parses_filters_and_terms() {
        let q = parse(r#""tax report" ext:.PDF,docx size:>1.5gb modified:week -draft kind:folder odd:thing"#, 1_000_000_000);
        assert_eq!(q.terms, ["tax report", "odd:thing"]);
        assert_eq!(q.filters, [Filter::Ext(vec!["pdf".into(), "docx".into()]), Filter::Min(1_610_612_736), Filter::After(1_000_000_000 - 604_800_000), Filter::Not("draft".into()), Filter::Folder(true)]);
        assert!(parse("  ", 0).is_empty());
        assert_eq!(parse("size:<5kb", 0).filters, [Filter::Max(5120)]);
    }
}
