//! Every change to a user's files goes through this module.
//! It drives IFileOperation, the engine File Explorer uses. Windows shows its own conflict,
//! permission and progress dialogs, so nothing is overwritten without a choice.
use crate::{item, sta};
use serde::{Deserialize, Serialize};
use std::path::Path;
use windows::core::HSTRING;
use windows::Win32::Foundation::HWND;
use windows::Win32::Storage::FileSystem::FILE_ATTRIBUTE_DIRECTORY;
use windows::Win32::System::Com::*;
use windows::Win32::UI::Shell::*;

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Op {
    Copy { paths: Vec<String>, dest: String },
    Move { paths: Vec<String>, dest: String },
    Rename { path: String, name: String },
    NewFolder { parent: String, name: String },
    /// Send to the Recycle Bin. Windows warns if an item cannot be recycled.
    Recycle { paths: Vec<String> },
    DeleteForever { paths: Vec<String> },
}
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Outcome { Done, Cancelled }

pub fn check_name(name: &str) -> Result<(), String> {
    if name.trim().is_empty() || name == "." || name == ".." { return Err("Enter a name".into()); }
    if name.chars().any(|c| c < ' ' || r#"\/:*?"<>|"#.contains(c)) { return Err(r#"A name can’t contain \ / : * ? " < > |"#.into()); }
    if name.ends_with([' ', '.']) { return Err("A name can’t end with a space or a full stop".into()); }
    if name.encode_utf16().count() > 255 { return Err("That name is too long".into()); }
    Ok(())
}
fn check_source(p: &str) -> Result<(), String> {
    let path = Path::new(p);
    if !path.is_absolute() || path.components().any(|c| c == std::path::Component::ParentDir) { return Err(format!("Not a full path: {p}")); }
    if path.parent().is_none() { return Err("A whole drive can’t be changed this way".into()); }
    Ok(())
}
fn check(op: &Op) -> Result<(), String> {
    match op {
        Op::Copy { paths, dest } | Op::Move { paths, dest } => {
            if paths.is_empty() { return Err("Nothing is selected".into()); }
            if !Path::new(dest).is_absolute() || !Path::new(dest).is_dir() { return Err("The destination folder isn’t available".into()); }
            let d = format!("{}\\", dest.trim_end_matches('\\').to_lowercase());
            for p in paths {
                check_source(p)?;
                if d.starts_with(&format!("{}\\", p.trim_end_matches('\\').to_lowercase())) { return Err("A folder can’t go inside itself".into()); }
            }
            Ok(())
        }
        Op::Rename { path, name } => { check_source(path)?; check_name(name) }
        Op::NewFolder { parent, name } => {
            check_name(name)?;
            if !Path::new(parent).is_absolute() { return Err("Not a full path".into()); }
            if Path::new(parent).join(name).symlink_metadata().is_ok() { return Err("Something with that name already exists".into()); }
            Ok(())
        }
        Op::Recycle { paths } | Op::DeleteForever { paths } => {
            if paths.is_empty() { return Err("Nothing is selected".into()); }
            paths.iter().try_for_each(|p| check_source(p))
        }
    }
}

/// `owner` is the app window. Zero runs without dialogs and keeps both files on a conflict (used by tests).
pub fn run(op: Op, owner: isize) -> Result<Outcome, String> {
    check(&op)?;
    sta(move || perform(op, owner))?.or_else(|e| match e.code().0 as u32 {
        0x8000_4004 | 0x8027_0000 | 0x8007_04C7 => Ok(Outcome::Cancelled),
        _ => Err(if e.message().is_empty() { format!("Windows reported error {:#x}", e.code().0) } else { e.message() }),
    })
}
fn perform(op: Op, owner: isize) -> windows::core::Result<Outcome> {
    unsafe {
        let fo: IFileOperation = CoCreateInstance(&FileOperation, None, CLSCTX_ALL)?;
        let mut flags = FOF_NOCONFIRMMKDIR;
        if owner == 0 { flags |= FOF_SILENT | FOF_NOERRORUI | FOF_RENAMEONCOLLISION | FOF_NOCONFIRMATION; } else { fo.SetOwnerWindow(HWND(owner as *mut _))?; }
        // The app has already asked before a delete. WANTNUKEWARNING still warns when recycling is impossible.
        flags |= match op {
            Op::DeleteForever { .. } => FOF_NOCONFIRMATION,
            Op::Recycle { .. } => FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_WANTNUKEWARNING,
            _ => FOF_ALLOWUNDO,
        };
        let extra = if matches!(op, Op::Recycle { .. }) { FOFX_RECYCLEONDELETE } else { FILEOPERATION_FLAGS(0) };
        fo.SetOperationFlags(flags | extra)?;
        match &op {
            Op::Copy { paths, dest } => { let d = item(dest)?; for p in paths { fo.CopyItem(&item(p)?, &d, None, None)?; } }
            Op::Move { paths, dest } => { let d = item(dest)?; for p in paths { fo.MoveItem(&item(p)?, &d, None, None)?; } }
            Op::Rename { path, name } => fo.RenameItem(&item(path)?, &HSTRING::from(name.as_str()), None)?,
            Op::NewFolder { parent, name } => fo.NewItem(&item(parent)?, FILE_ATTRIBUTE_DIRECTORY.0, &HSTRING::from(name.as_str()), None, None)?,
            Op::Recycle { paths } | Op::DeleteForever { paths } => for p in paths { fo.DeleteItem(&item(p)?, None)?; },
        }
        fo.PerformOperations()?;
        Ok(if fo.GetAnyOperationsAborted()?.as_bool() { Outcome::Cancelled } else { Outcome::Done })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    fn s(p: &Path) -> String { p.to_string_lossy().into_owned() }

    #[test]
    fn copy_keeps_original_and_never_overwrites() {
        let t = tempfile::tempdir().unwrap();
        let (a, d) = (t.path().join("a.txt"), t.path().join("dest"));
        fs::create_dir(&d).unwrap(); fs::write(&a, "new").unwrap(); fs::write(d.join("a.txt"), "old").unwrap();
        assert_eq!(run(Op::Copy { paths: vec![s(&a)], dest: s(&d) }, 0).unwrap(), Outcome::Done);
        assert_eq!(fs::read_to_string(&a).unwrap(), "new");
        assert_eq!(fs::read_to_string(d.join("a.txt")).unwrap(), "old");
        assert_eq!(fs::read_dir(&d).unwrap().count(), 2);
    }
    #[test]
    fn moves_renames_and_creates() {
        let t = tempfile::tempdir().unwrap();
        run(Op::NewFolder { parent: s(t.path()), name: "Üni work".into() }, 0).unwrap();
        let (d, a) = (t.path().join("Üni work"), t.path().join("a.txt"));
        assert!(d.is_dir());
        fs::write(&a, "x").unwrap();
        run(Op::Move { paths: vec![s(&a)], dest: s(&d) }, 0).unwrap();
        assert!(!a.exists() && d.join("a.txt").exists());
        run(Op::Rename { path: s(&d.join("a.txt")), name: "b.md".into() }, 0).unwrap();
        assert_eq!(fs::read_to_string(d.join("b.md")).unwrap(), "x");
        assert!(run(Op::NewFolder { parent: s(t.path()), name: "Üni work".into() }, 0).is_err());
    }
    #[test]
    fn deletes_only_what_was_named() {
        let t = tempfile::tempdir().unwrap();
        for n in ["go", "stay"] { fs::write(t.path().join(n), n).unwrap(); }
        run(Op::DeleteForever { paths: vec![s(&t.path().join("go"))] }, 0).unwrap();
        assert!(!t.path().join("go").exists() && t.path().join("stay").exists());
    }
    #[test]
    fn locked_file_is_reported_and_kept() {
        use std::os::windows::fs::OpenOptionsExt;
        let t = tempfile::tempdir().unwrap(); let p = t.path().join("locked");
        fs::write(&p, "x").unwrap();
        let hold = fs::OpenOptions::new().read(true).share_mode(1).open(&p).unwrap();
        assert_ne!(run(Op::DeleteForever { paths: vec![s(&p)] }, 0), Ok(Outcome::Done));
        drop(hold);
        assert!(p.exists());
    }
    #[test]
    fn refuses_dangerous_requests() {
        let t = tempfile::tempdir().unwrap(); let sub = t.path().join("sub"); fs::create_dir(&sub).unwrap();
        for op in [Op::DeleteForever { paths: vec!["C:\\".into()] }, Op::Recycle { paths: vec![] }, Op::Recycle { paths: vec!["relative".into()] },
            Op::Recycle { paths: vec![r"C:\a\..\b".into()] }, Op::Move { paths: vec![s(t.path())], dest: s(&sub) },
            Op::Rename { path: s(&sub), name: r"..\x".into() }, Op::Rename { path: s(&sub), name: "con?".into() }] {
            assert!(check(&op).is_err(), "{op:?}");
        }
        assert!(check(&Op::Copy { paths: vec![s(&sub)], dest: s(t.path()) }).is_ok());
    }
}
