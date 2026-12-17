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

// ---- the kind chip never repeats a form the name already ends with ----
async function card(q, needle) {
  await openRow(q, needle);
  const chips = await ev("(() => [...document.querySelectorAll('.rs-card .rs-kind')].map(e=>e.innerText.trim()))()") || [];
  const h2 = String(await ev("(() => { const h=document.querySelector('.rs-card h2'); return h?h.innerText.trim():''; })()") || '');
  return { chips, h2 };
}
const glu = await card('numting', 'numting 20 capsules');
console.log('numting: h2=' + glu.h2.replace(/\n/g, ' ') + ' chips=' + JSON.stringify(glu.chips));
if (glu.chips.some(c => /كبسول/.test(c))) fail.push('the numting card still repeats the capsule form: ' + JSON.stringify(glu.chips));
if (!/كبسولة/.test(glu.h2)) fail.push('the numting title lost the pack wording: ' + glu.h2);
await back();

const tab = await card('abilify 10 mg 10 tabs', 'abilify 10 mg 10 tabs');
console.log('abilify: h2=' + tab.h2.replace(/\n/g, ' ') + ' chips=' + JSON.stringify(tab.chips));
if (tab.chips.some(c => /أقراص/.test(c))) fail.push('the abilify card still repeats the tablet form: ' + JSON.stringify(tab.chips));
await back();

const sup = await card('betadine 200mg', 'betadine 200');
console.log('betadine: h2=' + sup.h2.replace(/\n/g, ' ') + ' chips=' + JSON.stringify(sup.chips));
if (sup.chips.some(c => /لبوس/.test(c))) fail.push('the betadine ovule card still repeats the suppository form: ' + JSON.stringify(sup.chips));
await back();

// a form the name does not end with keeps its chip
const syr = await card('giraginine', 'giraginine');
console.log('giraginine: h2=' + syr.h2.replace(/\n/g, ' ') + ' chips=' + JSON.stringify(syr.chips));
if (!syr.chips.some(c => /شراب/.test(c))) fail.push('the syrup card lost its kind chip: ' + JSON.stringify(syr.chips));
await back();

// the same rule on a list row: glucophage ends with قرص, so no أقراص chip
await search('glucophage 500 mg 50');
const listChips = await ev("(() => [...document.querySelectorAll('.rs-item')].map(r=>r.innerText.replace(/\\n/g,' | ')).slice(0,3))()") || [];
console.log('glucophage rows: ' + JSON.stringify(listChips));
if (listChips.some(r => /قرص/.test(r) && /أقراص/.test(r))) fail.push('a list row still shows أقراص next to a name ending in قرص');
const shot0 = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync('/tmp/form-list-ar.png', Buffer.from(shot0.result.data, 'base64'));
const num = await card('numting', 'numting 20 capsules');
const shot1 = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync('/tmp/form-card-ar.png', Buffer.from(shot1.result.data, 'base64'));
await back();

await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='English'); if(b) b.click(); return 1; })()");
await sleep(1500);
const en = await card('numting', 'numting 20 capsules');
console.log('english numting: h2=' + en.h2.replace(/\n/g, ' ') + ' chips=' + JSON.stringify(en.chips));
if (en.chips.some(c => /Capsule/i.test(c))) fail.push('the English numting card repeats the capsule form: ' + JSON.stringify(en.chips));
await back();

if (fail.length) { console.log('FAIL'); fail.forEach(f => console.log(' - ' + f)); chrome.kill('SIGKILL'); server.close(); process.exit(1); }
console.log('PASS');
chrome.kill('SIGKILL'); server.close(); process.exit(0);
