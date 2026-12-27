// Exercises search, collections, recents and storage insights with a temporary folder and database.
// Usage: node scripts/check-library.mjs <explorerify.exe> <output folder>
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os'; import { join } from 'node:path';
import { launch, sleep } from './driver.mjs';
const root = mkdtempSync(join(tmpdir(), 'explorerify-lib-')); const f = (...p) => join(root, ...p);
mkdirSync(f('Thesis', 'Drafts'), { recursive: true }); mkdirSync(f('Archive'));
writeFileSync(f('Thesis', 'budget report.pdf'), Buffer.alloc(3e6, 1)); writeFileSync(f('Archive', 'budget copy.pdf'), Buffer.alloc(3e6, 1)); writeFileSync(f('Thesis', 'Drafts', 'budget notes.txt'), 'notes'); writeFileSync(f('Archive', 'movie.mp4'), Buffer.alloc(8e6, 2));
const { check, finish, js, until, shot, key, type, errors } = await launch(process.argv[2], process.argv[3], { root }); let err;
const has = (n) => `[...document.querySelectorAll('[role=option]')].some(o=>o.title===${JSON.stringify(n)})`; const n = `document.querySelectorAll('[role=option]').length`;
const nav = (l) => js(`[...document.querySelectorAll('.nav')].find(b=>b.title===${JSON.stringify(l)}).click()`);
const btn = (scope, t) => js(`[...document.querySelectorAll('${scope} button')].find(b=>b.textContent.startsWith(${JSON.stringify(t)})).click()`);
const find = async (q) => { await key('k', { ctrl: true }); await key('a', { ctrl: true }); await type(q); };
const menu = async (name, item) => { await js(`[...document.querySelectorAll('[role=option]')].find(o=>o.title===${JSON.stringify(name)}).dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:500,clientY:300}))`); await until(`document.querySelector('.menu')`); await btn('.menu', item); };
const hero = (t) => until(`document.querySelector('.hero h1')?.textContent===${JSON.stringify(t)}`);
try {
  await until(`[...document.querySelectorAll('.nav')].some(b=>b.title==='PDF documents')`); await sleep(800);
  await find('budget'); check('search as you type', await until(`${n}===3`)); check('files rank by match', (await js(`document.querySelector('[role=option]').title`)).startsWith('budget')); await shot('search');
  await btn('.chips', 'Documents'); check('filter chip narrows results', await until(`document.querySelector('.search input').value.includes('kind:document')`) && await js(n) === 3);
  await find('ext:pdf size:>1mb in:thesis'); check('typed filters', await until(`${n}===1`) && await js(has('budget report.pdf')));
  await menu('budget report.pdf', 'Add to collection'); await until(`document.querySelector('.choices')`); await btn('dialog footer', 'New collection'); await until(`document.querySelector('dialog input')`); await type('University Projects'); await key('Enter');
  check('creates a collection with the file', await until(`[...document.querySelectorAll('.nav')].some(b=>b.title==='University Projects')`)); await nav('University Projects'); check('collection lists the file', await hero('University Projects') && await until(has('budget report.pdf')));
  renameSync(f('Thesis', 'budget report.pdf'), f('Archive', 'final report.pdf')); await nav('Home'); await nav('University Projects'); check('collection follows a file that moved', await until(has('final report.pdf'))); await shot('collection');
  await js(`document.querySelector('[role=option]').click()`); await key('Delete'); check('Delete in a collection only removes the link', await until(`${n}===0`) && existsSync(f('Archive', 'final report.pdf')));
  await nav('PDF documents'); check('smart collection fills itself', await until(`${n}===2`)); writeFileSync(f('new.pdf'), 'x'); check('smart collection updates live', await until(has('new.pdf'), 9000));
  await menu('new.pdf', 'Add to Favorites'); await sleep(200); await nav('Favorites'); check('favorites', await until(has('new.pdf')));
  rmSync(f('new.pdf')); await nav('Home'); await nav('Favorites'); check('deleted file shows as missing', await until(`document.querySelector('[role=option]')?.textContent.includes('Missing')`)); await js(`document.querySelector('[role=option]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`); check('missing file offers choices', await until(`document.querySelector('dialog')?.textContent.includes('Locate')`)); await btn('dialog', 'Remove from list'); check('missing file can be removed', await until(`${n}===0`));
  await js(`document.querySelector('[aria-label="New smart collection"]').click()`); await until(`document.querySelector('dialog input')`); await type('Big videos'); await js(`document.querySelectorAll('dialog input')[1].focus()`); await type('kind:video size:>5mb'); check('rule preview counts matches', await until(`document.querySelector('dialog [role=status]')?.textContent.includes('Matches 1 item')`)); await key('Enter'); check('new smart collection', await hero('Big videos') && await until(has('movie.mp4')));
  await nav('Storage insights'); check('storage figures load', await until(`document.querySelector('.totals')&&!document.body.textContent.includes('Adding up files')`)); await shot('storage');
  await js(`window.__TAURI_INTERNALS__.invoke('open_item',{path:${JSON.stringify(f('Thesis'))},how:'nope'}).catch(e=>e)`).then((m) => check('unknown actions are refused', m === 'Unknown action'));
  const d = await js(`window.__TAURI_INTERNALS__.invoke('find_duplicates',{root:${JSON.stringify(root)},min:1})`); check('duplicates found by content', d.length === 1 && d[0].files.length === 2);
  await nav('Home'); await sleep(300); await shot('home'); check('no page errors', !errors.length, errors.slice(0, 4).join(' | '));
} catch (e) { err = e; await shot('error').catch(() => {}); }
const failed = finish(err); rmSync(root, { recursive: true, force: true }); process.exit(failed ? 1 : 0);
