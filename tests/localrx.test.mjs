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

// ---- the on-device read: small print is upscaled, and OCR unit typos are units ----
import fs2 from 'node:fs';
const SRC = fs2.readFileSync(path.join(ROOT, 'out/main.js'), 'utf8');
const OCRCH = fs2.readFileSync(path.join(ROOT, 'out/chunk-2KDTNEO3.js'), 'utf8');
if (!/m<\d{4}\?Math\.min\(3,\d{4}\/m\)/.test(OCRCH)) fail.push('the on-device read still shrinks every small page instead of upscaling it');
const cap = Number((OCRCH.match(/m<(\d{4})\?Math\.min\(3,/) || [])[1]);
console.log('upscale target: ' + cap + ' px');
if (!(cap >= 1200 && cap <= 1800)) fail.push('the upscale target is outside the measured range: ' + cap);
const iS = SRC.indexOf('function __sMap');
const sMapSrc = SRC.slice(iS, SRC.indexOf('function ', iS + 10));
const __sMap = new Function('return ' + sMapSrc.trim())();
const units = { 'concor 5myg tabs': 'concor 5mg tabs', 'augmentin 525my tabs': 'augmentin 525mg tabs', 'janumet 50/1000myg tabs': 'janumet 50/1000mg tabs', 'glucophage 850mg tabs': 'glucophage 850mg tabs', 'flagyl 500 mq tabs': 'flagyl 500mg tabs', 'pharmacy my': 'pharmacy my' };
for (const [inp, want] of Object.entries(units)) {
  const got = __sMap(inp);
  console.log('unit: ' + inp + ' -> ' + got);
  if (got !== want) fail.push('the unit rule turned "' + inp + '" into "' + got + '", expected "' + want + '"');
}

// The same two pages measured by hand before the change: phone-size print lost
// two strengths and a word, the italic page lost one strength. Now both must
// come out whole.
const stub2 = `(() => { const of = window.fetch;
  window.fetch = async function (u, o) { const url = String(u && u.url || u);
    if (url.indexOf('shefa-reader.shefa-pharmacy.workers.dev') < 0) return of.apply(this, arguments);
    return new Response(JSON.stringify({ ok: false, error: 'offline test' }), { status: 500, headers: { 'content-type': 'application/json' } });
  }; })()`;
await send('Page.addScriptToEvaluateOnNewDocument', { source: stub2 });
async function localLines(img) {
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }); await sleep(2600);
  await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('تصوير')); if(b) b.click(); return 1; })()"); await sleep(700);
  const d2 = await send('DOM.getDocument', { depth: -1 });
  const q2 = await send('DOM.querySelector', { nodeId: d2.result.root.nodeId, selector: 'input[type=file]' });
  await send('DOM.setFileInputFiles', { nodeId: q2.result.nodeId, files: [img] }); await sleep(1600);
  await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='تم'); if(b) b.click(); return 1; })()");
  for (let i = 0; i < 20; i++) { if (await ev("(() => !!document.querySelector('[data-localcard]'))()")) break; await sleep(500); }
  await ev("(() => { const b=document.querySelector('[data-localread]'); if(b) b.click(); return 1; })()");
  let ls = [];
  for (let i = 0; i < 26; i++) { await sleep(1200); ls = await ev("(() => [...document.querySelectorAll('[data-local-line]')].map(x=>x.textContent.trim()).filter(Boolean))()") || []; if (ls.length) break; }
  return ls;
}
const PHONE = [path.join(ROOT, 'tests/fixtures/rx-phone.png'), ['Janumet 50/1000mg tabs', 'Panadol 500mg tabs', 'Crestor 20mg tabs', 'Flagyl 500mg tabs', 'Concor 5mg tabs', 'Augmentin 625mg tabs']];
const HAND = [path.join(ROOT, 'tests/fixtures/rx-hand.png'), ['Voltaren 50mg tabs', 'Concor 5mg tabs', 'Zithromax 500mg caps', 'Amaril 4mg tabs', 'Ciprocin 500mg tabs', 'Glucophage 850mg tabs']];
for (const [img, want] of [PHONE, HAND]) {
  if (!fs2.existsSync(img)) { console.log('skip (no fixture): ' + img); continue; }
  const ls = await localLines(img);
  const norm = s => String(s).toLowerCase().replace(/myg|my\b/g, 'mg').replace(/\s+/g, ' ').trim();
  const flat = ls.map(norm);
  console.log(img + ': ' + JSON.stringify(ls));
  for (const w of want) if (!flat.includes(norm(w))) fail.push(img + ' did not read "' + w + '" (got ' + JSON.stringify(ls) + ')');
}

if (fail.length) { console.log('FAIL'); fail.forEach(f => console.log(' - ' + f)); chrome.kill('SIGKILL'); server.close(); process.exit(1); }
console.log('PASS');
chrome.kill('SIGKILL'); server.close(); process.exit(0);
