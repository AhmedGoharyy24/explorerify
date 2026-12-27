//! Shows which folders hold the most items, to guide index exclusions. Read-only. Usage: count <root> [seconds]
use std::{collections::HashMap, sync::{atomic::{AtomicUsize, Ordering}, Condvar, Mutex}, time::{Duration, Instant}};
fn main() {
    let root = std::env::args().nth(1).expect("root"); let cap = Duration::from_secs(std::env::args().nth(2).and_then(|s| s.parse().ok()).unwrap_or(60));
    let q = Mutex::new(vec![root.trim_end_matches('\\').to_string()]); let cv = Condvar::new(); let busy = AtomicUsize::new(0); let t = Instant::now();
    let sums = Mutex::new(HashMap::<String, (u64, u64)>::new()); let skip = std::env::var("SystemRoot").unwrap_or_default().to_lowercase();
    std::thread::scope(|s| for _ in 0..6 { s.spawn(|| {
        let mut m = HashMap::<String, (u64, u64)>::new();
        loop {
            let d = { let mut g = q.lock().unwrap(); loop { if t.elapsed() > cap { break None; } if let Some(d) = g.pop() { busy.fetch_add(1, Ordering::SeqCst); break Some(d); } if busy.load(Ordering::SeqCst) == 0 { break None; } g = cv.wait_timeout(g, Duration::from_millis(50)).unwrap().0; } };
            let Some(d) = d else { break };
            let l = fs_core::list_dir(&if d.len() == 2 { format!("{d}\\") } else { d.clone() }).unwrap_or_default();
            let (n, dirs) = (l.len() as u64, l.iter().filter(|e| e.is_dir).count() as u64);
            let parts: Vec<&str> = d.split('\\').collect();
            for i in 1..=parts.len().min(9) { let e = m.entry(parts[..i].join("\\")).or_default(); e.0 += n; e.1 += dirs; }
            let sub: Vec<_> = l.into_iter().filter(|e| e.is_dir && !e.link && !e.cloud_only && e.path.to_lowercase() != skip).map(|e| e.path).collect();
            q.lock().unwrap().extend(sub); busy.fetch_sub(1, Ordering::SeqCst); cv.notify_all();
        }
        let mut g = sums.lock().unwrap(); for (k, v) in m { let e = g.entry(k).or_default(); e.0 += v.0; e.1 += v.1; }
    }); });
    println!("complete {} in {:.0}s", t.elapsed() < cap, t.elapsed().as_secs_f32());
    let m = sums.into_inner().unwrap(); let mut v: Vec<_> = m.into_iter().collect(); v.sort_by_key(|x| std::cmp::Reverse(x.1 .0));
    for (p, (n, d)) in v.into_iter().take(45) { println!("{n:>9} items {d:>9} folders  {p}"); }
}
