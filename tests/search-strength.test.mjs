// Search strength ranking test. Run: node tests/search-strength.test.mjs
// Searching "اوجمنتين ١ جم" returned the 375 mg pack above the exact 1 g pack.
// An exact strength match in the query must rank above a different strength of
// the same brand, in both languages, and nothing may be dropped or merged.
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
const chrome = spawn(chromeBin, ['--headless=new', `--remote-debugging-port=${DPORT}`, `--user-data-dir=/tmp/shefa-rank-${Date.now()}`, '--no-first-run', '--disable-gpu', '--window-size=390,900', 'about:blank'], { stdio: 'ignore' });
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
async function search(q) {
  await ev(`(() => { const i=document.querySelector('input[type=search]'); i.focus(); i.value=${JSON.stringify(q)}; i.dispatchEvent(new Event('input',{bubbles:true})); return 1; })()`);
  await sleep(1000);
  const out = await ev("(() => { const t=document.body.innerText.split('\\n').map(x=>x.trim()).filter(Boolean); const i=t.findIndex(x=>/نتيجة|results/.test(x)); const head=t[i]||''; const rows=[]; for(let j=i+1;j<t.length;j++){ if(/·/.test(t[j]) && /amoxicillin|paracetamol|augmentin|panadol/i.test(t[j])) rows.push(t[j]); if(rows.length>=12) break; } return {head, rows}; })()");
  return out || { head: '', rows: [] };
}
await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }); await sleep(2800);

const ar = await search('اوجمنتين ١ جم');
const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
fs.writeFileSync('/tmp/search-strength.png', Buffer.from(shot.result.data, 'base64'));
console.log('ar head: ' + ar.head);
console.log('ar rows: ' + JSON.stringify(ar.rows.slice(0, 4)));
if (!ar.rows.length) fail.push('the Arabic strength query returned no rows, so nothing was verified');
if (ar.rows.length && !/1\s*(gm|جم)/i.test(ar.rows[0])) fail.push('the exact 1 g pack is not first for "اوجمنتين ١ جم" (first row: ' + ar.rows[0] + ')');
if (ar.rows.length && /375/.test(ar.rows[0])) fail.push('a 375 mg pack still ranks first for a 1 g query');
if (ar.rows.length && !ar.rows.some(r => /375/.test(r))) fail.push('the 375 mg pack disappeared from the results, so records were dropped');

const en = await search('augmentin 1 gm');
console.log('en rows: ' + JSON.stringify(en.rows.slice(0, 3)));
if (!en.rows.length) fail.push('the English strength query returned no rows');
if (en.rows.length && !/1\s*(gm|جم)/i.test(en.rows[0])) fail.push('the exact 1 g pack is not first for "augmentin 1 gm" (first row: ' + en.rows[0] + ')');

const plain = await search('اوجمنتين');
console.log('plain head: ' + plain.head);
if (!/١٢|12/.test(plain.head)) fail.push('the plain brand query no longer returns its 12 results (head: ' + plain.head + ')');
if (!plain.rows.some(r => /375/.test(r))) fail.push('the plain brand query lost the 375 mg pack');

if (fail.length) { console.log('FAIL'); fail.forEach(f => console.log(' - ' + f)); chrome.kill('SIGKILL'); server.close(); process.exit(1); }
console.log('PASS');
chrome.kill('SIGKILL'); server.close(); process.exit(0);
