// Unconfirmed reading and feminine empties test. Run: node tests/unconfirmed.test.mjs
// Two rules from the review of c160:
// 1. A reading from a photo is shown as unconfirmed by default, whatever
//    confidence the reader claims, because handwriting reads are wrong even
//    when the model says it is sure.
// 2. An empty field agrees with its Arabic label: "المادة الفعالة" reads
//    "غير مسجلة" and "الشركة المصنعة" reads "غير معروفة", while the masculine
//    "التصنيف" keeps "غير مسجل".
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
const chrome = spawn(chromeBin, ['--headless=new', `--remote-debugging-port=${DPORT}`, `--user-data-dir=/tmp/shefa-unc-${Date.now()}`, '--no-first-run', '--disable-gpu', '--window-size=390,900', 'about:blank'], { stdio: 'ignore' });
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
// The reader is stubbed and always claims high confidence: the screen must
// still say the reading is unconfirmed.
const LINES = ['panadol 500 mg tab', 'augmentin 1 gm tab'];
const stub = `(() => { const of = window.fetch;
  window.fetch = async function (u, o) { const url = String(u && u.url || u);
    if (url.indexOf('shefa-reader.shefa-pharmacy.workers.dev') < 0) return of.apply(this, arguments);
    const drugs = ${JSON.stringify(LINES)}.map(n => ({ name: n, strength: '', confidence: 'high', form: '', expiry: '', starts: '', ends: '', letters: 0, illegible: false }));
    return new Response(JSON.stringify({ ok: true, model: 'test', result: { drugs, labs: [] } }), { status: 200, headers: { 'content-type': 'application/json' } });
  }; })()`;
await send('Page.addScriptToEvaluateOnNewDocument', { source: stub });
await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }); await sleep(3000);

async function search(q) {
  await ev(`(() => { const i=document.querySelector('input[type=search]'); i.focus(); i.value=${JSON.stringify(q)}; i.dispatchEvent(new Event('input',{bubbles:true})); return 1; })()`);
  await sleep(900);
  return String(await ev('document.body.innerText') || '');
}
async function openRow(q, needle) {
  await search(q);
  await ev(`(() => { const els=[...document.querySelectorAll('div,li,a')].filter(e=>e.innerText && e.innerText.toLowerCase().includes(${JSON.stringify(needle)})); const t=els[els.length-1]; if(!t) return 'no row'; t.click(); return 1; })()`);
  await sleep(1400);
  return String(await ev('document.body.innerText') || '');
}
async function back() {
  await ev("(() => { const b=[...document.querySelectorAll('button,a')].find(x=>/رجوع|Back/.test(x.textContent||'')); if(b) b.click(); return 1; })()");
  await sleep(1100);
}

// 1. Feminine empties on a card whose ingredient, manufacturer and class are
//    all empty in the catalogue.
const card = await openRow('irunovar', 'irunovar');
const rows = await ev("(() => [...document.querySelectorAll('.rs-row')].map(r => [...r.children].map(c => (c.innerText||'').trim()).filter(Boolean).join(' = ')))()") || [];
console.log('ar card rows: ' + rows.slice(0, 12).join(' | ').slice(0, 700));
const rowOf = lbl => rows.find(r => r.startsWith(lbl)) || '';
const ingrRow = rowOf('المادة الفعالة');
const mfrRow = rowOf('الشركة المصنعة');
const clsRow = rowOf('تصنيف') || rowOf('التصنيف');
console.log('ingredient: ' + ingrRow + ' || manufacturer: ' + mfrRow + ' || class: ' + clsRow);
if (!/غير مسجلة/.test(ingrRow)) fail.push('the empty active ingredient does not read غير مسجلة (got: ' + ingrRow + ')');
if (/غير مسجل$/.test(ingrRow)) fail.push('the empty active ingredient still reads the masculine غير مسجل');
if (!/غير معروفة/.test(mfrRow)) fail.push('the empty manufacturer does not read غير معروفة (got: ' + mfrRow + ')');
if (!/غير مسجل/.test(clsRow)) fail.push('the empty masculine class label lost its غير مسجل (got: ' + clsRow + ')');
await back();

// 2. The reading card says unconfirmed in Arabic, whatever confidence came back.
await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>/تصوير/.test(x.textContent||'')); if(b) b.click(); return 1; })()"); await sleep(800);
await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='روشتة'); if(b) b.click(); return 1; })()"); await sleep(500);
let d = await send('DOM.getDocument', { depth: -1 });
let q = await send('DOM.querySelector', { nodeId: d.result.root.nodeId, selector: 'input[type=file]' });
await send('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files: [FIXTURE] }); await sleep(1400);
await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='تم'); if(b) b.click(); return 1; })()");
for (let w = 0; w < 20000; w += 500) { const n = await ev("(() => document.body.innerText.length)()"); if (n > 400) break; await sleep(500); }
await sleep(1600);

async function checkReading(lang) {
  const heads = await ev("(() => [...document.querySelectorAll('.rs-card h3')].map(h=>h.innerText.trim()))()") || [];
  const note = String(await ev("(() => { const n=document.querySelector('[data-unconfirmed]'); return n?n.innerText:''; })()") || '');
  const body = String(await ev('document.body.innerText') || '');
  console.log(lang + ' heads: ' + JSON.stringify(heads) + ' note: ' + note.slice(0, 140));
  const head = heads.find(h => /قارئ|reader/i.test(h)) || '';
  if (lang === 'ar') {
    if (!/غير مؤكد/.test(head)) fail.push('the Arabic reading header does not say غير مؤكد (got: ' + head + ')');
    if (!note) fail.push('the Arabic reading card has no unconfirmed note');
    if (!/الخط اليدوي/.test(note)) fail.push('the Arabic note does not say handwriting is what goes wrong');
  } else {
    if (!/unconfirmed/i.test(head)) fail.push('the English reading header does not say unconfirmed (got: ' + head + ')');
    if (!note) fail.push('the English reading card has no unconfirmed note');
    if (!/unconfirmed/i.test(note)) fail.push('the English note does not say unconfirmed');
  }
  if (!/panadol 500/.test(body)) fail.push(lang + ': the stubbed reading did not reach the screen');
  if (!/augmentin 1 gm/.test(body)) fail.push(lang + ': the second stubbed line did not reach the screen');
}
await checkReading('ar');
const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
fs.writeFileSync('/tmp/unconfirmed-ar.png', Buffer.from(shot.result.data, 'base64'));
await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='English'); if(b) b.click(); return 1; })()");
await sleep(1600);
await checkReading('en');

if (fail.length) { console.log('FAIL'); fail.forEach(f => console.log(' - ' + f)); chrome.kill('SIGKILL'); server.close(); process.exit(1); }
console.log('PASS');
chrome.kill('SIGKILL'); server.close(); process.exit(0);
