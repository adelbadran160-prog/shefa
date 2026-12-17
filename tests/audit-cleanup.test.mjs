// Audit cleanup test. Run: node tests/audit-cleanup.test.mjs
// Six things a pharmacist sees in normal use: an invented barcode coverage
// figure, machine strings for class and manufacturer, a percentage off an
// undated baseline, savings claims against prices with no source, a bare count
// with no noun, and a profile number with nothing explaining it.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = 20000 + Math.floor(Math.random() * 20000), DPORT = PORT + 1;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.wasm': 'application/wasm', '.gz': 'application/gzip', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]);
  const f = path.join(ROOT, u === '/' ? '/index.html' : u);
  fs.readFile(f, (e, b) => { if (e) { r.writeHead(404); r.end('nf'); return; } r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); r.end(b); });
});
await new Promise(r => server.listen(PORT, '127.0.0.1', r));
const chromeBin = process.env.CHROME || ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => fs.existsSync(p));
if (!chromeBin) { console.error('FAIL: no chrome binary found'); process.exit(1); }
const chrome = spawn(chromeBin, ['--headless=new', `--remote-debugging-port=${DPORT}`, `--user-data-dir=/tmp/shefa-audit-${Date.now()}`, '--no-first-run', '--disable-gpu', '--window-size=390,900', 'about:blank'], { stdio: 'ignore' });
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
const body = async () => String(await ev('document.body.innerText') || '');
const search = async q => { await ev(`(() => { const i=document.querySelector('input[type=search]'); i.focus(); i.value=${JSON.stringify(q)}; i.dispatchEvent(new Event('input',{bubbles:true})); return 1; })()`); await sleep(1000); };
const openRow = async (q, needle) => { await search(q); await ev(`(() => { const els=[...document.querySelectorAll('div,li,a')].filter(e=>e.innerText && e.innerText.toLowerCase().includes(${JSON.stringify(needle)})); const t=els[els.length-1]; if(t) t.click(); return 1; })()`); await sleep(1400); return body(); };
const back = async () => { await ev("(() => { const b=[...document.querySelectorAll('button,a')].find(x=>/رجوع|Back/.test(x.textContent||'')); if(b) b.click(); return 1; })()"); await sleep(1100); };

// 6b + 6c: the search screen's count has a noun and the placeholder fits.
const hintLine = await ev("(() => { const d=[...document.querySelectorAll('.rs-note')].map(x=>x.innerText.trim()).find(x=>/دواء في الكتالوج/.test(x)); return d||''; })()");
console.log('hint line: ' + JSON.stringify(hintLine));
if (!hintLine) fail.push('the search screen still prints a bare count with no noun');
const ph = await ev("(() => { const i=document.querySelector('input[type=search]'); return i? i.placeholder : ''; })()");
console.log('placeholder: ' + JSON.stringify(ph) + ' length=' + String(ph).length);
if (String(ph).length > 22) fail.push('the search placeholder is still long enough to clip in elder mode: ' + ph);

// 2: class and manufacturer read as product facts, not machine strings.
const t1 = await openRow('detronin', 'detronin');
const clsRow = await ev("(() => { const r=[...document.querySelectorAll('.rs-row')].find(x=>/تصنيف الكتالوج/.test(x.innerText)); return r? r.innerText.replace(/\\n/g,' ') : ''; })()");
const mfrRow = await ev("(() => { const r=[...document.querySelectorAll('.rs-row')].find(x=>/الشركة المصنعة/.test(x.innerText)); return r? r.innerText.replace(/\\n/g,' ') : ''; })()");
console.log('class row: ' + JSON.stringify(clsRow));
console.log('manufacturer row: ' + JSON.stringify(mfrRow));
if (!clsRow) fail.push('the class row is not labelled as the catalogue class');
if (/\./.test(String(clsRow).replace('تصنيف الكتالوج', ''))) fail.push('the class row still prints dot-separated machine terms');
if (/antispasmodic|muscarinic|incontinence/i.test(String(clsRow))) fail.push('the class row still shows the raw English class terms in Arabic');
if (!mfrRow) fail.push('the manufacturer row is missing');
if (/>/.test(String(mfrRow))) fail.push('the manufacturer row still prints ">" as a separator');
if (/[a-z]/.test(String(mfrRow).split('الشركة المصنعة')[1] || '')) { if (!/[A-Z]/.test(String(mfrRow))) fail.push('the manufacturer name is not title-cased'); }
await back();

// 3: no percentage off an undated baseline.
const t2 = await openRow('panadol sinus relief', 'panadol sinus');
const hist = (t2.split('تاريخ السعر')[1] || '').slice(0, 400);
console.log('history: ' + JSON.stringify(hist.slice(0, 200)));
if (!hist) fail.push('the price history area did not render');
if (/٪/.test(hist)) fail.push('the price history still states a percentage against an undated price');
if (!/اتغير عن آخر سعر سجلناه/.test(hist)) fail.push('the price history does not say the price changed from the last recorded price');
await back();

// 4: no savings claim against prices with no source.
const t3 = await openRow('concor 5', 'concor 5');
const units = await ev("(() => [...document.querySelectorAll('[data-unit]')].map(x=>x.innerText.replace(/\\n/g,' ')))()") || [];
const badges = await ev("(() => [...document.querySelectorAll('.rs-kind')].filter(x=>/أوفر|Cheapest/.test(x.innerText)).length)()") || 0;
const sourced = await ev("(() => Object.keys(window.__SHEFA_PRICE_SOURCE||{}).length)()");
console.log('unit lines: ' + JSON.stringify(units.slice(0, 4)) + ' badges=' + badges + ' sourcedPrices=' + sourced);
if (units.some(u => /٪/.test(u))) fail.push('a unit-price line still prints a percentage against a snapshot price');
if (badges && !sourced) fail.push('a Cheapest badge is shown with no sourced price to compare against');
if (units.length && !units.some(u => /نسخة المجتمع|community snapshot/.test(u))) fail.push('the unit-price comparison does not say it is against the community snapshot');
await back();

// 6a: a card with no price prints no snapshot line.
const noPrice = await (async () => {
  await search('detrusan');
  const rows = await ev("(() => [...document.querySelectorAll('.rs-item,.rs-card')].map(x=>x.innerText))()") || [];
  const target = rows.find(r => /السعر غير متاح/.test(r));
  return target || '';
})();
if (noPrice) {
  await ev("(() => { const els=[...document.querySelectorAll('.rs-item,.rs-card')].filter(e=>/السعر غير متاح/.test(e.innerText)); const t=els[els.length-1]; if(t) t.click(); return 1; })()");
  await sleep(1400);
  const cardText = await body();
  console.log('no-price card: hasSnapshot=' + /سعر استرشادي/.test(cardText) + ' saysNotAvailable=' + /السعر غير متاح/.test(cardText));
  if (/سعر استرشادي/.test(cardText)) fail.push('a card with no price still prints the snapshot line');
  await back();
} else {
  console.log('no-price card: none found in this search');
}

// 6d: the profile number is explained.
await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>/العيلة/.test(x.textContent||'')); if(b) b.click(); return 1; })()");
await sleep(1500);
const p1 = await ev("(() => { const d=[...document.querySelectorAll('.rs-note')].map(x=>x.innerText).find(x=>/رقم الملف/.test(x)); return d||''; })()");
console.log('profile line: ' + JSON.stringify(String(p1).slice(0, 160)));
if (!/بيظهر في التنبيهات/.test(String(p1))) fail.push('the profile number is still printed with nothing explaining it');

// 1: the barcode tab invents no coverage figure.
await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>/تصوير/.test(x.textContent||'')); if(b) b.click(); return 1; })()");
await sleep(1200);
await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>/باركود/.test(x.textContent||'')); if(b) b.click(); return 1; })()");
await sleep(1200);
const bc = await body();
console.log('barcode: has39=' + /٣٩٪|39%/.test(bc) + ' saysCatalogue=' + /كتالوج شفا/.test(bc));
if (/٣٩٪|39%/.test(bc)) fail.push('the barcode tab still states a coverage percentage nothing computes');
if (!/كتالوج شفا/.test(bc)) fail.push('the barcode tab does not say what the lookup actually does');

if (fail.length) { console.log('FAIL'); fail.forEach(f => console.log(' - ' + f)); chrome.kill('SIGKILL'); server.close(); process.exit(1); }
console.log('PASS');
chrome.kill('SIGKILL'); server.close(); process.exit(0);
