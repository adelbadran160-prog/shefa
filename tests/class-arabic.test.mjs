// Arabic class parity test. Run: node tests/class-arabic.test.mjs
// The Arabic reader must see the same class terms in the same order as the
// English reader. A term the dictionary has no Arabic for keeps its English
// wording instead of being dropped.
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
const chrome = spawn(chromeBin, ['--headless=new', `--remote-debugging-port=${DPORT}`, `--user-data-dir=/tmp/shefa-class-${Date.now()}`, '--no-first-run', '--disable-gpu', '--window-size=390,900', 'about:blank'], { stdio: 'ignore' });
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
async function search(q) {
  await ev(`(() => { const i=document.querySelector('input[type=search]'); i.focus(); i.value=${JSON.stringify(q)}; i.dispatchEvent(new Event('input',{bubbles:true})); return 1; })()`);
  await sleep(1100);
}
async function openRow(q, needle) {
  await search(q);
  await ev(`(() => { const els=[...document.querySelectorAll('div,li,a')].filter(e=>e.innerText && e.innerText.toLowerCase().includes(${JSON.stringify(needle)})); const t=els[els.length-1]; if(!t) return 'no row'; t.click(); return 1; })()`);
  await sleep(1400);
}
async function back() {
  await ev("(() => { const b=[...document.querySelectorAll('button,a')].find(x=>/رجوع|Back/.test(x.textContent||'')); if(b) b.click(); return 1; })()");
  await sleep(1100);
}
async function classLine() {
  return String(await ev("(() => { const r=[...document.querySelectorAll('.rs-row')].find(x=>/تصنيف الكتالوج|Catalogue class/.test(x.innerText||'')); if(!r) return ''; const t=r.innerText.split('\\n').map(s=>s.trim()).filter(Boolean); return t.length>1?t.slice(1).join(' · '):t[0]; })()") || '');
}
async function lang(name) {
  await ev(`(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===${JSON.stringify(name)}); if(b) b.click(); return 1; })()`);
  await sleep(1400);
}

// Actifast: analgesic + NSAID + acetic acid derivatives.
await openRow('actifast 12.5', 'actifast');
const arCls = await classLine();
console.log('actifast class (ar): ' + arCls);
if (!/مسكن/.test(arCls)) fail.push('the Arabic class line lost مسكن');
if (!/مضاد للالتهاب غير ستيرويدي/.test(arCls)) fail.push('the Arabic class line lost the NSAID term');
if (!/مشتقات حمض الخليك/.test(arCls)) fail.push('the Arabic class line lost the acetic acid derivatives term');
const arTerms = arCls.split(' · ').map(s => s.trim()).filter(Boolean);
if (arTerms.length !== 3) fail.push('the Arabic class line shows ' + arTerms.length + ' terms instead of 3');
if (arTerms.length === 3) {
  const order = [arTerms[0].includes('مسكن'), arTerms[1].includes('ستيرويدي'), arTerms[2].includes('الخليك')];
  if (!order.every(Boolean)) fail.push('the Arabic class terms are out of order: ' + JSON.stringify(arTerms));
}
await back();

await lang('English');
await openRow('actifast 12.5', 'actifast');
const enCls = await classLine();
console.log('actifast class (en): ' + enCls);
const enTerms = enCls.split(' · ').map(s => s.trim()).filter(Boolean);
if (enTerms.length !== 3) fail.push('the English class line shows ' + enTerms.length + ' terms instead of 3');
if (enTerms.length !== arTerms.length) fail.push('Arabic shows ' + arTerms.length + ' class terms, English shows ' + enTerms.length);
await back();

// A term with no Arabic entry keeps its English wording instead of vanishing.
await openRow('glamy lab purifying foam cleanser', 'glamy lab purifying foam cleanser');
const skinAr = await classLine();
console.log('glamy class (en ui): ' + skinAr);
await back();
await lang('العربية');
await openRow('glamy lab purifying foam cleanser', 'glamy lab purifying foam cleanser');
const skinArCls = await classLine();
console.log('glamy class (ar): ' + skinArCls);
if (/skin care/i.test(skinArCls)) fail.push('the Arabic class line still shows an English term that has an Arabic word');
if (!/العناية بالبشرة/.test(skinArCls)) fail.push('a class term with a settled Arabic word is not shown in Arabic');
if (/[A-Za-z]{4,}/.test(skinArCls.replace(/Skin Care/gi, '')) && !/[\u0600-\u06FF]/.test(skinArCls)) fail.push('the Arabic class line carries no Arabic at all');
if (skinArCls.split(' · ').map(s => s.trim()).filter(Boolean).length !== skinAr.split(' · ').map(s => s.trim()).filter(Boolean).length) fail.push('the Arabic class line lost a term the English line shows');

if (fail.length) { console.log('FAIL'); fail.forEach(f => console.log(' - ' + f)); chrome.kill('SIGKILL'); server.close(); process.exit(1); }
console.log('PASS');
chrome.kill('SIGKILL'); server.close(); process.exit(0);
