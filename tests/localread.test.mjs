// On-device read test. Run: node tests/localread.test.mjs
// The on-device read is a second, independent reading: it runs Tesseract on the
// phone, lists its own lines, and says it is weaker than the smart reader. It
// must not borrow the smart reader's line numbers, so the test only proves that
// lines came out of the image itself: the smart reader is forced to fail, and
// the local lines must be non-empty text that is not the button's own label.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const FIXTURE = path.join(ROOT, 'tests/fixtures/synthetic.png');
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
const chrome = spawn(chromeBin, ['--headless=new', `--remote-debugging-port=${DPORT}`, `--user-data-dir=/tmp/shefa-local-${Date.now()}`, '--no-first-run', '--disable-gpu', '--window-size=390,900', 'about:blank'], { stdio: 'ignore' });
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

// Force the smart reader to fail so nothing it produced can be mistaken for the
// on-device reading.
const stub = `(() => { const of = window.fetch;
  window.fetch = async function (u, o) { const url = String(u && u.url || u);
    if (url.indexOf('shefa-reader.shefa-pharmacy.workers.dev') < 0) return of.apply(this, arguments);
    return new Response(JSON.stringify({ ok: false, error: 'test' }), { status: 500, headers: { 'content-type': 'application/json' } });
  }; })()`;

const fail = [];
await send('Page.addScriptToEvaluateOnNewDocument', { source: stub });
await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }); await sleep(2500);
await ev("(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('تصوير')); if (b) b.click(); return 1; })()");
await sleep(700);
const d = await send('DOM.getDocument', { depth: -1 });
const q = await send('DOM.querySelector', { nodeId: d.result.root.nodeId, selector: 'input[type=file]' });
await send('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files: [FIXTURE] });
await sleep(1200);
await ev("(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'تم'); if (b) b.click(); return 1; })()");
await sleep(3000);

const cardBefore = await ev("(() => !!document.querySelector('[data-localcard]'))()");
console.log('on-device card shown: ' + cardBefore);
if (!cardBefore) fail.push('the on-device read card is not on the screen after choosing a photo');
const label = await ev("(() => { const b=document.querySelector('[data-localread]'); return b? b.textContent.trim() : ''; })()");
console.log('button label: ' + label);

// Click it and give Tesseract time to load its worker and read the image.
await ev("(() => { const b=document.querySelector('[data-localread]'); if(b) b.click(); return 1; })()");
let lines = [];
for (let i = 0; i < 40 && !lines.length; i++) {
  await sleep(1500);
  lines = await ev("(() => [...document.querySelectorAll('[data-local-line]')].map(x=>x.textContent.trim()).filter(Boolean))()") || [];
}
console.log('on-device lines: ' + JSON.stringify(lines.slice(0, 6)));
const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
fs.writeFileSync('/tmp/localread-card.png', Buffer.from(shot.result.data, 'base64'));
const err = await ev("(() => { const c=document.querySelector('[data-localcard]'); return c && /ما اشتغلتش|did not run/.test(c.innerText) ? c.innerText.slice(0,300) : ''; })()");
if (err) console.log('on-device error: ' + err.replace(/\n/g, ' | '));
if (!lines.length) fail.push('the on-device read produced no lines from the image');
const fromButton = lines.filter(l => label && (l.includes(label) || label.includes(l)));
if (fromButton.length) fail.push('an on-device line is the button label, not text read from the image');
const cardText = String(await ev("(() => { const c=document.querySelector('[data-localcard]'); return c? c.innerText : ''; })()") || '');
if (!/أضعف|weaker/.test(cardText)) fail.push('the on-device card does not say it is weaker than the smart reader');
if (!/الصيدلي|pharmacist/.test(cardText)) fail.push('the on-device card does not say the lines need the pharmacist');
if (fail.length) { console.log('FAIL'); fail.forEach(f => console.log(' - ' + f)); chrome.kill('SIGKILL'); server.close(); process.exit(1); }
console.log('PASS');
chrome.kill('SIGKILL'); server.close(); process.exit(0);
