//! Times a first index and common searches. Prints numbers only. Usage: bench <database folder> <root>...
use library::{index::{Config, Index}, insights};
use std::time::{Duration, Instant};
fn main() {
    let mut a = std::env::args().skip(1); let dir = a.next().expect("folder"); let roots: Vec<String> = a.collect();
    let exclude = std::env::var("SystemRoot").into_iter().collect(); let t = Instant::now();
    let ix = Index::open(Config { db: format!("{dir}\\bench.db").into(), roots: roots.clone(), first: vec![], exclude, watch: false }, || {}).unwrap();
    while ix.status().working && t.elapsed() < Duration::from_secs(std::env::var("BENCH_CAP").ok().and_then(|s| s.parse().ok()).unwrap_or(50)) { std::thread::sleep(Duration::from_millis(50)); }
    println!("finished {} in {:.1}s, {} items", !ix.status().working, t.elapsed().as_secs_f32(), ix.status().items);
    for q in ["report", "a", "zzqqxx", "size:>1gb", "size:>1mb", "ext:pdf", "kind:image screenshot"] { let t = Instant::now(); let n = ix.search(q, 500).unwrap().len(); println!("{q}: {n} in {:.0} ms", t.elapsed().as_secs_f32() * 1000.0); }
    for r in roots { let t = Instant::now(); insights::insights(ix.db(), &r).unwrap(); println!("insights {:.0} ms", t.elapsed().as_secs_f32() * 1000.0); }
}
