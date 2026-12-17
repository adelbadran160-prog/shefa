// Unread line test. Run: node tests/unread.test.mjs
// A line the reader could not read must not vanish: it stays in place marked as
// unread with a box to type it, and typing a name brings its candidates up.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const FIXTURE = path.join(ROOT, 'tests/fixtures/synthetic.png');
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
const chrome = spawn(chromeBin, ['--headless=new', `--remote-debugging-port=${DPORT}`, `--user-data-dir=/tmp/shefa-unread-${Date.now()}`, '--no-first-run', '--disable-gpu', '--window-size=390,900', 'about:blank'], { stdio: 'ignore' });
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
await send('Page.enable'); await send('Runtime.enable'); await send('DOM.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });

const stub = `(() => { const of = window.fetch;
  window.fetch = async function (u, o) { const url = String(u && u.url || u);
    if (url.indexOf('shefa-reader.shefa-pharmacy.workers.dev') < 0) return of.apply(this, arguments);
    const drugs = [
      { name: '', strength: '', confidence: 'low', form: '', expiry: '', starts: 'او', ends: 'ل', letters: 6, illegible: true },
      { name: 'Concor', strength: '5 mg', confidence: 'high', form: '', expiry: '', starts: '', ends: '', letters: 0, illegible: false }
    ];
    return new Response(JSON.stringify({ ok: true, model: 'test', result: { drugs, labs: [] } }), { status: 200, headers: { 'content-type': 'application/json' } });
  }; })()`;
await send('Page.addScriptToEvaluateOnNewDocument', { source: stub });
await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }); await sleep(2500);
await ev("(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('تصوير')); if (b) b.click(); return 1; })()");
await sleep(600);
const d = await send('DOM.getDocument', { depth: -1 });
const q = await send('DOM.querySelector', { nodeId: d.result.root.nodeId, selector: 'input[type=file]' });
await send('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files: [FIXTURE] });
await sleep(1200);
await ev("(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'تم'); if (b) b.click(); return 1; })()");
await sleep(2500);

const fail = [];
const hasBox = await ev("(() => !!document.querySelector('[data-unread]'))()");
const label = await ev("(() => { const t=document.body.innerText; return t.includes('سطر غير مقروء') ? 'yes' : 'no'; })()");
console.log('unread box present=' + hasBox + ' label=' + label);
if (!hasBox) fail.push('the unread line has no box to type it');
if (label !== 'yes') fail.push('the unread line is not marked as unread');
const typed = await ev(`(() => { const i=document.querySelector('[data-unread]'); if(!i) return 'nobox'; i.focus(); i.value='Concor'; i.dispatchEvent(new Event('input',{bubbles:true})); i.blur(); return 'typed'; })()`);
await sleep(1500);
const cards = await ev("(() => [...document.querySelectorAll('.rs-card')].filter(c => c.querySelector('.rs-row') && c.innerText.includes('تأكيد')).length)()");
const hasConcor = await ev("(() => /كونكور|concor/i.test(document.body.innerText))()");
console.log('typed=' + typed + ' cards=' + cards + ' concorShown=' + hasConcor);
if (typed !== 'typed') fail.push('the unread box could not be typed into');
if (!hasConcor) fail.push('typing a name into the unread line did not bring its candidates up');
if (fail.length) { console.log('FAIL'); fail.forEach(f => console.log(' - ' + f)); chrome.kill('SIGKILL'); server.close(); process.exit(1); }
console.log('PASS');
chrome.kill('SIGKILL'); server.close(); process.exit(0);
