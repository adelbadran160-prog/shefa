// Report button test. Run: node tests/report.test.mjs
// A pharmacist who sees a wrong price on the pack, a wrong name or a missing
// medicine needs somewhere to put it. The report is saved on the device, with
// "the price on the pack is different" as one reason, it is never sent anywhere
// automatically, and the saved reports are visible in settings.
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
const chrome = spawn(chromeBin, ['--headless=new', `--remote-debugging-port=${DPORT}`, `--user-data-dir=/tmp/shefa-report-${Date.now()}`, '--no-first-run', '--disable-gpu', '--window-size=390,900', 'about:blank'], { stdio: 'ignore' });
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
await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }); await sleep(3000);
// Open a product card.
await ev("(() => { const i=document.querySelector('input[type=search]'); i.focus(); i.value='panadol 500'; i.dispatchEvent(new Event('input',{bubbles:true})); return 1; })()");
await sleep(1200);
await ev("(() => { const els=[...document.querySelectorAll('div,li,a')].filter(e=>e.innerText && e.innerText.toLowerCase().includes('panadol')); const t=els[els.length-1]; if(t) t.click(); return 1; })()");
await sleep(1500);
const hasReport = await ev("(() => !!document.querySelector('[data-report]'))()");
console.log('report control on the card: ' + hasReport);
if (!hasReport) fail.push('the product card has no report control');
const reasons = await ev("(() => [...document.querySelectorAll('[data-report-reason] option')].map(o=>o.textContent.trim()))()");
console.log('reasons: ' + JSON.stringify(reasons));
if (!reasons || !reasons.some(r => r.includes('السعر على العلبة مختلف'))) fail.push('"the price on the pack is different" is not one of the reasons');
if (!reasons || reasons.length < 3) fail.push('the report has fewer than three reasons, so it is a price-report button only');
const note = 'العلبة مكتوب عليها ٤٨ ج.م والصيدلية ٤٦';
await ev(`(() => {
  const box=document.querySelector('[data-report]');
  box.open=true;
  const sel=box.querySelector('[data-report-reason]');
  const opt=[...sel.options].find(o=>o.textContent.includes('السعر على العلبة'));
  sel.value=opt.value;
  const ta=box.querySelector('[data-report-note]');
  ta.value=${JSON.stringify(note)};
  const b=box.querySelector('[data-report-save]');
  b.click();
  return 1;
})()`);
await sleep(600);
const stored = await ev("(() => { try { const a=JSON.parse(localStorage.getItem('shefa.reports.v1')||'[]'); return JSON.stringify({n:a.length, first:a[0]||null}); } catch(e) { return 'ERR '+e.message; } })()");
console.log('stored: ' + String(stored).slice(0, 300));
let saved = {};
try { saved = JSON.parse(String(stored)); } catch {}
if (!saved || saved.n < 1) fail.push('the report was not saved on the device');
if (!saved.first || !/panadol/i.test(String(saved.first.name))) fail.push('the saved report does not carry the product name');
if (!saved.first || saved.first.reason !== 'price') fail.push('the saved report does not carry the reason the pharmacist picked');
if (!saved.first || String(saved.first.note || '').indexOf('٤٨') < 0) fail.push('the saved report dropped the pharmacist note');
const done = await ev("(() => { const d=document.querySelector('[data-report-done]'); return d? d.textContent.trim() : ''; })()");
console.log('confirmation: ' + done);
if (!/اتحفظ|Saved/.test(done)) fail.push('the card does not confirm that the report was saved');
const sent = await ev("(() => { const t=document.body.innerText; return /تم الإرسال|sent to|بعتنا/.test(t); })()");
if (sent) fail.push('the screen claims the report was sent somewhere, but nothing is sent');
// The saved reports must be visible in settings.
await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='⚙'); if(b) b.click(); return 1; })()");
await sleep(1500);
const listText = String(await ev('document.body.innerText') || '');
const rows = await ev("(() => document.querySelectorAll('[data-report-row]').length)()");
const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
fs.writeFileSync('/tmp/reports-settings.png', Buffer.from(shot.result.data, 'base64'));
console.log('settings rows: ' + rows);
if (!rows) fail.push('the saved report is not visible in settings');
if (!/مفيش إرسال تلقائي|Nothing is sent anywhere automatically|مش بيتبعت لوحده/.test(listText)) fail.push('settings does not say the reports are not sent anywhere');
if (!/مصادره متعارضة/.test(listText)) fail.push('the settings drug-data note does not state the disputed-price rule');
// The same screen in English must not show the Arabic reason, and the copied
// text must use the readable label rather than the builder's key.
// switch the UI language; settings stays open, so only open it if it closed
await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='English'); if(b) b.click(); return 1; })()");
await sleep(1500);
if (!(await ev("(() => !!document.querySelector('[data-reports]'))()"))) {
  await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='⚙'); if(b) b.click(); return 1; })()");
  await sleep(1500);
}
console.log('settings open: ' + await ev("(() => !!document.querySelector('[data-reports]'))()"));
const enRow = await ev("(() => { const r=document.querySelector('[data-report-row]'); return r? r.innerText : ''; })()");
console.log('english row: ' + JSON.stringify(String(enRow)).slice(0,200));
if (!/The price on the pack is different/.test(String(enRow))) fail.push('the English settings row does not use the English reason');
if (/السعر على العلبة/.test(String(enRow))) fail.push('the English settings row still shows the Arabic reason');
await ev("(() => { window.__copied=''; navigator.clipboard.writeText=function(x){window.__copied=String(x)}; const b=document.querySelector('[data-reports-copy]'); if(b) b.click(); return 1; })()");
await sleep(500);
const copied = await ev("(() => { try { return JSON.stringify(String(window.__copied||'')); } catch(e) { return 'ERR'; } })()");
console.log('copied: ' + String(copied).slice(0, 200));
if (!/The price on the pack is different/.test(String(copied))) fail.push('the copied text does not use the readable reason');
if (/(^|\| )price( \||$)/.test(String(copied))) fail.push('the copied text still writes the raw reason key');
const enSettings = String(await ev('document.body.innerText') || '');
if (!/sources disagree shows no number/.test(enSettings)) fail.push('the English settings drug-data note does not state the disputed-price rule');
if (fail.length) { console.log('FAIL'); fail.forEach(f => console.log(' - ' + f)); chrome.kill('SIGKILL'); server.close(); process.exit(1); }
console.log('PASS');
chrome.kill('SIGKILL'); server.close(); process.exit(0);
