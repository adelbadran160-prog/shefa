// Prescription line cap test. Run: node tests/lines.test.mjs
// Every line the reader returns must reach the screen. A prescription with more
// lines than the old cap used to lose them silently; the cap is now 40 and a
// prescription over it says so on screen instead of dropping lines quietly.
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
const chrome = spawn(chromeBin, ['--headless=new', `--remote-debugging-port=${DPORT}`, `--user-data-dir=/tmp/shefa-lines-${Date.now()}`, '--no-first-run', '--disable-gpu', '--window-size=390,900', 'about:blank'], { stdio: 'ignore' });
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

const stub = names => `(() => { const of = window.fetch;
  window.fetch = async function (u, o) { const url = String(u && u.url || u);
    if (url.indexOf('shefa-reader.shefa-pharmacy.workers.dev') < 0) return of.apply(this, arguments);
    const drugs = ${JSON.stringify(names)}.map(n => ({ name: n, strength: '500 mg', confidence: 'high', form: '', expiry: '', starts: '', ends: '', letters: 0, illegible: false }));
    return new Response(JSON.stringify({ ok: true, model: 'test', result: { drugs, labs: [] } }), { status: 200, headers: { 'content-type': 'application/json' } });
  }; })()`;
const NAMES = ['Panadol', 'Concor', 'Augmentin', 'Brufen', 'Cataflam', 'Amaryl', 'Euthyrox', 'Flagyl', 'Zithromax', 'Ventolin', 'Nexium', 'Glucophage', 'Crestor', 'Lipitor', 'Coversyl', 'Janumet', 'Telfast', 'Congestal', 'Voltaren', 'Aspirin'];
const fail = [];
const MANY = ['Panadol','Concor','Augmentin','Brufen','Cataflam','Amaryl','Euthyrox','Flagyl','Zithromax','Ventolin','Nexium','Glucophage','Crestor','Lipitor','Coversyl','Janumet','Telfast','Congestal','Voltaren','Aspirin','Zoloft','Prozac','Lasix','Aldactone','Norvasc','Zestril','Tenormin','Lopressor','Imodium','Buscopan','Motilium','Losec','Zantac','Gaviscon','Maalox','Betadine','Fucidin','Kenalog','Dermovate','Zovirax','Vermox','Zentel','Rifadin','Ciprofloxacin','Metronidazole','Doxycycline'];
const cases = [[NAMES, 20, false], [NAMES.concat(NAMES, NAMES.slice(0, 5)), 20, false], [MANY, null, true]];
let idx = 0;
for (const [names, expect, notice] of cases) {
  idx++;
  await send('Page.addScriptToEvaluateOnNewDocument', { source: stub(names) });
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }); await sleep(2500);
  await ev("(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('تصوير')); if (b) b.click(); return 1; })()");
  await sleep(600);
  const d = await send('DOM.getDocument', { depth: -1 });
  const q = await send('DOM.querySelector', { nodeId: d.result.root.nodeId, selector: 'input[type=file]' });
  await send('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files: [FIXTURE] });
  await sleep(1200);
  await ev("(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'تم'); if (b) b.click(); return 1; })()");
  // Wait for the result area to settle instead of a fixed sleep: on a slow
  // machine the read is still running at 2.5s, and counting then reads zero
  // cards, which looks like an empty result but is only a race in the test.
  let waited = 0;
  for (; waited < 20000; waited += 500) {
    const cards = await ev("(() => document.querySelectorAll('.rs-card').length)()");
    const done = await ev("(() => !document.querySelector('[data-reading]') && !document.body.innerText.includes('جارٍ'))()");
    if (cards > 1 && done) break;
    await sleep(500);
  }
  const n = await ev("(() => [...document.querySelectorAll('.rs-card')].filter(c => c.querySelector('.rs-row') && c.innerText.includes('تأكيد')).length - 1)()");
  const hasNotice = await ev("(() => !!document.querySelector('[data-truncated]'))()");
  console.log('case ' + idx + ': lines=' + n + ' (expected ' + expect + ') notice=' + hasNotice);
  if (expect != null && n !== expect) fail.push('case ' + idx + ': ' + n + ' lines reached the screen, expected ' + expect);
  if (expect == null && n < 35) fail.push('case ' + idx + ': only ' + n + ' lines reached the screen');
  if (expect == null && n > 40) fail.push('case ' + idx + ': ' + n + ' lines rendered, over the 40 cap');
  if (hasNotice !== notice) fail.push('case ' + idx + ': truncation notice is ' + hasNotice + ', expected ' + notice);
}
if (fail.length) { console.log('FAIL'); fail.forEach(f => console.log(' - ' + f)); chrome.kill('SIGKILL'); server.close(); process.exit(1); }
console.log('PASS');
chrome.kill('SIGKILL'); server.close(); process.exit(0);
