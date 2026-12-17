// Unread line rows test. Run: node tests/unread-rows.test.mjs
// A line the reader returns is never dropped without the screen saying so. A
// name with a trailing form or pack word keeps the medicine name and moves the
// rest out of it, and a line that cannot be used is shown with its text and a
// way to type it instead of leaving the review area empty.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const FIXTURE = path.join(ROOT, 'tests/fixtures/synthetic.png');
const PORT = 20000 + Math.floor(Math.random() * 20000), DPORT = PORT + 1;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.gz': 'application/gzip', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]);
  const f = path.join(ROOT, u === '/' ? '/index.html' : u);
  fs.readFile(f, (e, b) => { if (e) { r.writeHead(404); r.end('nf'); return; } r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); r.end(b); });
});
await new Promise(r => server.listen(PORT, '127.0.0.1', r));
const chromeBin = process.env.CHROME || ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => fs.existsSync(p));
if (!chromeBin) { console.error('FAIL: no chrome binary found'); process.exit(1); }
const chrome = spawn(chromeBin, ['--headless=new', `--remote-debugging-port=${DPORT}`, `--user-data-dir=/tmp/shefa-ln-${Date.now()}`, '--no-first-run', '--disable-gpu', '--window-size=390,900', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 80 && !wsUrl; i++) { try { const l = await (await fetch(`http://127.0.0.1:${DPORT}/json/list`)).json(); wsUrl = l.find(t => t.type === 'page')?.webSocketDebuggerUrl; } catch {} if (!wsUrl) await sleep(250); }
if (!wsUrl) { console.error('FAIL: chrome did not start'); chrome.kill('SIGKILL'); server.close(); process.exit(1); }
const ws = new WebSocket(wsUrl);
await new Promise(r => ws.addEventListener('open', r));
let id = 0; const pend = new Map();
ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); return r.result?.result?.value; };
await send('Page.enable'); await send('Runtime.enable'); await send('DOM.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });

const fail = [];
const LINES = ['panadol advance 500 mg', 'note: take after food', 'see below -> continue', 'zafronil هذا غير موجود بصيغة واضحة'];
const stub = `(() => { const of = window.fetch;
  window.fetch = async function (u, o) { const url = String(u && u.url || u);
    if (url.indexOf('shefa-reader.shefa-pharmacy.workers.dev') < 0) return of.apply(this, arguments);
    const drugs = ${JSON.stringify(LINES)}.map(n => ({ name: n, strength: '', confidence: 'high', form: '', expiry: '', starts: '', ends: '', letters: 0, illegible: false }));
    return new Response(JSON.stringify({ ok: true, model: 'test', result: { drugs, labs: [] } }), { status: 200, headers: { 'content-type': 'application/json' } });
  }; })()`;
await send('Page.addScriptToEvaluateOnNewDocument', { source: stub });
await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }); await sleep(2800);
await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>/تصوير/.test(x.textContent||'')); if(b) b.click(); return 1; })()"); await sleep(700);
const d = await send('DOM.getDocument', { depth: -1 });
const q = await send('DOM.querySelector', { nodeId: d.result.root.nodeId, selector: 'input[type=file]' });
await send('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files: [FIXTURE] }); await sleep(1200);
await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='تم'); if(b) b.click(); return 1; })()");
for (let w = 0; w < 20000; w += 500) { const n = await ev("(() => document.body.innerText.length)()"); if (n > 400) break; await sleep(500); }
await sleep(1600);

async function check(lang) {
  const inputs = await ev("(() => document.querySelectorAll('[data-unread]').length)()");
  const texts = await ev("(() => [...document.querySelectorAll('[data-unreadtext]')].map(x=>x.innerText.trim()))()") || [];
  const tags = await ev("(() => (document.body.innerText.match(/مش متأكد|Not sure/g)||[]).length)()");
  const banner = String(await ev("(() => { const m=document.querySelector('[data-rejected]'); return m?m.innerText:''; })()") || '');
  console.log(lang + ': inputs=' + inputs + ' texts=' + JSON.stringify(texts) + ' notsure=' + tags + ' banner=' + banner.slice(0, 120));
  if (inputs !== 3) fail.push(lang + ': ' + inputs + ' unread rows for three unusable lines, expected 3');
  if (texts.length !== 3) fail.push(lang + ': the unread rows do not each carry their line text');
  if (!texts.some(t => /take after food/.test(t)) || !texts.some(t => /see below/.test(t)) || !texts.some(t => /zafronil/.test(t))) fail.push(lang + ': the unread rows do not name the line each one belongs to');
  if (tags !== 0) fail.push(lang + ': a false "not sure" tag is on the unread rows (' + tags + ')');
  if (lang === 'ar') { if (!/تحت/.test(banner)) fail.push('the banner does not point at the boxes below it'); }
  else { if (!/boxes below/.test(banner)) fail.push('the English banner does not point at the boxes below it'); }
}
await check('ar');
await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='English'); if(b) b.click(); return 1; })()");
await sleep(1600);
await check('en');

if (fail.length) { console.log('FAIL'); fail.forEach(f => console.log(' - ' + f)); chrome.kill('SIGKILL'); server.close(); process.exit(1); }
console.log('PASS');
chrome.kill('SIGKILL'); server.close(); process.exit(0);
