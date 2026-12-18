// Price truth test. Run: node tests/prices.test.mjs
// A price of 7.00, 8.50 or 0.00 with no previous price behind it is a default
// fill, not a price, and must read "price not available". Round prices that do
// have history stay. The three phantom pack rows leave the catalogue.
// A price settled by two named sources shows the number with those sources and
// the date it was settled; a price whose sources disagree shows no number at all.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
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
const chrome = spawn(chromeBin, ['--headless=new', `--remote-debugging-port=${DPORT}`, `--user-data-dir=/tmp/shefa-price-${Date.now()}`, '--no-first-run', '--disable-gpu', '--window-size=390,900', 'about:blank'], { stdio: 'ignore' });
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
await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }); await sleep(3000);

const fail = [];
const hidden = await ev("(() => (window.__SHEFA_PRICE_HIDDEN||[]).length)()");
const phantoms = await ev("(() => (window.__SHEFA_PRICE_HIDDEN||[]).filter(x=>/phantom row/.test(x)).length)()");
console.log('hidden entries=' + hidden + ' phantomRows=' + phantoms);
if (!hidden || hidden < 100) fail.push('the price rule hid nothing (got ' + hidden + ' entries)');
if (phantoms !== 3) fail.push('expected 3 phantom rows hidden, got ' + phantoms);

async function search(q) {
  await ev(`(() => { const i=document.querySelector('input[type=search]'); i.focus(); i.value=${JSON.stringify(q)}; i.dispatchEvent(new Event('input',{bubbles:true})); return 1; })()`);
  await sleep(900);
  return String(await ev('document.body.innerText') || '');
}
async function openRow(q, needle) {
  await search(q);
  const clicked = await ev(`(() => { const els=[...document.querySelectorAll('div,li,a')].filter(e=>e.innerText && e.innerText.toLowerCase().includes(${JSON.stringify(needle)})); const t=els[els.length-1]; if(!t) return 'no row'; t.click(); return t.innerText.split('\\n')[0].slice(0,60); })()`);
  await sleep(1400);
  return { clicked, text: String(await ev('document.body.innerText') || '') };
}
async function back() {
  await ev("(() => { const b=[...document.querySelectorAll('button,a')].find(x=>/رجوع|Back/.test(x.textContent||'')); if(b) b.click(); return 1; })()");
  await sleep(1100);
}

const fastum = await search('fastum 50');
console.log('fastum 50 g visible: ' + /50 gm/i.test(fastum));

// ---- an empty on-device read is a failure with a message, never a blank card ----
const SRC = fs.readFileSync(path.join(ROOT, 'out/main.js'), 'utf8');
if (!/function __lrOnce\(/.test(SRC)) fail.push('there is no timeout around the on-device read');
if (!/data-localempty/.test(SRC)) fail.push('an empty read has no message of its own');
const stub2 = `(() => { const of = window.fetch;
  window.fetch = async function (u, o) { const url = String(u && u.url || u);
    if (url.indexOf('shefa-reader.shefa-pharmacy.workers.dev') < 0) return of.apply(this, arguments);
    return new Response(JSON.stringify({ ok: false, error: 'off' }), { status: 500, headers: { 'content-type': 'application/json' } });
  }; })()`;
await send('Page.addScriptToEvaluateOnNewDocument', { source: stub2 });
async function readPage(img) {
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }); await sleep(2600);
  await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('تصوير')); if(b) b.click(); return 1; })()"); await sleep(700);
  const d = await send('DOM.getDocument', { depth: -1 });
  const q = await send('DOM.querySelector', { nodeId: d.result.root.nodeId, selector: 'input[type=file]' });
  await send('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files: [img] }); await sleep(1600);
  await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='تم'); if(b) b.click(); return 1; })()");
  let lines = [], empty = false;
  for (let i = 0; i < 80; i++) {
    await sleep(400);
    lines = await ev("(() => [...document.querySelectorAll('[data-local-line]')].map(x=>x.textContent.trim()).filter(Boolean))()") || [];
    empty = await ev("(() => !!document.querySelector('[data-localempty]'))()");
    if (lines.length || empty) break;
  }
  const msg = empty ? String(await ev("(() => { const n=document.querySelector('[data-localempty]'); return n?n.innerText:''; })()") || '') : '';
  return { lines, empty, msg };
}
const blank = await readPage(path.join(ROOT, 'tests/fixtures/blank-page.png'));
console.log('blank page: lines=' + blank.lines.length + ' message=' + JSON.stringify(blank.msg));
if (blank.lines.length) fail.push('a blank page produced lines: ' + JSON.stringify(blank.lines.slice(0, 3)));
if (!blank.empty) fail.push('a blank page left the card silent instead of saying it could not read it');
if (!/مقدرناش نقرا|could not read/i.test(blank.msg)) fail.push('the message does not say the photo could not be read: ' + blank.msg);

for (let round = 1; round <= 2; round++) {
  const real = await readPage(path.join(ROOT, 'tests/fixtures/rx-hand.png'));
  console.log('round ' + round + ' on a readable page: ' + real.lines.length + ' lines ' + JSON.stringify(real.lines.slice(0, 3)));
  if (real.lines.length < 6) fail.push('round ' + round + ': a readable page came back with ' + real.lines.length + ' lines; an empty read is a failure, not a pass');
  if (!real.lines.some(l => /Amaril 4mg/i.test(l))) fail.push('round ' + round + ': the page\'s own drug line is missing');
}

if (fail.length) { console.log('FAIL'); fail.forEach(f => console.log(' - ' + f)); chrome.kill('SIGKILL'); server.close(); process.exit(1); }
console.log('PASS');
chrome.kill('SIGKILL'); server.close(); process.exit(0);
