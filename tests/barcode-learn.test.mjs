// Barcode learn test. Run: node tests/barcode-learn.test.mjs
// The screen promises that a code the catalogue does not know can be attached
// to a medicine once, and that this device remembers it. This test does the
// whole loop: pick from a duplicate code, pick from a new code, rescan and get
// the stored match, see the Settings counter, then Clear it back to zero.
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
const chrome = spawn(chromeBin, ['--headless=new', `--remote-debugging-port=${DPORT}`, `--user-data-dir=/tmp/shefa-bc-${Date.now()}`, '--no-first-run', '--disable-gpu', '--window-size=390,900', 'about:blank'], { stdio: 'ignore' });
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
await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }); await sleep(3200);

const fail = [];
const body = async () => String(await ev('document.body.innerText') || '');
const store = async () => JSON.parse(String(await ev("(() => localStorage.getItem('shefa_bc_v1')||'{}')()")) || '{}');
const type = (sel, val) => ev(`(() => { const i=document.querySelector('${sel}'); if(!i) return 'no input'; const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; set.call(i, ${JSON.stringify(val)}); i.dispatchEvent(new Event('input',{bubbles:true})); return 1; })()`);
const go = () => ev("(() => { const i=document.getElementById('bcnum'); if(!i) return 'no field'; const p=i.parentElement; const b=[...p.querySelectorAll('button')].find(x=>/بحث|Go/.test(x.textContent||'')); if(!b) return 'no go'; b.click(); return 1; })()");
const clickFirst = sel => ev(`(() => { const it=document.querySelector('${sel}'); if(!it) return 'none'; it.click(); return 1; })()`);
const pick = () => clickFirst('[data-bcpick]');
async function bcTab() {
  await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>/تصوير|Scan/.test(x.textContent||'')); if(b) b.click(); return 1; })()"); await sleep(800);
  await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>/^(باركود|Barcode)$/.test((x.textContent||'').trim())); if(b) b.click(); return 1; })()"); await sleep(800);
}
async function settings() {
  await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>/⚙/.test(x.textContent||'')); if(b) b.click(); return 1; })()"); await sleep(1000);
}

await bcTab();
// 1. A code the catalogue already knows with more than one product.
await bcTab();
await type('#bcnum', '6221088011113'); await go(); await sleep(2200);
let items = await ev("(() => document.querySelectorAll('.rs-item').length)()");
console.log('duplicate code rows: ' + items);
if (!items) fail.push('the duplicate code shows no products to pick from');
if ((await pick()) !== 1) fail.push('the duplicate list has nothing to pick');
await sleep(1200);
let st = await store();
console.log('after duplicate pick: ' + JSON.stringify(st));
if (!st['6221088011113'] || !st['6221088011113'].n) fail.push('picking from the duplicate list stored nothing');
console.log('after duplicate pick, store=' + JSON.stringify(await store()));

// 2. A new code, picked by typing a medicine name.
await bcTab();
await type('#bcnum', '0000000000000'); await go(); await sleep(2200);
const nb = await body();
if (!/باركود جديد|New barcode/.test(nb)) fail.push('a new code does not say it is new');
if (!(await ev("(() => !!document.getElementById('bcq'))()"))) fail.push('the new-code state offers no field to pick a medicine');
await type('#bcq', 'amaryl'); await sleep(1200);
const cands = await ev("(() => document.querySelectorAll('.rs-item').length)()");
console.log('new-code candidates: ' + cands);
if (!cands) fail.push('typing a medicine name in the new-code state shows no results');
if ((await pick()) !== 1) fail.push('the new-code results cannot be picked');
await sleep(1200);
st = await store();
console.log('after new-code pick: ' + JSON.stringify(st));
if (!st['0000000000000'] || !/amaryl/i.test(String(st['0000000000000'].n))) fail.push('picking for a new code stored nothing');

// 3. Scanning the same code again resolves to the picked product.
await bcTab();
await type('#bcnum', '0000000000000'); await go(); await sleep(2000);
const again = await body();
console.log('rescan: ' + again.replace(/\n/g, ' | ').slice(0, 220));
if (!/اتحفظ على جهازك|Saved on this device/.test(again)) fail.push('scanning the same code again does not resolve to the picked product');

// 4. Settings counter, then Clear.
await settings();
const setTxt = await body();
const m = setTxt.match(/باركودات اتعلمتها[^\d٠-٩]*([\d٠-٩]+)/) || setTxt.match(/Learned barcodes[^\d]*([\d]+)/);
console.log('settings counter: ' + (m ? m[1] : 'not found'));
if (!m) fail.push('Settings does not show a learned-barcode count');
else {
  const n = Number(String(m[1]).replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 1632)));
  if (n !== 2) fail.push('the Settings counter reads ' + n + ' after two picks');
}
const cleared = await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>/^(مسح|Clear)$/.test((x.textContent||'').trim())); if(!b) return 'no clear'; b.click(); return 1; })()");
await sleep(600);
await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>/أكيد، امسح|Yes, clear/.test(x.textContent||'')); if(b) b.click(); return 1; })()");
await sleep(900);
st = await store();
const after = await body();
console.log('after clear: store=' + JSON.stringify(st) + ' counter text=' + (after.match(/باركودات اتعلمتها[^\n]{0,20}/) || [''])[0]);
if (Object.keys(st).length) fail.push('Clear left barcode matches behind');
if (!/باركودات اتعلمتها: [٠0]|Learned barcodes: 0/.test(after)) fail.push('the counter does not go back to 0 after Clear');
if (cleared !== 1) fail.push('Settings offers no Clear control');

if (fail.length) { console.log('FAIL'); fail.forEach(f => console.log(' - ' + f)); chrome.kill('SIGKILL'); server.close(); process.exit(1); }
console.log('PASS');
chrome.kill('SIGKILL'); server.close(); process.exit(0);
