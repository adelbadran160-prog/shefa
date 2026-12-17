// Long medicine name test. Run: node tests/long-name.test.mjs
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
const LINES = ['panadol advance 500 mg tab', 'panadol advance 500 mg 24 tabs', 'see: 2 tabs daily'];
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
await sleep(1500);

const body = String(await ev('document.body.innerText') || '');
console.log(body.split('\n').filter(Boolean).slice(6, 22).join(' | '));
if (!/panadol advance 500 mg/.test(body)) fail.push('the long medicine names do not reach the review area');
if (/panadol advance 500 mg 24 tabs/i.test(body)) fail.push('the pack count stayed inside the medicine name instead of being moved out');
const cards = await ev("(() => document.querySelectorAll('.rs-card').length)()");
console.log('cards: ' + cards);
if (cards < 1) fail.push('no card was rendered for the long names');
const rej = await ev("(() => { const m=document.querySelector('[data-rejected]'); return m?m.innerText:''; })()");
console.log('rejected notice: ' + String(rej).slice(0, 200));
if (!/see: 2 tabs daily/.test(String(rej))) fail.push('a line the reader returned but could not be used is dropped without being shown');
if (!/اكتبهم بنفسك|Type them in the box/.test(String(rej))) fail.push('the rejected line is shown without a way to type it instead');

// English wording of the same notice.
await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='English'); if(b) b.click(); return 1; })()");
await sleep(1500);
const enRej = await ev("(() => { const m=document.querySelector('[data-rejected]'); return m?m.innerText:''; })()");
console.log('rejected notice (en): ' + String(enRej).slice(0, 200));
if (!/could not use as a medicine name/.test(String(enRej))) fail.push('the English rejected-line notice is missing');

// The pack the reader stated narrows the suggestions; without one, both are offered.
async function runOne(line) {
  const st = `(() => { const of = window.fetch;
  window.fetch = async function (u, o) { const url = String(u && u.url || u);
    if (url.indexOf('shefa-reader.shefa-pharmacy.workers.dev') < 0) return of.apply(this, arguments);
    const drugs = [${JSON.stringify(line)}].map(n => ({ name: n, strength: '', confidence: 'high', form: '', expiry: '', starts: '', ends: '', letters: 0, illegible: false }));
    return new Response(JSON.stringify({ ok: true, model: 'test', result: { drugs, labs: [] } }), { status: 200, headers: { 'content-type': 'application/json' } });
  }; })()`;
  await send('Page.addScriptToEvaluateOnNewDocument', { source: st });
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }); await sleep(2800);
  await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>/تصوير/.test(x.textContent||'')); if(b) b.click(); return 1; })()"); await sleep(700);
  const d2 = await send('DOM.getDocument', { depth: -1 });
  const q2 = await send('DOM.querySelector', { nodeId: d2.result.root.nodeId, selector: 'input[type=file]' });
  await send('DOM.setFileInputFiles', { nodeId: q2.result.nodeId, files: [FIXTURE] }); await sleep(1200);
  await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='تم'); if(b) b.click(); return 1; })()");
  for (let w = 0; w < 20000; w += 500) { const n = await ev("(() => document.body.innerText.length)()"); if (n > 400) break; await sleep(500); }
  await sleep(1500);
  return String(await ev('document.body.innerText') || '');
}
const withPack = await runOne('panadol advance 500 mg 24 tabs');
const off24 = /بانادول ادفانس 500مجم 24 قرص/.test(withPack);
const off48 = /بانادول ادفانس 500مجم 48 قرص/.test(withPack);
console.log('24 pack stated -> 24 offered: ' + off24 + ', 48 offered: ' + off48);
if (!off24) fail.push('the pack the reader stated (24) is not offered');
if (off48) fail.push('the 48 pack is still offered although the reader stated 24');
const noPack = await runOne('panadol advance 500 mg');
console.log('no pack stated -> 24 offered: ' + /بانادول ادفانس 500مجم 24 قرص/.test(noPack) + ', 48 offered: ' + /بانادول ادفانس 500مجم 48 قرص/.test(noPack));
if (!/بانادول ادفانس 500مجم 48 قرص/.test(noPack)) fail.push('without a stated pack the suggestion list was narrowed anyway');


if (fail.length) { console.log('FAIL'); fail.forEach(f => console.log(' - ' + f)); chrome.kill('SIGKILL'); server.close(); process.exit(1); }
console.log('PASS');
chrome.kill('SIGKILL'); server.close(); process.exit(0);
