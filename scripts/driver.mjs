// Starts the real app and talks to it over WebView2's debugging port.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Every run gets its own database and browser profile, so checks never touch the real library or settings.
export async function launch(exe, out, { root, data, args = "" } = {}) {
  const own = mkdtempSync(join(tmpdir(), 'explorerify-data-')); const none = join(own, 'empty'); mkdirSync(none);
  mkdirSync(out, { recursive: true }); const port = 9333; const t0 = Date.now(); let failed = 0;
  const app = spawn(exe, { env: { ...process.env, EXPLORERIFY_DATA: data ?? own, ...(root === null ? {} : { EXPLORERIFY_ROOT: root ?? none }), WEBVIEW2_USER_DATA_FOLDER: join(own, 'web'), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} ${args}` }, stdio: 'ignore' });
  const check = (n, ok, info = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n} ${info}`); };
  const finish = (e) => { if (e) { failed++; console.log('ERROR', e.message ?? e); } app.kill(); for (let i = 0; i < 20; i++) { try { rmSync(own, { recursive: true, force: true }); break; } catch { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200); } } return failed; };
  let page; for (let i = 0; i < 225 && !page; i++) { try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((p) => p.type === 'page'); } catch { /* starting */ } if (!page) await sleep(200); }
  if (!page) { app.kill(); throw new Error('The app did not start'); }
  const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
  let id = 0; const wait = new Map(); const errors = [];
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { wait.get(d.id)(d); wait.delete(d.id); } else if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text); else if (d.method === 'Log.entryAdded' && d.params.entry.level === 'error' && !d.params.entry.url?.startsWith('http://thumb.')) errors.push(d.params.entry.text); };
  const send = (method, params = {}) => new Promise((r) => { wait.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const js = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (!r.result) throw new Error(`debugger: ${JSON.stringify(r.error)} for ${expression.slice(0, 120)}`); if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description); return r.result.result.value; };
  const until = async (e, ms = 6000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(`!!(${e})`)) return true; await sleep(40); } return false; };
  const shot = async (n) => writeFileSync(`${out}/${n}.png`, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
  const codes = { Enter: 13, Escape: 27, Delete: 46, F2: 113, ' ': 32 };
  const key = async (k, m = {}) => { const p = { key: k, code: k.length === 1 && k !== ' ' ? `Key${k.toUpperCase()}` : k === ' ' ? 'Space' : k, windowsVirtualKeyCode: codes[k] ?? k.toUpperCase().charCodeAt(0), modifiers: (m.alt ? 1 : 0) | (m.ctrl ? 2 : 0) | (m.shift ? 8 : 0), ...(k === 'Enter' ? { text: '\r' } : {}) }; await send('Input.dispatchKeyEvent', { type: 'keyDown', ...p }); await send('Input.dispatchKeyEvent', { type: 'keyUp', ...p, text: undefined }); await sleep(60); };
  const type = (text) => send('Input.insertText', { text });
  await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable'); await send('Page.bringToFront');
  return { app, t0, check, finish, js, until, shot, key, type, errors };
}
