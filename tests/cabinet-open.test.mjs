// Home cabinet test. Run: node tests/cabinet-open.test.mjs
// A medicine saved at home must open its product card, the back control must
// return to the cabinet, Delete must stay its own control, and a saved name
// that is not in the catalogue must say so and offer a search.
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
const chrome = spawn(chromeBin, ['--headless=new', `--remote-debugging-port=${DPORT}`, `--user-data-dir=/tmp/shefa-cab-${Date.now()}`, '--no-first-run', '--disable-gpu', '--window-size=390,900', 'about:blank'], { stdio: 'ignore' });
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

const fail = [];
const seed = `(() => {
  localStorage.setItem('shefa.family.v1', JSON.stringify({profiles:[{id:'me',name:'Adel'}],active:'me'}));
  localStorage.setItem('shefa.cabinet.v1', JSON.stringify([
    {id:'a1',pid:'me',name:'panadol extra 24 f.c. tab',strength:'',form:'',exp:'2027-06'},
    {id:'a2',pid:'me',name:'zzz unknown saved medicine',strength:'',form:'',exp:'2026-11'}
  ]));
  return 1;
})()`;
await send('Page.addScriptToEvaluateOnNewDocument', { source: seed });
await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }); await sleep(3200);
await ev(seed);

async function goCabinet(lang) {
  await ev(`(() => { const b=[...document.querySelectorAll('button')].find(x=>/Family|العيلة/.test(x.textContent||'')); if(b) b.click(); return 1; })()`);
  await sleep(1200);
  await ev(`(() => { const b=[...document.querySelectorAll('button')].find(x=>/Home cabinet|صيدلية البيت/.test(x.textContent||'')); if(b) b.click(); return 1; })()`);
  await sleep(1200);
}
async function body() { return String(await ev('document.body.innerText') || ''); }
async function back() {
  await ev("(() => { const b=[...document.querySelectorAll('button,a')].find(x=>/رجوع|Back/.test(x.textContent||'')); if(b) b.click(); return 1; })()");
  await sleep(1200);
}

// Arabic pass
await goCabinet();
const cab = await body();
if (!/panadol extra 24 f\.c\. tab/.test(cab)) fail.push('the saved medicine row is not in the cabinet');
const opened = await ev("(() => { const b=document.querySelector('[data-cabopen]'); if(!b) return 'no button'; b.click(); return b.getAttribute('data-cabopen'); })()");
await sleep(1500);
const card = await body();
console.log('after tap on the saved row: ' + card.replace(/\n/g, ' | ').slice(0, 260));
if (opened === 'no button') fail.push('the saved medicine row has no control that opens it');
if (!/panadol extra 24 f\.c\. tab/i.test(card)) fail.push('tapping the saved medicine did not open its card');
if (!/المادة الفعالة|Active ingredient/.test(card)) fail.push('the opened view is not a product card');
await back();
const backInCab = await body();
if (!/أدوية البيت|Medicines at home/.test(backInCab)) fail.push('back from the card does not return to the cabinet');

// Unresolvable name: says so and offers a search
const miss = await ev("(() => { const m=document.querySelector('[data-cabmiss]'); return m?m.innerText.replace(/\\n/g,' | '):''; })()");
console.log('unresolved row: ' + miss);
if (!/مش موجود في الكتالوج/.test(String(miss))) fail.push('an unresolvable saved name does not say it is not in the catalogue');
const searched = await ev("(() => { const m=document.querySelector('[data-cabmiss]'); if(!m) return 'no note'; const b=[...m.querySelectorAll('button')].find(x=>/ابحث عنه/.test(x.textContent||'')); if(!b) return 'no button'; b.click(); return 1; })()");
await sleep(1500);
const afterSearch = await body();
const q = await ev("(() => { const i=document.querySelector('input[type=search]'); return i?i.value:''; })()");
console.log('after the search button: query=' + JSON.stringify(q) + ' tab=' + afterSearch.split('\n').slice(0, 3).join(' | '));
if (searched !== 1) fail.push('the unresolvable row offers no search');
if (!/zzz unknown saved medicine/.test(String(q))) fail.push('the search button did not carry the saved name into search');

// Delete still its own control
await goCabinet();
const del = await ev("(() => { const rows=[...document.querySelectorAll('.rs-card')].filter(x=>x.querySelector('[data-cabmiss]')); if(!rows.length) return 'no row'; const b=[...rows[0].querySelectorAll('button')].find(x=>/حذف|Delete/.test(x.textContent||'')); if(!b) return 'no delete'; b.click(); return 1; })()");
await sleep(1200);
const afterDel = await body();
if (del !== 1) fail.push('the saved row has no separate Delete control');
if (/zzz unknown saved medicine/.test(afterDel)) fail.push('Delete did not remove the saved row');
if (!/panadol extra 24 f\.c\. tab/.test(afterDel)) fail.push('Delete removed the wrong row');

// English pass
await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='English'); if(b) b.click(); return 1; })()");
await sleep(1400);
await goCabinet();
const enCab = await body();
if (!/Medicines at home/.test(enCab)) fail.push('the cabinet is not reachable in English');
const enOpen = await ev("(() => { const b=document.querySelector('[data-cabopen]'); if(!b) return 'no button'; b.click(); return 1; })()");
await sleep(1500);
const enCard = await body();
if (enOpen !== 1) fail.push('the saved row has no opener in English');
if (!/Active ingredient/.test(enCard)) fail.push('tapping the saved medicine in English did not open its card');
await back();
if (!/Medicines at home/.test(await body())) fail.push('back from the card in English does not return to the cabinet');

if (fail.length) { console.log('FAIL'); fail.forEach(f => console.log(' - ' + f)); chrome.kill('SIGKILL'); server.close(); process.exit(1); }
console.log('PASS');
chrome.kill('SIGKILL'); server.close(); process.exit(0);
