// Search parity test. Run: node tests/search-parity.test.mjs
// The same product query must return the same set whichever language it is
// typed in. Each row carries one phonetic key, built from its Arabic name at
// build time and folded into Latin letters, so an English query reaches an
// Arabic row through that row's own key. The Arabic side is not degraded: the
// phonetic pass stays and Arabic queries keep their extra hits.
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
const chrome = spawn(chromeBin, ['--headless=new', `--remote-debugging-port=${DPORT}`, `--user-data-dir=/tmp/shefa-parity-${Date.now()}`, '--no-first-run', '--disable-gpu', '--window-size=390,900', 'about:blank'], { stdio: 'ignore' });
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
async function type(q) {
  await ev(`(() => { const i=document.querySelector('input[type=search]'); i.focus(); i.value=${JSON.stringify(q)}; i.dispatchEvent(new Event('input',{bubbles:true})); return 1; })()`);
  await sleep(1100);
}
// Identity that does not depend on the interface language: the active
// ingredient (always Latin) plus the price with Latin digits.
async function rows() {
  return await ev("(() => [...document.querySelectorAll('.rs-item')].map(x=>{const t=x.innerText.split('\\n').map(s=>s.trim()).filter(Boolean); const ln=t.find(s=>s.indexOf(' · ')>0)||''; const act=(ln.split(' · ')[1]||'').trim(); const pr=(t.find(s=>/ج\\.م|EGP/.test(s))||'').replace(/[٠-٩]/g,d=>String(d.charCodeAt(0)-1632)).replace(/[^0-9.]/g,''); return act+'|'+pr}))()") || [];
}
async function lang(name) {
  await ev(`(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===${JSON.stringify(name)}); if(b) b.click(); return 1; })()`);
  await sleep(1400);
}

// Switch to English once, so both lists render the same way and the row
// identities can be compared directly.
await lang('English');
const pairs = [['بانادول', 'panadol'], ['اوجمنتين', 'augmentin'], ['كونجستال', 'congestal'], ['اماريل', 'amaryl']];
for (const [ar, en] of pairs) {
  await type(ar);
  const arRows = (await rows()).slice().sort();
  await type(en);
  const enRows = (await rows()).slice().sort();
  const missing = arRows.filter(r => !enRows.includes(r));
  const extra = enRows.filter(r => !arRows.includes(r));
  console.log(ar + ' / ' + en + ': ar=' + arRows.length + ' en=' + enRows.length +
    (missing.length ? ' missingInEn=' + JSON.stringify(missing.slice(0, 4)) : '') +
    (extra.length ? ' extraInEn=' + JSON.stringify(extra.slice(0, 4)) : ''));
  if (!arRows.length) fail.push('the query ' + ar + ' returned no rows, so nothing was verified');
  if (arRows.length !== enRows.length) fail.push(ar + ' and ' + en + ' return different counts (' + arRows.length + ' vs ' + enRows.length + ')');
  if (missing.length) fail.push(ar + ' returns rows the English query misses: ' + JSON.stringify(missing.slice(0, 3)));
  if (extra.length) fail.push(en + ' returns rows the Arabic query misses: ' + JSON.stringify(extra.slice(0, 3)));
}

// ستاماريل (Stamaril, the yellow fever vaccine) contains اماريل inside a
// word; a match has to start at the start of a word in the row name, so the
// Arabic query must not pick it up.
await type('اماريل');
const amarylAr = await ev("(() => document.body.innerText)()") || '';
if (/ستاماريل/.test(String(amarylAr))) fail.push('اماريل still returns ستاماريل, a mid-word match');

if (fail.length) { console.log('FAIL'); fail.forEach(f => console.log(' - ' + f)); chrome.kill('SIGKILL'); server.close(); process.exit(1); }
console.log('PASS');
chrome.kill('SIGKILL'); server.close(); process.exit(0);
