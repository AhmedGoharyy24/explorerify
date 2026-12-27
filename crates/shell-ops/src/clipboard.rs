//! File clipboard in the format File Explorer uses, so copy and paste work between the two.
use windows::core::{w, Result};
use windows::Win32::Foundation::{GlobalFree, HANDLE, HGLOBAL};
use windows::Win32::System::{DataExchange::*, Memory::*, Ole::CF_HDROP};
use windows::Win32::UI::Shell::{DragQueryFileW, HDROP};

struct Open;
impl Open {
    fn new() -> Result<Self> {
        let mut last = Ok(());
        for _ in 0..10 { last = unsafe { OpenClipboard(None) }; if last.is_ok() { return Ok(Open); } std::thread::sleep(std::time::Duration::from_millis(15)); }
        last.map(|_| Open)
    }
}
impl Drop for Open { fn drop(&mut self) { unsafe { let _ = CloseClipboard(); } } }

unsafe fn put(format: u32, bytes: &[u8]) -> Result<()> {
    let h: HGLOBAL = GlobalAlloc(GMEM_MOVEABLE, bytes.len())?;
    let p = GlobalLock(h) as *mut u8;
    if p.is_null() { let e = windows::core::Error::from_win32(); let _ = GlobalFree(Some(h)); return Err(e); }
    std::ptr::copy_nonoverlapping(bytes.as_ptr(), p, bytes.len());
    let _ = GlobalUnlock(h);
    SetClipboardData(format, Some(HANDLE(h.0))).map(|_| ()).inspect_err(|_| { let _ = GlobalFree(Some(h)); })
}
pub fn write(paths: &[String], cut: bool) -> std::result::Result<(), String> {
    let mut drop = Vec::new();
    for v in [20u32, 0, 0, 0, 1] { drop.extend(v.to_le_bytes()); } // DROPFILES header, wide characters
    for p in paths { drop.extend(p.encode_utf16().chain([0]).flat_map(u16::to_le_bytes)); }
    drop.extend([0, 0]);
    (|| unsafe {
        let _open = Open::new()?;
        EmptyClipboard()?;
        put(CF_HDROP.0 as u32, &drop)?;
        put(RegisterClipboardFormatW(w!("Preferred DropEffect")), &(if cut { 2u32 } else { 5 }).to_le_bytes())
    })().map_err(|e| e.message())
}
pub fn read() -> std::result::Result<(Vec<String>, bool), String> {
    (|| unsafe {
        let _open = Open::new()?;
        let Ok(h) = GetClipboardData(CF_HDROP.0 as u32) else { return Ok((vec![], false)) };
        let hd = HDROP(h.0);
        let paths = (0..DragQueryFileW(hd, u32::MAX, None)).map(|i| {
            let mut b = vec![0u16; DragQueryFileW(hd, i, None) as usize + 1];
            let n = DragQueryFileW(hd, i, Some(&mut b)) as usize;
            String::from_utf16_lossy(&b[..n])
        }).collect();
        let mut cut = false;
        if let Ok(e) = GetClipboardData(RegisterClipboardFormatW(w!("Preferred DropEffect"))) {
            let g = HGLOBAL(e.0); let p = GlobalLock(g) as *const u32;
            if !p.is_null() { cut = p.read_unaligned() & 2 != 0; let _ = GlobalUnlock(g); }
        }
        Ok((paths, cut))
    })().map_err(|e: windows::core::Error| e.message())
}
