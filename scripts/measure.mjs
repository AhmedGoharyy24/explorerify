// Measures the app against the real drives, read-only, with a temporary index. Prints numbers only, never file names.
// Usage: node scripts/measure.mjs <explorerify.exe> [seconds to allow for indexing]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os'; import { join } from 'node:path';
import { launch, sleep } from './driver.mjs';
const data = mkdtempSync(join(tmpdir(), 'explorerify-measure-')); const cap = Number(process.argv[3] ?? 45) * 1000;
const { app, t0, finish, js, until, key, type } = await launch(process.argv[2], join(data, 'out'), { root: null, data }); let err;
const mem = () => execFileSync('powershell', ['-NoProfile', '-Command', `$a=Get-CimInstance Win32_Process;$q=@(${app.pid});$o=@();while($q.Count){$i=$q[0];$q=@($q|Select -Skip 1);$p=$a|?{$_.ProcessId -eq $i};$k=if($p.CommandLine -match '--type=(\\S+)'){$Matches[1]}else{'main'};$g=Get-Process -Id $i -EA 0;$o+="$k $([math]::Round($p.PrivatePageCount/1MB))MB cpu $([math]::Round($g.CPU,1))s";$q+=@($a|?{$_.ParentProcessId -eq $i}|%{$_.ProcessId})};$o -join '; '`]).toString().trim();
const total = (s) => [...s.matchAll(/(\d+)MB/g)].reduce((n, m) => n + Number(m[1]), 0); const call = (c, a) => `window.__TAURI_INTERNALS__.invoke('${c}',${JSON.stringify(a ?? {})})`;
try {
  await until(`document.querySelectorAll('.nav').length>=9`); console.log('usable after', Date.now() - t0, 'ms');
  let s; do { await sleep(500); s = await js(call('index_status')); } while (s.working && Date.now() - t0 < cap);
  console.log(s.working ? 'index NOT finished' : 'index finished', 'after', ((Date.now() - t0) / 1000).toFixed(1), 's,', s.items.toLocaleString(), 'items'); const size = ['', '-wal'].reduce((n, x) => n + (existsSync(join(data, 'index.db' + x)) ? statSync(join(data, 'index.db' + x)).size : 0), 0); console.log('index size', Math.round(size / 1e6), 'MB');
  s = await js(call("index_status")); console.log("index still working during searches:", s.working);
  for (const q of ['report', 'a', 'zzqqxx', 'config ext:json', 'size:>1gb', 'kind:image screenshot', 'modified:week kind:file']) { const r = await js(`(async()=>{const t=[];let n;for(let i=0;i<5;i++){const a=performance.now();n=(await ${call('search', { query: q })}).length;t.push(performance.now()-a)}t.sort((a,b)=>a-b);return [n,t[2],t[4]]})()`); console.log(`search "${q}": ${r[0]} results, median ${r[1].toFixed(0)} ms, worst ${r[2].toFixed(0)} ms`); }
  const i = await js(`(async()=>{const a=performance.now();const d=await ${call('storage_insights', { root: 'C:\\' })};return [performance.now()-a,d.files]})()`); console.log('storage insights for C:', Math.round(i[0]), 'ms,', i[1].toLocaleString(), 'files');
  const a = mem(); await sleep(6000); const b = mem(); console.log('memory', total(b), 'MB:', b); console.log('before the 6 s idle wait:', a);
} catch (e) { err = e; }
finish(err); await sleep(400); rmSync(data, { recursive: true, force: true }); process.exit(err ? 1 : 0);
