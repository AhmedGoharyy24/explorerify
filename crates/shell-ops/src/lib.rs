//! Windows shell work: file operations, opening, clipboard and thumbnails.
pub mod clipboard;
pub mod ops;
pub mod thumbs;

use windows::core::{Result, HSTRING};
use windows::Win32::System::Com::*;
use windows::Win32::UI::Shell::*;

pub(crate) fn item(path: &str) -> Result<IShellItem> {
    unsafe { SHCreateItemFromParsingName(&HSTRING::from(path), None) }
}
/// Shell objects need a single-threaded COM apartment, so each job gets its own thread.
pub(crate) fn sta<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> std::result::Result<T, String> {
    std::thread::spawn(move || unsafe {
        let init = CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE).is_ok();
        let r = f();
        if init { CoUninitialize(); }
        r
    }).join().map_err(|_| "The Windows shell stopped unexpectedly".into())
}

/// `verb`: "open", "openas" (choose an app) or "properties".
pub fn shell_verb(path: String, verb: &'static str, owner: isize) -> std::result::Result<(), String> {
    use windows::Win32::{Foundation::HWND, UI::WindowsAndMessaging::SW_SHOWNORMAL};
    if !std::path::Path::new(&path).is_absolute() { return Err("Not a full path".into()); }
    let dir = std::path::Path::new(&path).parent().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
    let (file, verb, dir) = (HSTRING::from(path), HSTRING::from(verb), HSTRING::from(dir));
    let mut info = SHELLEXECUTEINFOW {
        cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_INVOKEIDLIST | SEE_MASK_NOASYNC,
        hwnd: HWND(owner as *mut _),
        lpVerb: windows::core::PCWSTR(verb.as_ptr()),
        lpFile: windows::core::PCWSTR(file.as_ptr()),
        lpDirectory: windows::core::PCWSTR(dir.as_ptr()),
        nShow: SW_SHOWNORMAL.0,
        ..Default::default()
    };
    unsafe { ShellExecuteExW(&mut info) }.map_err(|e| e.message())
}
pub fn reveal(path: String) -> std::result::Result<(), String> {
    sta(move || unsafe {
        let mut pidl = std::ptr::null_mut();
        SHParseDisplayName(&HSTRING::from(path), None, &mut pidl, 0, None)?;
        let r = SHOpenFolderAndSelectItems(pidl, None, 0);
        CoTaskMemFree(Some(pidl as *const _));
        r
    })?.map_err(|e| e.message())
}
