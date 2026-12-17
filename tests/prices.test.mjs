// Price truth test. Run: node tests/prices.test.mjs
// A price of 7.00, 8.50 or 0.00 with no previous price behind it is a default
// fill, not a price, and must read "price not available". Round prices that do
// have history stay. The three phantom pack rows leave the catalogue, and the
// detronin syrup price comes from the source Main gave.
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
const fastum = await search('fastum 50');
console.log('fastum 50 g visible: ' + /50 gm/i.test(fastum));
if (/50 gm/i.test(fastum)) fail.push('the phantom fastum 50 g row is still in search');
const lipidnorm = await search('lipidnorm');
const lines = lipidnorm.split('\n');
const ci = lines.findIndex(l => /f\.c\./i.test(l));
const coLine = lines.slice(Math.max(0, ci - 1), ci + 6).join(' | ');
console.log('lipidnorm co line: ' + coLine);
if (!/106\.50|١٠٦[.٫]٥/.test(coLine)) fail.push('the lipidnorm co price was not set to 106.50 (line: ' + coLine + ')');
if (/24\.25|٢٤[.٫]٢٥/.test(coLine)) fail.push('the lipidnorm co row still shows the old 24.25');
const detronin = await search('detronin 0.1');
console.log('detronin line: ' + detronin.split('\n').filter(l => /detronin/i.test(l)).slice(0, 2).join(' | '));
if (!/٢٥|25/.test(detronin)) fail.push('the detronin syrup price was not set to 25');
// Price provenance: a price set from a named source must carry that source and
// date on the card, and the 30 Oct snapshot line must not stand in for it.
async function openRow(q, needle) {
  await search(q);
  const clicked = await ev(`(() => { const els=[...document.querySelectorAll('div,li,a')].filter(e=>e.innerText && e.innerText.toLowerCase().includes(${JSON.stringify(needle)})); const t=els[els.length-1]; if(!t) return 'no row'; t.click(); return t.innerText.split('\\n')[0].slice(0,60); })()`);
  await sleep(1400);
  return { clicked, text: String(await ev('document.body.innerText') || '') };
}
// The results list must not present a corrected price as if the snapshot set it.
await search('detronin');
const listText = String(await ev('document.body.innerText') || '');
console.log('list header flags a corrected price: ' + /فيه سعر معدّل/.test(listText));
if (!/فيه سعر معدّل/.test(listText)) fail.push('the results list does not flag that a corrected price is in it');
const det = await openRow('detronin 0.1', 'detronin');
const detCard = det.text.slice(0, 1400);
const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
fs.writeFileSync('/tmp/detronin-card.png', Buffer.from(shot.result.data, 'base64'));
console.log('detronin card: ' + detCard.replace(/\n/g, ' | ').slice(0, 700));
if (!/pharonline\.com/.test(detCard)) fail.push('the detronin card does not name the source of its price');
if (!/١٧ ديسمبر ٢٠٢٦|17 Dec 2026/.test(detCard)) fail.push('the detronin card does not carry the date the price was set');
if (/سعر استرشادي/.test(detCard)) fail.push('the detronin card still carries the 30 Oct snapshot line for a price set from a source');
await ev(`(() => { const b=[...document.querySelectorAll('button,a')].find(x=>/رجوع/.test(x.textContent||'')); if(b) b.click(); return 1; })()`);
await sleep(1200);
const plain = await openRow('panadol 500', 'panadol');
const plainCard = plain.text.slice(0, 1400);
console.log('plain card: ' + plainCard.replace(/\n/g,' | ').slice(0,700));
console.log('plain card has snapshot line: ' + /سعر استرشادي/.test(plainCard));
if (!/سعر استرشادي/.test(plainCard)) fail.push('a product with a snapshot price lost its snapshot line');
if (/pharonline\.com/.test(plainCard)) fail.push('a product with a snapshot price was labelled with a source it never had');
await ev(`(() => { const b=[...document.querySelectorAll('button,a')].find(x=>/رجوع/.test(x.textContent||'')); if(b) b.click(); return 1; })()`);
await sleep(1000);
const plainList = await (async () => { await search('panadol'); return String(await ev('document.body.innerText') || ''); })();
console.log('plain list flags a corrected price: ' + /فيه سعر معدّل/.test(plainList));
if (/فيه سعر معدّل/.test(plainList)) fail.push('a search with no corrected price still claims one');
if (fail.length) { console.log('FAIL'); fail.forEach(f => console.log(' - ' + f)); chrome.kill('SIGKILL'); server.close(); process.exit(1); }
console.log('PASS');
chrome.kill('SIGKILL'); server.close(); process.exit(0);
