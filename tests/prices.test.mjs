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
// Disputed prices: the sources disagree, so no number is displayed. The old
// snapshot number and the single-shop number both stop being shown.
const disputed = await ev("(() => Object.keys(window.__SHEFA_PRICE_DISPUTED||{}))()");
console.log('disputed entries: ' + JSON.stringify(disputed));
if (!disputed || !disputed.includes('detronin 0.1% syrup 120ml')) fail.push('detronin is not in the disputed state');
if (!disputed || !disputed.includes('lipidnorm co 10/10mg 10 f.c. tabs')) fail.push('lipidnorm co is not in the disputed state');
async function openRow(q, needle) {
  await search(q);
  const clicked = await ev(`(() => { const els=[...document.querySelectorAll('div,li,a')].filter(e=>e.innerText && e.innerText.toLowerCase().includes(${JSON.stringify(needle)})); const t=els[els.length-1]; if(!t) return 'no row'; t.click(); return t.innerText.split('\\n')[0].slice(0,60); })()`);
  await sleep(1400);
  return { clicked, text: String(await ev('document.body.innerText') || '') };
}
async function back() {
  await ev("(() => { const b=[...document.querySelectorAll('button,a')].find(x=>/رجوع/.test(x.textContent||'')); if(b) b.click(); return 1; })()");
  await sleep(1200);
}
const lipidnorm = await search('lipidnorm');
console.log('lipidnorm list: ' + lipidnorm.split('\n').slice(8, 12).join(' | '));
if (/١٠٦[.٫]٥/.test(lipidnorm)) fail.push('the lipidnorm co price still shows 106.50 in the list');
if (/٢٤[.٫]٢٥/.test(lipidnorm)) fail.push('the lipidnorm co price still shows 24.25 in the list');
const detronin = await search('detronin 0.1');
if (/٢٥ ج/.test(detronin)) fail.push('the detronin price still shows 25 in the list');
const det = await openRow('detronin 0.1', 'detronin');
const detCard = det.text.slice(0, 1600);
const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
fs.writeFileSync('/tmp/detronin-card.png', Buffer.from(shot.result.data, 'base64'));
console.log('detronin card: ' + detCard.replace(/\n/g, ' | ').slice(0, 800));
const flagged = await ev("(() => !!document.querySelector('[data-price-disputed]'))()");
console.log('disputed line on the card: ' + flagged);
if (!flagged) fail.push('the detronin card does not say the sources disagree');
const priceLine = await ev("(() => { const el=document.querySelector('[data-price-disputed]'); return el? el.textContent.trim() : ''; })()");
console.log('price line: ' + priceLine);
if (!/السعر محل خلاف/.test(String(priceLine))) fail.push('the price line does not say the price is in dispute (got: ' + priceLine + ')');
if (/غير متاح|not available/.test(String(priceLine))) fail.push('the disputed price still reads as a missing price');
if (!/السعر محل خلاف بين المصادر، مفيش رقم متفق عليه/.test(detCard)) fail.push('the history area does not carry the disputed wording');
if (!/pharonline/.test(detCard)) fail.push('the history area does not list the sources we hold');
if (!/١٧ ديسمبر ٢٠٢٦|2026-12-17/.test(detCard)) fail.push('the source list drops the date of the dated source');
if (!/سجل هيئة الدواء/.test(detCard)) fail.push('the disputed area does not link the authority register');
const chart = await ev("(() => !!document.querySelector('[data-ph=\"chart\"]'))()");
console.log('chart on a disputed card: ' + chart);
if (chart) fail.push('a disputed price still draws a price chart');
if (/٢٥ ج/.test(detCard)) fail.push('the detronin card still shows a price number');
if (/سعر استرشادي/.test(detCard)) fail.push('the detronin card still carries the 30 Oct snapshot line');
// The source rows are read by a pharmacist: readable, dated, deduplicated.
const srcRows = await ev("(() => [...document.querySelectorAll('[data-price-source]')].map(x=>x.innerText.replace(/\\n/g,' ').trim()))()") || [];
console.log('source rows: ' + JSON.stringify(srcRows));
if (srcRows.length !== 2) fail.push('expected 2 distinct source rows after deduplication, got ' + srcRows.length);
if (srcRows.length && !/pharonline\.com/.test(srcRows[0])) fail.push('the first source row does not name pharonline.com');
if (srcRows.length && !/١٧ ديسمبر ٢٠٢٦/.test(srcRows[0])) fail.push('the dated source row does not show a readable Arabic date');
if (srcRows.length > 1 && !/بدون تاريخ/.test(srcRows[1])) fail.push('the undated source row does not say the date is missing');
if (srcRows.length > 1 && !/بيانات مجتمعية/.test(srcRows[1])) fail.push('the Arabic card does not localize the community source name');
if (srcRows.some(r => /community source/.test(r))) fail.push('the Arabic card still shows the raw English source name');
if (srcRows.some(r => /٢٥|85|١٠٦/.test(r))) fail.push('a source row shows a price number');
if (/لا يوجد سعر سابق مسجل|no earlier price is recorded/.test(detCard)) fail.push('the disputed card still says no earlier price is recorded, which is the wrong reason for a disputed price');
await back();
const lip = await openRow('lipidnorm', 'lipidnorm');
const lipCard = lip.text.slice(0, 1600);
console.log('lipidnorm card: ' + lipCard.replace(/\n/g, ' | ').slice(0, 800));
if (!/السعر محل خلاف/.test(lipCard)) fail.push('the lipidnorm co price line does not say the price is in dispute');
if (!/السعر محل خلاف بين المصادر/.test(lipCard)) fail.push('the lipidnorm co history area does not carry the disputed wording');
const lipRows = await ev("(() => [...document.querySelectorAll('[data-price-source]')].map(x=>x.innerText.replace(/\\n/g,' ').trim()))()") || [];
console.log('lipidnorm source rows: ' + JSON.stringify(lipRows));
if (!lipRows.some(r => /نسخة ٣٠ أكتوبر ٢٠٢٦/.test(r))) fail.push('the Arabic card does not localize the snapshot source label');
if (lipRows.some(r => /snapshot 30 oct/i.test(r))) fail.push('the Arabic card still shows the raw snapshot source label');
if (/١٠٦[.٫]٥|106\.50/.test(lipCard)) fail.push('the lipidnorm co card still shows 106.50');
if (/٢٤[.٫]٢٥|24\.25/.test(lipCard)) fail.push('the lipidnorm co card still shows 24.25');
if (!/السعر محل خلاف بين المصادر/.test(lipCard)) fail.push('the lipidnorm co card does not say the sources disagree');
await back();
// A product with one undisputed snapshot price keeps its number and its line.
const plain = await openRow('panadol 500', 'panadol');
const plainCard = plain.text.slice(0, 1600);
console.log('plain card: ' + plainCard.replace(/\n/g, ' | ').slice(0, 500));
if (!/سعر استرشادي/.test(plainCard)) fail.push('a product with a snapshot price lost its snapshot line');
if (/مصادر السعر مختلفة/.test(plainCard)) fail.push('an undisputed price was marked as disputed');
if (!/ج\.م/.test(plainCard)) fail.push('a product with a snapshot price lost its number');
await back();
// The same rows in English, from the same records.
await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='English'); if(b) b.click(); return 1; })()");
await sleep(1400);
const detEn = await openRow('detronin 0.1', 'detronin');
const enRows = await ev("(() => [...document.querySelectorAll('[data-price-source]')].map(x=>x.innerText.replace(/\\n/g,' ').trim()))()") || [];
console.log('english source rows: ' + JSON.stringify(enRows));
if (!enRows.length || !/17 Dec 2026/.test(enRows[0])) fail.push('the English source row does not show a readable English date');
if (enRows.length > 1 && !/no date/.test(enRows[1])) fail.push('the English undated source row does not say the date is missing');
if (enRows.length > 1 && !/Community source/.test(enRows[1])) fail.push('the English card does not show the community source label');
if (/بدون تاريخ|ديسمبر/.test(String(enRows.join(' ')))) fail.push('the English card still shows Arabic in its source rows');
if (!/Price in dispute/.test(detEn.text)) fail.push('the English card does not say the price is in dispute');
await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='العربية'); if(b) b.click(); return 1; })()");
await sleep(1400);
if (fail.length) { console.log('FAIL'); fail.forEach(f => console.log(' - ' + f)); chrome.kill('SIGKILL'); server.close(); process.exit(1); }
console.log('PASS');
chrome.kill('SIGKILL'); server.close(); process.exit(0);
