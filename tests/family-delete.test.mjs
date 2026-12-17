// Family delete test. Run: node tests/family-delete.test.mjs
// The first tap on Delete must show a confirm that names the person, with a
// cancel beside it. Cancel restores the row, confirm deletes, and nothing is
// deleted on a single tap.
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
const chrome = spawn(chromeBin, ['--headless=new', `--remote-debugging-port=${DPORT}`, `--user-data-dir=/tmp/shefa-fam-${Date.now()}`, '--no-first-run', '--disable-gpu', '--window-size=390,900', 'about:blank'], { stdio: 'ignore' });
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

const seed = `(() => {
  localStorage.setItem('shefa.family.v1', JSON.stringify({profiles:[{id:'me',name:'Adel'},{id:'sara',name:'Sara'}],active:'me'}));
  localStorage.setItem('shefa.cabinet.v1','[]');
  return 1;
})()`;
await send('Page.addScriptToEvaluateOnNewDocument', { source: seed });
await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }); await sleep(3200);
await ev(seed);

const fail = [];
const body = async () => String(await ev('document.body.innerText') || '');
async function goFamily() {
  await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>/Family|العيلة/.test(x.textContent||'')); if(b) b.click(); return 1; })()");
  await sleep(1200);
  await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>/^Profiles$|^الملفات$/.test((x.textContent||'').trim())); if(b) b.click(); return 1; })()");
  await sleep(1200);
}
const click = async sel => ev(`(() => { const b=document.querySelector('${sel}'); if(!b) return 'missing'; b.click(); return 1; })()`);

// English first, so both languages are checked before anything is deleted.
await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='English'); if(b) b.click(); return 1; })()");
await sleep(1300);
await goFamily();
if (!/Sara/.test(await body())) fail.push('the seeded profile is not on the Family screen');
if ((await click('[data-delstart="sara"]')) !== 1) fail.push('the Delete control is missing in English');
await sleep(900);
const enConfirm = String(await ev("(() => { const d=document.querySelector('[data-profdel]'); return d?d.innerText:''; })()") || '');
console.log('after one tap (en): ' + enConfirm);
if (!/Delete Sara/.test(enConfirm)) fail.push('the English confirm does not name the person');
if (!(await ev("(() => !!document.querySelector('[data-delconfirm]'))()"))) fail.push('the English confirm has no confirm button');
if (!(await ev("(() => !!document.querySelector('[data-delcancel]'))()"))) fail.push('the English confirm has no cancel button');
if (!/Sara/.test(await body())) fail.push('a single tap on Delete deleted the profile without a confirm');
if ((await click('[data-delcancel="sara"]')) !== 1) fail.push('the English cancel does not work');
await sleep(900);
if (!(await ev("(() => !!document.querySelector('[data-delstart=\"sara\"]'))()"))) fail.push('English cancel does not restore the Delete control');
if (!/Sara/.test(await body())) fail.push('English cancel removed the profile');

// Arabic, with the full flow.
await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='العربية'); if(b) b.click(); return 1; })()");
await sleep(1300);
await goFamily();
if ((await click('[data-delstart="sara"]')) !== 1) fail.push('the profile row has no Delete control');
await sleep(900);
let t = await body();
const confirmText = String(await ev("(() => { const d=document.querySelector('[data-profdel]'); return d?d.innerText:''; })()") || '');
console.log('after one tap (ar): ' + confirmText);
if (!/Sara/.test(confirmText)) fail.push('one tap on Delete does not show a confirm that names the person');
if (!/Sara/.test(t)) fail.push('a single tap on Delete deleted the profile without a confirm');
if ((await click('[data-delcancel="sara"]')) !== 1) fail.push('the confirm has no working cancel');
await sleep(900);
if (!(await ev("(() => !!document.querySelector('[data-delstart=\"sara\"]'))()"))) fail.push('cancel does not restore the Delete control');
await click('[data-delstart="sara"]'); await sleep(800);
await click('[data-delconfirm="sara"]'); await sleep(1000);
t = await body();
if (/Sara/.test(t)) fail.push('confirm did not delete the profile');

if (fail.length) { console.log('FAIL'); fail.forEach(f => console.log(' - ' + f)); chrome.kill('SIGKILL'); server.close(); process.exit(1); }
console.log('PASS');
chrome.kill('SIGKILL'); server.close(); process.exit(0);
