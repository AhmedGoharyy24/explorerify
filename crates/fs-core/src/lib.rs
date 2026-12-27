//! Read-only access to the Windows filesystem. Nothing here modifies files.
use serde::Serialize;
use std::path::{Component, Path, Prefix};
use windows::core::{GUID, HRESULT, PCWSTR};
use windows::Win32::Foundation::*;
use windows::Win32::Storage::FileSystem::*;
use windows::Win32::System::Com::CoTaskMemFree;
use windows::Win32::UI::Shell::*;

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub ext: String,
    pub size: u64,
    /// Unix milliseconds.
    pub modified: i64,
    pub created: i64,
    pub accessed: i64,
    pub hidden: bool,
    pub link: bool,
    /// Online-only cloud file: reading its contents would start a download.
    pub cloud_only: bool,
}

#[derive(Debug, Serialize)]
#[serde(tag = "kind", content = "message", rename_all = "camelCase")]
pub enum FsError {
    NotFound(String),
    AccessDenied(String),
    NotReady(String),
    InvalidPath(String),
    Other(String),
}
impl std::fmt::Display for FsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result { write!(f, "{self:?}") }
}
impl std::error::Error for FsError {}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownFolder { pub id: &'static str, pub path: String }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Volume {
    pub root: String,
    pub label: String,
    pub file_system: String,
    pub kind: &'static str,
    pub total: u64,
    pub free: u64,
    pub ready: bool,
}

fn wide(s: &str) -> Vec<u16> { s.encode_utf16().chain([0]).collect() }
fn from_wide(b: &[u16]) -> String {
    String::from_utf16_lossy(&b[..b.iter().position(|&c| c == 0).unwrap_or(b.len())])
}
fn unix_ms(t: FILETIME) -> i64 {
    let ticks = ((t.dwHighDateTime as i64) << 32) | t.dwLowDateTime as i64;
    if ticks == 0 { 0 } else { ticks / 10_000 - 11_644_473_600_000 }
}

/// Accept only absolute drive or UNC paths, then add the long-path prefix.
fn verbatim(path: &str) -> Result<String, FsError> {
    let bad = || FsError::InvalidPath(path.to_string());
    let p = Path::new(path);
    if path.contains('\0') || !p.is_absolute() || p.components().any(|c| c == Component::ParentDir) {
        return Err(bad());
    }
    let clean = path.replace('/', "\\");
    match p.components().next() {
        Some(Component::Prefix(x)) => match x.kind() {
            Prefix::Disk(_) => Ok(format!(r"\\?\{clean}")),
            Prefix::UNC(..) => Ok(format!(r"\\?\UNC\{}", clean.trim_start_matches('\\'))),
            _ => Err(bad()),
        },
        _ => Err(bad()),
    }
}

fn map_err(e: windows::core::Error, path: &str) -> FsError {
    let is = |w: WIN32_ERROR| e.code() == HRESULT::from_win32(w.0);
    let p = path.to_string();
    if is(ERROR_ACCESS_DENIED) { FsError::AccessDenied(p) }
    else if is(ERROR_PATH_NOT_FOUND) || is(ERROR_FILE_NOT_FOUND) || is(ERROR_DIRECTORY) { FsError::NotFound(p) }
    else if is(ERROR_NOT_READY) { FsError::NotReady(p) }
    else { FsError::Other(e.message()) }
}

fn entry(d: &WIN32_FIND_DATAW, path: String) -> Entry {
    let name = from_wide(&d.cFileName);
    let has = |f: FILE_FLAGS_AND_ATTRIBUTES| d.dwFileAttributes & f.0 != 0;
    let is_dir = has(FILE_ATTRIBUTE_DIRECTORY);
    Entry {
        path,
        ext: if is_dir { String::new() } else { Path::new(&name).extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default() },
        is_dir,
        size: ((d.nFileSizeHigh as u64) << 32) | d.nFileSizeLow as u64,
        modified: unix_ms(d.ftLastWriteTime),
        created: unix_ms(d.ftCreationTime),
        accessed: unix_ms(d.ftLastAccessTime),
        hidden: has(FILE_ATTRIBUTE_HIDDEN),
        link: has(FILE_ATTRIBUTE_REPARSE_POINT) && matches!(d.dwReserved0, 0xA000_000C | 0xA000_0003),
        cloud_only: has(FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS) || has(FILE_ATTRIBUTE_RECALL_ON_OPEN) || has(FILE_ATTRIBUTE_OFFLINE),
        name,
    }
}

struct FindHandle(HANDLE);
impl Drop for FindHandle { fn drop(&mut self) { unsafe { let _ = FindClose(self.0); } } }

/// One directory level. Sizes and dates come from the directory itself, so no file is opened.
pub fn list_dir(path: &str) -> Result<Vec<Entry>, FsError> {
    let base = verbatim(path)?;
    let pattern = wide(&format!("{}\\*", base.trim_end_matches('\\')));
    let mut d = WIN32_FIND_DATAW::default();
    let handle = unsafe {
        FindFirstFileExW(PCWSTR(pattern.as_ptr()), FindExInfoBasic, &mut d as *mut _ as *mut _,
            FindExSearchNameMatch, None, FIND_FIRST_EX_LARGE_FETCH)
    };
    let handle = match handle {
        Ok(h) => FindHandle(h),
        // An empty drive root has no "." entry and reports "file not found".
        Err(e) if e.code() == HRESULT::from_win32(ERROR_FILE_NOT_FOUND.0) => return Ok(vec![]),
        Err(e) => return Err(map_err(e, path)),
    };
    let parent = path.replace('/', "\\");
    let parent = parent.trim_end_matches('\\');
    let mut out = Vec::new();
    loop {
        let name = from_wide(&d.cFileName);
        if name != "." && name != ".." {
            out.push(entry(&d, format!("{parent}\\{name}")));
        }
        if let Err(e) = unsafe { FindNextFileW(handle.0, &mut d) } {
            if e.code() == HRESULT::from_win32(ERROR_NO_MORE_FILES.0) { return Ok(out); }
            return Err(map_err(e, path));
        }
    }
}

/// Details of one item, read from its parent folder so the item itself is never opened.
pub fn stat(path: &str) -> Result<Entry, FsError> {
    let p = Path::new(path);
    verbatim(path)?;
    let (Some(_), Some(name)) = (p.parent(), p.file_name()) else {
        std::fs::metadata(path).map_err(|_| FsError::NotFound(path.into()))?;
        return Ok(Entry { name: path.into(), path: path.into(), is_dir: true, ..Default::default() });
    };
    let w = wide(&verbatim(path)?);
    let mut d = WIN32_FIND_DATAW::default();
    if name.to_string_lossy().contains(['*', '?']) { return Err(FsError::InvalidPath(path.into())); }
    let _h = FindHandle(unsafe { FindFirstFileExW(PCWSTR(w.as_ptr()), FindExInfoBasic, &mut d as *mut _ as *mut _, FindExSearchNameMatch, None, FIND_FIRST_EX_FLAGS(0)) }.map_err(|e| map_err(e, path))?);
    Ok(entry(&d, path.replace('/', "\\")))
}

/// Volume serial and file ID. Together they still find a file after it is renamed or moved on its drive.
pub fn identity(path: &str) -> Option<(u32, u64)> {
    let h = open_attributes(&verbatim(path).ok()?)?;
    let mut i = BY_HANDLE_FILE_INFORMATION::default();
    unsafe { GetFileInformationByHandle(h.0, &mut i).ok()?; }
    Some((i.dwVolumeSerialNumber, ((i.nFileIndexHigh as u64) << 32) | i.nFileIndexLow as u64))
}
struct Handle(HANDLE);
impl Drop for Handle { fn drop(&mut self) { unsafe { let _ = CloseHandle(self.0); } } }
fn open_attributes(path: &str) -> Option<Handle> {
    let w = wide(path);
    unsafe { CreateFileW(PCWSTR(w.as_ptr()), FILE_READ_ATTRIBUTES.0, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, None, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, None) }.ok().map(Handle)
}
/// Finds where a file is now. Items in the Recycle Bin count as gone.
pub fn locate(serial: u32, id: u64) -> Option<String> {
    for v in volumes().iter().filter(|v| v.ready) {
        let Some(root) = open_attributes(&v.root) else { continue };
        let mut i = BY_HANDLE_FILE_INFORMATION::default();
        if unsafe { GetFileInformationByHandle(root.0, &mut i) }.is_err() || i.dwVolumeSerialNumber != serial { continue; }
        let d = FILE_ID_DESCRIPTOR { dwSize: size_of::<FILE_ID_DESCRIPTOR>() as u32, Type: FileIdType, Anonymous: FILE_ID_DESCRIPTOR_0 { FileId: id as i64 } };
        let h = Handle(unsafe { OpenFileById(root.0, &d, FILE_READ_ATTRIBUTES.0, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, None, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT) }.ok()?);
        let mut b = vec![0u16; 32_768];
        let n = unsafe { GetFinalPathNameByHandleW(h.0, &mut b, GETFINALPATHNAMEBYHANDLE_FLAGS(0)) } as usize;
        let p = String::from_utf16_lossy(b.get(..n)?).trim_start_matches(r"\\?\").to_string();
        return (n > 0 && !p.to_lowercase().contains(r"\$recycle.bin\")).then_some(p);
    }
    None
}

/// Up to four recent images from one folder level, for its cover. Online-only files are left alone.
pub fn cover_images(path: &str) -> Vec<Entry> {
    const IMAGES: [&str; 8] = ["jpg", "jpeg", "png", "webp", "gif", "bmp", "heic", "avif"];
    let mut v: Vec<Entry> = list_dir(path).unwrap_or_default().into_iter()
        .filter(|e| !e.is_dir && !e.hidden && !e.cloud_only && IMAGES.contains(&e.ext.as_str())).collect();
    v.sort_by_key(|e| std::cmp::Reverse(e.modified));
    v.truncate(4);
    v
}

/// The start of a text file. Returns None for binary content.
pub fn read_text(path: &str, max: u64) -> Result<Option<(String, bool)>, FsError> {
    use std::io::Read;
    let io = |e: std::io::Error| match e.kind() {
        std::io::ErrorKind::NotFound => FsError::NotFound(path.into()),
        std::io::ErrorKind::PermissionDenied => FsError::AccessDenied(path.into()),
        _ => FsError::Other(e.to_string()),
    };
    let f = std::fs::File::open(verbatim(path)?).map_err(io)?;
    let mut b = Vec::new();
    f.take(max + 1).read_to_end(&mut b).map_err(io)?;
    let more = b.len() as u64 > max;
    b.truncate(max as usize);
    if b.starts_with(&[0xFF, 0xFE]) {
        let w: Vec<u16> = b[2..].chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
        return Ok(Some((String::from_utf16_lossy(&w), more)));
    }
    if b.contains(&0) { return Ok(None); }
    Ok(Some((String::from_utf8_lossy(b.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(&b)).into_owned(), more)))
}

pub fn known_folders() -> Vec<KnownFolder> {
    let ids: [(&str, GUID); 6] = [
        ("desktop", FOLDERID_Desktop), ("downloads", FOLDERID_Downloads), ("documents", FOLDERID_Documents),
        ("pictures", FOLDERID_Pictures), ("videos", FOLDERID_Videos), ("music", FOLDERID_Music),
    ];
    ids.iter().filter_map(|(id, guid)| unsafe {
        let p = SHGetKnownFolderPath(guid, KF_FLAG_DONT_VERIFY, None).ok()?;
        let path = p.to_string().ok();
        CoTaskMemFree(Some(p.0 as *const _));
        Some(KnownFolder { id: *id, path: path? })
    }).collect()
}

pub fn volumes() -> Vec<Volume> {
    let mask = unsafe { GetLogicalDrives() };
    (0..26u8).filter(|i| mask & (1 << i) != 0).map(|i| {
        let root = format!("{}:\\", (b'A' + i) as char);
        let w = wide(&root);
        let p = PCWSTR(w.as_ptr());
        let kind = match unsafe { GetDriveTypeW(p) } {
            2 => "removable", 3 => "fixed", 4 => "network", 5 => "optical", 6 => "ram", _ => "unknown",
        };
        let (mut label, mut fs) = ([0u16; 261], [0u16; 261]);
        let (mut total, mut free) = (0u64, 0u64);
        let ready = unsafe {
            GetVolumeInformationW(p, Some(&mut label), None, None, None, Some(&mut fs)).is_ok()
                && GetDiskFreeSpaceExW(p, None, Some(&mut total), Some(&mut free)).is_ok()
        };
        Volume { root, label: from_wide(&label), file_system: from_wide(&fs), kind, total, free, ready }
    }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn lists_real_files_with_sizes() {
        let t = tempfile::tempdir().unwrap();
        fs::write(t.path().join("Report.PDF"), b"12345").unwrap();
        fs::create_dir(t.path().join("ünï çode")).unwrap();
        let v = list_dir(t.path().to_str().unwrap()).unwrap();
        assert_eq!(v.len(), 2);
        let f = v.iter().find(|e| !e.is_dir).unwrap();
        assert_eq!((f.size, f.ext.as_str()), (5, "pdf"));
        assert!(f.modified > 1_600_000_000_000);
        assert!(v.iter().any(|e| e.is_dir && e.name == "ünï çode"));
    }
    #[test]
    fn handles_paths_over_260_characters() {
        let t = tempfile::tempdir().unwrap();
        let mut p = format!(r"\\?\{}", t.path().display());
        for _ in 0..6 { p.push_str(&format!("\\{}", "d".repeat(60))); }
        fs::create_dir_all(&p).unwrap();
        fs::write(format!("{p}\\x.txt"), b"x").unwrap();
        assert_eq!(list_dir(p.trim_start_matches(r"\\?\")).unwrap().len(), 1);
    }
    #[test]
    fn rejects_unsafe_and_missing_paths() {
        for p in ["", "relative", r"C:\a\..\b", r"\\.\PhysicalDrive0"] {
            assert!(matches!(list_dir(p), Err(FsError::InvalidPath(_))), "{p}");
        }
        let t = tempfile::tempdir().unwrap();
        let gone = t.path().join("gone");
        assert!(matches!(list_dir(gone.to_str().unwrap()), Err(FsError::NotFound(_))));
    }
    #[test]
    fn reads_text_but_not_binary() {
        let t = tempfile::tempdir().unwrap();
        let w = |n: &str, b: &[u8]| { let p = t.path().join(n); fs::write(&p, b).unwrap(); p.to_string_lossy().into_owned() };
        assert_eq!(read_text(&w("a", "héllo".as_bytes()), 100).unwrap(), Some(("héllo".into(), false)));
        assert_eq!(read_text(&w("b", b"abcdef"), 3).unwrap(), Some(("abc".into(), true)));
        assert_eq!(read_text(&w("c", &[0xFF, 0xFE, b'h', 0, b'i', 0]), 100).unwrap(), Some(("hi".into(), false)));
        assert_eq!(read_text(&w("d", &[1, 0, 2]), 100).unwrap(), None);
        w("x.png", b"1"); w("y.txt", b"1");
        assert_eq!(cover_images(t.path().to_str().unwrap()).len(), 1);
    }
    #[test]
    fn finds_a_file_again_after_it_moves() {
        let t = tempfile::tempdir().unwrap();
        let (a, d) = (t.path().join("a.txt"), t.path().join("sub"));
        fs::write(&a, "abc").unwrap(); fs::create_dir(&d).unwrap();
        assert_eq!(stat(a.to_str().unwrap()).unwrap().size, 3);
        let (serial, id) = identity(a.to_str().unwrap()).unwrap();
        fs::rename(&a, d.join("b.txt")).unwrap();
        assert!(locate(serial, id).unwrap().ends_with(r"\sub\b.txt"));
        assert!(stat(a.to_str().unwrap()).is_err());
        assert!(stat("C:\\").unwrap().is_dir);
    }
    #[test]
    fn reports_access_denied() {
        assert!(matches!(list_dir(r"C:\System Volume Information"), Err(FsError::AccessDenied(_))));
    }
    #[test]
    fn finds_folders_and_system_drive() {
        assert!(known_folders().iter().any(|k| k.id == "documents"));
        assert!(volumes().iter().any(|v| v.ready && v.total > v.free && v.kind == "fixed"));
    }
}
