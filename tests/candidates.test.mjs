// Reader candidate ranking test. Run: node tests/candidates.test.mjs
// Fails if a correctly read name does not rank its own product first, or if a
// non-medicine (soap, shampoo, cream) is offered as a candidate for a medicine.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
const ROOT = path.resolve(import.meta.dirname, '..');
const FIXTURE = path.join(ROOT, 'tests/fixtures/synthetic.png');
const LINES = ['Panadol Advance', 'Concor', 'Augmentin'];
const PORT = 20000 + Math.floor(Math.random() * 20000), DPORT = PORT + 1;
const MIME = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.json':'application/json', '.png':'image/png', '.gz':'application/gzip', '.wasm':'application/wasm', '.webmanifest':'application/manifest+json' };
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  const f = path.join(ROOT, u === '/' ? '/index.html' : u);
  fs.readFile(f, (e, b) => { if (e) { res.writeHead(404); res.end('nf'); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); res.end(b); });
});
await new Promise(r => server.listen(PORT, '127.0.0.1', r));
const chromeBin = process.env.CHROME || ['/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(p => fs.existsSync(p));
if (!chromeBin) { console.error('FAIL: no chrome binary found'); process.exit(1); }
const chrome = spawn(chromeBin, ['--headless=new', `--remote-debugging-port=${DPORT}`, `--user-data-dir=/tmp/shefa-test-${Date.now()}`, '--no-first-run', '--disable-gpu', '--hide-scrollbars', '--window-size=390,900', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 80 && !wsUrl; i++) {
  try { const l = await (await fetch(`http://127.0.0.1:${DPORT}/json/list`)).json(); wsUrl = l.find(t => t.type === 'page')?.webSocketDebuggerUrl; } catch {}
  if (!wsUrl) await sleep(250);
}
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
    const lines = window.__LINES || ${JSON.stringify(LINES.map(n=>[n,'']))};
    const drugs = lines.map(l => ({ name: l[0], strength: l[1] || '', confidence: 'high', form: '', expiry: '', starts: '', ends: '', letters: 0, illegible: false }));
    return new Response(JSON.stringify({ ok: true, model: 'test', result: { drugs, labs: [] } }), { status: 200, headers: { 'content-type': 'application/json' } });
  }; })()`;
await send('Page.addScriptToEvaluateOnNewDocument', { source: stub });
await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
await sleep(3500);
await ev("(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('تصوير')); if (b) b.click(); return 1; })()");
await sleep(700);
const doc = await send('DOM.getDocument', { depth: -1 });
const q = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: 'input[type=file]' });
await send('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files: [FIXTURE] });
await sleep(1800);
await ev("(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'تم'); if (b) b.click(); return 1; })()");
await sleep(3500);
const groups = await ev("(() => { const cards = [...document.querySelectorAll('.rs-card')].filter(c => c.querySelector('.rs-row') && c.innerText.includes('تأكيد')); return cards.map(c => [...c.querySelectorAll('.rs-row')].filter(r => r.querySelector('button')).map(r => r.innerText.split('\\n')[0].trim())); })()");
const flat = (groups || []).flat();
const fail = [];
if (!Array.isArray(groups) || !groups.length) fail.push('no candidate groups rendered at all');
const bad = flat.filter(t => /صابون|soap|شامبو|shampoo/i.test(t));
if (bad.length) fail.push('a non-medicine is offered as a candidate: ' + bad.join(', '));
const firstAdvance = flat.findIndex(t => /ادفانس|advance/i.test(t));
if (firstAdvance !== 0) fail.push('the exact Panadol Advance product is not the first candidate (index ' + firstAdvance + ')');
const firstConcor = flat.find(t => /كونكور|concor/i.test(t)) || '';
if (!firstConcor || /بلس|plus|املو|amlo/i.test(firstConcor)) fail.push('the first Concor candidate is not a plain Concor product: ' + firstConcor);
const concorRows = flat.filter(t => /كونكور|concor/i.test(t));
const plainIdx = concorRows.findIndex(t => /^كونكور \d/.test(t));
const variantIdx = concorRows.findIndex(t => /كور|بلس|املو|plus|amlo/i.test(t));
if (plainIdx !== 0) fail.push('a plain Concor product is not the first Concor candidate: ' + JSON.stringify(concorRows));
if (variantIdx >= 0 && plainIdx >= 0 && variantIdx < plainIdx) fail.push('a Concor variant outranks plain Concor');
const bodyText = String(await ev('document.body.innerText'));
if (!bodyText.includes('التركيز قبل التأكيد')) fail.push('no strength-missing notice above the candidates');
// Strength cases: the strength printed in the read line must be the first row.
const STRENGTH_CASES = [
  { name: 'Cataflam', strength: '50 mg', expect: /^كتافلام 50/ },
  { name: 'Cataflam', strength: '25 mg', expect: /^كتافلام 25/ },
  { name: 'Janumet', strength: '50/1000 mg', expect: /50\/1000/ },
  { name: 'Brufen', strength: '400 mg', expect: /^بروفين 400/ },
  { name: 'Amaryl', strength: '4 mg', expect: /^اماريل 4/ },
  { name: 'Euthyrox', strength: '50 mcg', expect: /^يوثيروكس 50/ },
  // A strength the reader can see is never thrown away, whatever shape it arrives in.
  { name: 'Janumet', strength: '50-1000 mg', expect: /50\/1000/, display: '50/1000 mg' },
  { name: 'Janumet', strength: '٥٠/١٠٠٠ مجم', expect: /50\/1000/, display: '50/1000 mg' },
  { name: 'Janumet', strength: '50/1000', expect: /50\/1000/, display: '50/1000', variants: true },
  { name: 'Euthyrox', strength: '50 mg', expect: /^يوثيروكس 50/, display: '50 mg', unitLabel: true },
  // A bare number is only a strength when our own index corroborates it for that brand.
  { name: 'Brufen 400', strength: '', expect: /^بروفين 400/, display: '400 mg' },
  { name: 'Augmentin 400', strength: '', notice: true },
];
for (const c of STRENGTH_CASES) {
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__LINES=${JSON.stringify([[c.name, c.strength]])};` });
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
  await sleep(1800);
  await ev("(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('تصوير')); if (b) b.click(); return 1; })()");
  await sleep(400);
  const d2 = await send('DOM.getDocument', { depth: -1 });
  const q2 = await send('DOM.querySelector', { nodeId: d2.result.root.nodeId, selector: 'input[type=file]' });
  await send('DOM.setFileInputFiles', { nodeId: q2.result.nodeId, files: [FIXTURE] });
  await sleep(900);
  await ev("(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'تم'); if (b) b.click(); return 1; })()");
  await sleep(1800);
  const rows = await ev("(() => { const cards = [...document.querySelectorAll('.rs-card')].filter(c => c.querySelector('.rs-row') && c.innerText.includes('تأكيد')); const g = cards[1] || cards[0]; if (!g) return []; return [...g.querySelectorAll('.rs-row')].filter(r => r.querySelector('button')).map(r => r.innerText.split('\\n')[0].trim()); })()");
  const first = (rows && rows[0]) || '';
  const seen = String(await ev('document.body.innerText'));
  console.log('strength case ' + c.name + ' ' + c.strength + ' -> ' + JSON.stringify(rows));
  if (c.display) {
    if (!seen.includes(c.display)) fail.push('strength ' + c.strength + ' for ' + c.name + ' is not shown on the read line');
    if (seen.includes('التركيز قبل التأكيد')) fail.push('a strength was read (' + c.strength + ') but the missing-strength notice still shows');
    if (c.expect && !c.expect.test(first)) fail.push('strength ' + c.strength + ' for ' + c.name + ' is not the first row: ' + first);
    if (c.variants && !/تركيز مختلف/.test((rows || []).slice(1).join(' '))) fail.push('other strengths are not labelled as different for ' + c.strength + ': ' + JSON.stringify(rows));
    if (c.notice && !seen.includes('التركيز قبل التأكيد')) fail.push('a bare number with no index support still shows a strength: ' + c.name);
    if (c.unitLabel) {
      const first = (rows || [])[0] || '';
      if (!/الوحدة مختلفة/.test(first)) fail.push('a same number in a different unit is not labelled as a unit difference: ' + first);
      if (/تركيز مختلف/.test(first)) fail.push('a same number in a different unit is labelled as a different strength: ' + first);
    }
  } else if (c.expect && !c.expect.test(first)) fail.push('strength ' + c.strength + ' for ' + c.name + ' is not the first row: ' + first);
}
// Duplicate lines: the same drug returned twice on one read is one line, but
// two different strengths of the same drug stay two lines.
const DEDUPE_CASES = [
  { lines: [['Janumet','50/1000'],['janumet','50/1000']], rows: 1 },
  { lines: [['Augmentin 625',''],['Augmentin 625mg','']], rows: 1 },
  { lines: [['Janumet','50/500'],['Janumet','50/1000']], rows: 2 },
  { lines: [['كونجستال',''],['Congestal','']], rows: 1 },
  { lines: [['تلفاست 180',''],['Telfast 180','']], rows: 1 },
];
for (const c of DEDUPE_CASES) {
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__LINES=${JSON.stringify(c.lines)};` });
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
  await sleep(1800);
  await ev("(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('تصوير')); if (b) b.click(); return 1; })()");
  await sleep(400);
  const d3 = await send('DOM.getDocument', { depth: -1 });
  const q3 = await send('DOM.querySelector', { nodeId: d3.result.root.nodeId, selector: 'input[type=file]' });
  await send('DOM.setFileInputFiles', { nodeId: q3.result.nodeId, files: [FIXTURE] });
  await sleep(900);
  await ev("(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'تم'); if (b) b.click(); return 1; })()");
  await sleep(1800);
  const n = await ev("(() => [...document.querySelectorAll('.rs-card')].filter(c => c.querySelector('.rs-row') && c.innerText.includes('تأكيد')).length)()");
  console.log('dedupe case ' + JSON.stringify(c.lines) + ' -> ' + n + ' read lines');
  if (n - 1 !== c.rows) fail.push('duplicate lines: ' + JSON.stringify(c.lines) + ' rendered ' + (n - 1) + ' lines, expected ' + c.rows);
}
console.log('candidate rows:', JSON.stringify(groups));
if (fail.length) { console.log('FAIL'); fail.forEach(f => console.log(' - ' + f)); chrome.kill('SIGKILL'); server.close(); process.exit(1); }
console.log('PASS');
chrome.kill('SIGKILL'); server.close(); process.exit(0);
