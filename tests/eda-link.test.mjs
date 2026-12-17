// Official price link test. Run: node tests/eda-link.test.mjs
// Every product card must offer a way to check the authority's own price, as a
// plain link to its register search. No scraping, no data change.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = 20000 + Math.floor(Math.random() * 20000), DPORT = PORT + 1;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]);
  const f = path.join(ROOT, u === '/' ? '/index.html' : u);
  fs.readFile(f, (e, b) => { if (e) { r.writeHead(404); r.end('nf'); return; } r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); r.end(b); });
});
await new Promise(r => server.listen(PORT, '127.0.0.1', r));
const chromeBin = process.env.CHROME || ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => fs.existsSync(p));
if (!chromeBin) { console.error('FAIL: no chrome binary found'); process.exit(1); }
const chrome = spawn(chromeBin, ['--headless=new', `--remote-debugging-port=${DPORT}`, `--user-data-dir=/tmp/shefa-eda-${Date.now()}`, '--no-first-run', '--disable-gpu', '--window-size=390,900', 'about:blank'], { stdio: 'ignore' });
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
await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }); await sleep(2200);
await ev(`(() => { const i=document.querySelector('input[type=search]'); i.focus(); i.value='Concor'; i.dispatchEvent(new Event('input',{bubbles:true})); return 1; })()`);
await sleep(1000);
await ev(`(() => { const els=[...document.querySelectorAll('div,li,a')].filter(e=>e.innerText && /concor/i.test(e.innerText) && e.innerText.length<160); const t=els[els.length-1]; if(t)t.click(); return 1; })()`);
await sleep(1400);
const link = await ev(`(() => { const a=document.querySelector('[data-eda] a'); return a? a.getAttribute('href') : ''; })()`);
const text = await ev(`(() => { const e=document.querySelector('[data-eda]'); return e? e.innerText.replace(/\\n/g,' ') : ''; })()`);
console.log('href=' + link);
console.log('text=' + text);
if (!link || !link.includes('eservices.edaegypt.gov.eg')) fail.push('no link to the EDA register on the product card');
if (!text || !/هيئة الدواء|EDA/.test(text)) fail.push('the link does not say it is the authority register: ' + text);
if (fail.length) { console.log('FAIL'); fail.forEach(f => console.log(' - ' + f)); chrome.kill('SIGKILL'); server.close(); process.exit(1); }
console.log('PASS');
chrome.kill('SIGKILL'); server.close(); process.exit(0);
