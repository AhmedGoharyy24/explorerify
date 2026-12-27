//! Thumbnails from the Windows shell, which has its own cache and format support.
use crate::item;
use std::sync::{mpsc, Arc, Mutex};
use windows::core::Interface;
use windows::Win32::Foundation::SIZE;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::System::Com::*;
use windows::Win32::UI::Shell::*;

type Reply = Box<dyn FnOnce(Option<Vec<u8>>) + Send>;
/// `icon` allows the file's icon when it has no thumbnail. `cached` never opens the file (online-only files).
pub struct Request { pub path: String, pub size: i32, pub icon: bool, pub cached: bool }
pub struct Pool(mpsc::Sender<(Request, Reply)>);

impl Pool {
    pub fn new(threads: usize) -> Self {
        let (tx, rx) = mpsc::channel::<(Request, Reply)>();
        let rx = Arc::new(Mutex::new(rx));
        for _ in 0..threads {
            let rx = rx.clone();
            std::thread::spawn(move || {
                unsafe { let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED); }
                loop {
                    let job = rx.lock().unwrap().recv();
                    let Ok((r, reply)) = job else { break };
                    reply(render(&r).ok());
                }
            });
        }
        Pool(tx)
    }
    pub fn get(&self, r: Request, reply: Reply) { let _ = self.0.send((r, reply)); }
}

struct Bitmap(HBITMAP);
impl Drop for Bitmap { fn drop(&mut self) { unsafe { let _ = DeleteObject(self.0.into()); } } }

pub fn render(r: &Request) -> Result<Vec<u8>, String> {
    let err = |e: windows::core::Error| e.message();
    unsafe {
        let f: IShellItemImageFactory = item(&r.path).map_err(err)?.cast().map_err(err)?;
        let mut flags = SIIGBF_RESIZETOFIT;
        if !r.icon { flags |= SIIGBF_THUMBNAILONLY; }
        if r.cached { flags |= SIIGBF_INCACHEONLY; }
        let bmp = Bitmap(f.GetImage(SIZE { cx: r.size, cy: r.size }, flags).map_err(err)?);
        let mut info = BITMAP::default();
        GetObjectW(bmp.0.into(), size_of::<BITMAP>() as i32, Some(&mut info as *mut _ as *mut _));
        let (w, h) = (info.bmWidth, info.bmHeight.abs());
        if w <= 0 || h <= 0 { return Err("Empty thumbnail".into()); }
        let mut bi = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: w, biHeight: -h, biPlanes: 1, biBitCount: 32, ..Default::default() }, ..Default::default() };
        let mut px = vec![0u8; (w * h * 4) as usize];
        let dc = GetDC(None);
        let lines = GetDIBits(dc, bmp.0, 0, h as u32, Some(px.as_mut_ptr() as *mut _), &mut bi, DIB_RGB_COLORS);
        ReleaseDC(None, dc);
        if lines == 0 { return Err("Could not read thumbnail".into()); }
        let opaque = px.chunks_exact(4).all(|p| p[3] == 0);
        for p in px.chunks_exact_mut(4) {
            p.swap(0, 2);
            if opaque { p[3] = 255 } else if p[3] != 0 { let a = p[3] as u16; for c in &mut p[..3] { *c = (*c as u16 * 255 / a).min(255) as u8; } }
        }
        let mut out = Vec::new();
        let mut enc = png::Encoder::new(&mut out, w as u32, h as u32);
        enc.set_color(png::ColorType::Rgba); enc.set_depth(png::BitDepth::Eight); enc.set_compression(png::Compression::Fast);
        enc.write_header().and_then(|mut x| x.write_image_data(&px)).map_err(|e| e.to_string())?;
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn makes_a_thumbnail_of_a_real_image() {
        let t = tempfile::tempdir().unwrap(); let p = t.path().join("red.png");
        let mut e = png::Encoder::new(std::fs::File::create(&p).unwrap(), 64, 32);
        e.set_color(png::ColorType::Rgb); e.set_depth(png::BitDepth::Eight);
        e.write_header().unwrap().write_image_data(&[220u8, 20, 20].repeat(64 * 32)).unwrap();
        let (tx, rx) = mpsc::channel();
        Pool::new(1).get(Request { path: p.to_string_lossy().into(), size: 64, icon: false, cached: false }, Box::new(move |r| tx.send(r).unwrap()));
        let bytes = rx.recv_timeout(std::time::Duration::from_secs(20)).unwrap().expect("thumbnail");
        let mut rd = png::Decoder::new(&bytes[..]).read_info().unwrap();
        let mut b = vec![0; rd.output_buffer_size()]; let i = rd.next_frame(&mut b).unwrap();
        assert_eq!((i.width, i.height), (64, 32));
        assert!(b[0] > 200 && b[1] < 60 && b[3] == 255, "{:?}", &b[..4]);
    }
}
