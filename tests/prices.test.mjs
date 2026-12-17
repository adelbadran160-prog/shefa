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
if (/50 gm/i.test(fastum)) fail.push('the phantom fastum 50 g row is still in search');

// Both prices are settled by the EDA register and pharonline, so no product is
// in the disputed state now; the disputed path itself stays in the code.
const src = fs.readFileSync(path.join(ROOT, 'out/main.js'), 'utf8');
if (!src.includes('data-price-disputed')) fail.push('the disputed-price path was removed from the code instead of being left empty');
// detronin and lipidnorm are settled by the register's own record, so each card
// names the registration number, the date it was read and the listing it matches.
const disputedNow = await ev("(() => Object.keys(window.__SHEFA_PRICE_DISPUTED||{}))()");
console.log('disputed entries: ' + JSON.stringify(disputedNow));
if (disputedNow && disputedNow.length) fail.push('a settled price is still in the disputed state: ' + JSON.stringify(disputedNow));

const detList = await search('detronin');
console.log('detronin list: ' + detList.split('\n').slice(8, 12).join(' | '));
if (!/٢٥|25/.test(detList)) fail.push('the detronin price 25 is not in the list');
const det = await openRow('detronin 0.1', 'detronin');
const detCard = det.text.slice(0, 1800);
console.log('detronin card: ' + detCard.replace(/\n/g, ' | ').slice(0, 800));
const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
fs.writeFileSync('/tmp/detronin-card.png', Buffer.from(shot.result.data, 'base64'));
if (!/٢٥ ج\.م|25 EGP/.test(detCard)) fail.push('the detronin card does not show 25.00');
if (!/تسجيل رقم ٢٢٩٧٢/.test(detCard)) fail.push('the detronin source line does not carry registration no. 22972');
if (!/مقروء ١٧ ديسمبر ٢٠٢٦/.test(detCard)) fail.push('the detronin source line does not carry the date it was read');
if (!/pharonline\.com/.test(detCard)) fail.push('the detronin source line does not say which listing it matches');
if (!/لسه كاتبة ٨٫٥٠/.test(detCard)) fail.push('the detronin card does not warn that older lists still show 8.50');
if (/سعر استرشادي/.test(detCard)) fail.push('the detronin card still carries the 30 Oct snapshot line');
if (/محل خلاف/.test(detCard)) fail.push('the detronin card says the price is in dispute; it is settled');
await back();

const lipList = await search('lipidnorm');
console.log('lipidnorm list: ' + lipList.split('\n').slice(8, 13).join(' | '));
if (!/٣٠|30/.test(lipList)) fail.push('the lipidnorm co row does not show the registered 30-tablet pack');
if (!/١٠٦[.٫]٥|106\.50/.test(lipList)) fail.push('the lipidnorm co price 106.50 is not in the list');
const lip = await openRow('lipidnorm', 'lipidnorm');
const lipCard = lip.text.slice(0, 1800);
console.log('lipidnorm card: ' + lipCard.replace(/\n/g, ' | ').slice(0, 700));
if (!/١٠٦[.٫]٥|106\.50/.test(lipCard)) fail.push('the lipidnorm co card does not show 106.50');
if (!/تسجيل رقم ٢٧٥٧٨/.test(lipCard)) fail.push('the lipidnorm source line does not carry registration no. 27578');
if (!/pharonline\.com/.test(lipCard)) fail.push('the lipidnorm source line does not say which listing it matches');
if (/محل خلاف/.test(lipCard)) fail.push('the lipidnorm card says the price is in dispute; it is settled');
await back();

// A product with one undisputed snapshot price keeps its number and its line.
const plain = await openRow('panadol 500', 'panadol');
const plainCard = plain.text.slice(0, 1600);
console.log('plain card: ' + plainCard.replace(/\n/g, ' | ').slice(0, 500));
if (!/سعر استرشادي/.test(plainCard)) fail.push('a product with a snapshot price lost its snapshot line');
if (/سجل هيئة الدواء وpharonline/.test(plainCard)) fail.push('a snapshot price was labelled with a source it never had');
if (!/ج\.م/.test(plainCard)) fail.push('a product with a snapshot price lost its number');
await back();

// The same source line in English.
await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='English'); if(b) b.click(); return 1; })()");
await sleep(1400);
const detEn = await openRow('detronin 0.1', 'detronin');
const enText = detEn.text.slice(0, 1800);
console.log('english detronin card: ' + enText.replace(/\n/g, ' | ').slice(0, 600));
if (!/Price from the EDA register — registration no\. 22972 — read 17 Dec 2026, matching pharonline\.com/.test(enText)) fail.push('the English detronin source line is missing or malformed');
if (!/Some older price lists still show 8\.50/.test(enText)) fail.push('the English detronin card does not warn about older lists');
if (!/\b25\b/.test(enText)) fail.push('the English card does not show the price');
if (/dispute/i.test(enText)) fail.push('the English card says the price is in dispute');
await back();
const lipEn = await openRow('lipidnorm', 'lipidnorm');
const lipEnText = lipEn.text.slice(0, 1800);
console.log('english lipidnorm card: ' + lipEnText.replace(/\n/g, ' | ').slice(0, 500));
if (!/registration no\. 27578/.test(lipEnText)) fail.push('the English lipidnorm source line does not carry its registration number');
if (!/106\.50|106\.5/.test(lipEnText)) fail.push('the English lipidnorm card does not show the price');

if (fail.length) { console.log('FAIL'); fail.forEach(f => console.log(' - ' + f)); chrome.kill('SIGKILL'); server.close(); process.exit(1); }
console.log('PASS');
chrome.kill('SIGKILL'); server.close(); process.exit(0);
