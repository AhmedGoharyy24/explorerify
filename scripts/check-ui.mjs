// Read-only check of browsing, views and memory. Usage: node scripts/check-ui.mjs <explorerify.exe> <output folder>
import { execFileSync } from 'node:child_process';
import { launch, sleep } from './driver.mjs';
const { app, t0, check, finish, js, until, shot, errors } = await launch(process.argv[2], process.argv[3]); let err;
try {
  const nav = (label) => js(`[...document.querySelectorAll('.nav')].find(b=>b.title.startsWith(${JSON.stringify(label)}))?.click()`);
  const view = (v) => js(`(()=>{const s=[...document.querySelectorAll('.tools select')].at(-1);Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'${v}');s.dispatchEvent(new Event('change',{bubbles:true}))})()`);
  check('sidebar shows real places', await until(`document.querySelectorAll('.nav').length>=9`), `${await js(`document.querySelectorAll('.nav').length`)} items, ${Date.now() - t0} ms after launch`);
  await sleep(300); await shot('home');
  for (const [root, name] of [['C:\\Windows', 'grid'], ['C:\\Windows\\System32', 'big']]) {
    const parts = root.split('\\');
    if (name === 'grid') { await js(`[...document.querySelectorAll('.nav')].find(b=>b.title.includes('(C:)')).click()`); await until(`document.querySelector('[role=option]')`); }
    const last = parts.at(-1); await js(`(()=>{const i=document.querySelector('.tools input[type=search]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,${JSON.stringify(last)});i.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await until(`[...document.querySelectorAll('[role=option]')].some(o=>o.title===${JSON.stringify(last)})`);
    const ms = await js(`new Promise(r=>{const t=performance.now();[...document.querySelectorAll('[role=option]')].find(o=>o.title===${JSON.stringify(last)}).dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));const f=()=>document.querySelector('.hero h1')?.textContent===${JSON.stringify(last)}&&document.querySelectorAll('[role=option]').length>5?r(Math.round(performance.now()-t)):requestAnimationFrame(f);f()})`);
    check(`opens ${root}`, ms < 6000, `${ms} ms, ${await js(`document.querySelector('.hero p').textContent`)}, ${await js(`document.querySelectorAll('[role=option]').length`)} rendered`);
    await sleep(250); await shot(name);
  }
  await js(`document.querySelector('.scroll').scrollTo(0,1e7)`); await sleep(300);
  check('last row reachable and inside view', await js(`(()=>{const o=[...document.querySelectorAll('[role=option]')].at(-1).getBoundingClientRect(),s=document.querySelector('.scroll').getBoundingClientRect();return o.bottom<=s.bottom+1&&o.top>=s.top})()`));
  await js(`document.querySelector('.scroll').scrollTo(0,0)`); await sleep(150);
  const sel = await js(`(()=>{const c=(i,o)=>document.querySelectorAll('[role=option]')[i].dispatchEvent(new MouseEvent('click',{bubbles:true,...o}));c(0,{});c(3,{shiftKey:true});return new Promise(r=>setTimeout(()=>r(document.querySelectorAll('[aria-selected=true]').length),80))})()`);
  check('Shift+click selects a range', sel === 4, `${sel} selected`);
  for (const v of ['compactGrid', 'list', 'compactList']) { await view(v); await sleep(200); await shot(v); }
  check('no overlapping rows in list', await js(`(()=>{const r=[...document.querySelectorAll('[role=option]')].map(o=>o.getBoundingClientRect());return r.every((x,i)=>!i||x.top>=r[i-1].bottom-1)})()`));
  await js(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',altKey:true}))`);
  check('Alt+Left goes back', await until(`document.querySelector('.hero h1')?.textContent==='Windows'`));
  await js(`[...document.querySelectorAll('.nav')].find(b=>b.title.includes('(C:)')).click()`);
  await js(`document.querySelector('.tools input[type=checkbox]').checked||document.querySelector('.tools input[type=checkbox]').click()`);
  await until(`[...document.querySelectorAll('[role=option]')].some(o=>o.title==='System Volume Information')||(document.querySelector('.scroll').scrollBy(0,400),false)`);
  await js(`[...document.querySelectorAll('[role=option]')].find(o=>o.title==='System Volume Information')?.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
  check('restricted folder shows a clear message', await until(`document.querySelector('[role=alert]')?.textContent.includes('access')`)); await shot('denied');
  await js(`document.querySelector('.tools input[type=checkbox]').checked&&document.querySelector('.tools input[type=checkbox]').click()`);
  await nav('Home'); await sleep(1500);
  const ps = `$a=Get-CimInstance Win32_Process|Select ProcessId,ParentProcessId,PrivatePageCount;$q=@(${app.pid});$s=0;$n=0;while($q.Count){$i=$q[0];$q=@($q|Select -Skip 1);$p=$a|?{$_.ProcessId -eq $i};$s+=$p.PrivatePageCount;$n++;$q+=@($a|?{$_.ParentProcessId -eq $i}|%{$_.ProcessId})};"$n processes, $([math]::Round($s/1MB)) MB private"`;
  console.log('MEMORY', execFileSync('powershell', ['-NoProfile', '-Command', ps]).toString().trim());
  check('no page errors', !errors.length, errors.slice(0, 5).join(' | '));
} catch (e) { err = e; }
process.exit(finish(err) ? 1 : 0);
