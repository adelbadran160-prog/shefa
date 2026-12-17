// Reminder edit test. Run: node tests/reminder-edit.test.mjs
// A reminder can be edited in place: Edit loads it back into the form, saving
// updates the same row instead of adding one, saving the same medicine at the
// same time again is refused with a message, and Delete still works.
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
const chrome = spawn(chromeBin, ['--headless=new', `--remote-debugging-port=${DPORT}`, `--user-data-dir=/tmp/shefa-rem-${Date.now()}`, '--no-first-run', '--disable-gpu', '--window-size=390,900', 'about:blank'], { stdio: 'ignore' });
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
const seed = "(() => { localStorage.setItem('shefa.family.v1', JSON.stringify({profiles:[{id:'me',name:'Adel'}],active:'me'})); localStorage.setItem('shefa.reminders.v1','[]'); return 1; })()";
await send('Page.addScriptToEvaluateOnNewDocument', { source: seed });
await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }); await sleep(3200);
await ev(seed);

const fail = [];
const body = async () => String(await ev('document.body.innerText') || '');
const type = (sel, val) => ev(`(() => { const i=document.querySelector('${sel}'); if(!i) return 'no input'; const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; set.call(i, ${JSON.stringify(val)}); i.dispatchEvent(new Event('input',{bubbles:true})); return 1; })()`);
const reminders = async () => JSON.parse(String(await ev("(() => localStorage.getItem('shefa.reminders.v1')||'[]')()")) || '[]');
async function remindersTab() {
  await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>/^(تذكير|Reminders)$/.test((x.textContent||'').trim())); if(b) b.click(); return 1; })()");
  await sleep(1200);
}

await remindersTab();
// The form: name field + one time.
const nameSel = await ev("(() => { const i=[...document.querySelectorAll('input')].find(x=>/اسم الدواء|Medicine name/i.test(x.placeholder||'')); if(!i) return ''; i.id='rmname'; return '#rmname'; })()");
if (!nameSel) fail.push('the reminder form has no medicine name field');
await type(nameSel || '#rmname', 'panadol');
const timeSel = await ev("(() => { const i=document.querySelector('input[type=time]'); if(!i) return ''; i.id='rmtime'; return '#rmtime'; })()");
if (!timeSel) fail.push('the reminder form has no time field');
await type(timeSel || '#rmtime', '08:00');
await ev("(() => { const b=document.querySelector('[data-rmsave]'); if(!b) return 'none'; b.click(); return 1; })()");
await sleep(1200);
let list = await reminders();
console.log('after first save: ' + JSON.stringify(list));
if (list.length !== 1) fail.push('saving one reminder left ' + list.length + ' reminders');
const head = (await body()).match(/تذكيراتك[^\n]{0,8}|Your reminders[^\n]{0,8}/);
console.log('heading: ' + (head ? head[0] : 'not found'));
if (!/تذكيراتك \([١1]\)|Your reminders \(1\)/.test(await body())) fail.push('the heading count does not follow the list');

// Edit it: load back, change the time, save in place.
const editBtn = await ev("(() => { const b=document.querySelector('[data-rmedit]'); if(!b) return 'none'; b.click(); return 1; })()");
await sleep(900);
if (editBtn !== 1) fail.push('a reminder row has no Edit control');
if (!(await ev("(() => !!document.querySelector('[data-rmcancel]'))()"))) fail.push('editing does not offer a cancel');
await type('#rmtime', '09:30');
await ev("(() => { const b=document.querySelector('[data-rmsave]'); if(!b) return 'none'; b.click(); return 1; })()");
await sleep(1200);
list = await reminders();
console.log('after edit save: ' + JSON.stringify(list));
if (list.length !== 1) fail.push('editing a reminder changed the number of reminders to ' + list.length);
else if (!(list[0].times || []).includes('09:30')) fail.push('the edited time was not saved: ' + JSON.stringify(list[0].times));

// Saving the same medicine at the same time again is refused, not duplicated.
await type('#rmname', 'panadol');
await type('#rmtime', '09:30');
await ev("(() => { const b=document.querySelector('[data-rmsave]'); if(!b) return 'none'; b.click(); return 1; })()");
await sleep(1000);
const after = await body();
console.log('duplicate attempt: ' + (after.match(/[^\n]*(متسجل بالفعل|already set)[^\n]*/) || [''])[0]);
if ((await reminders()).length !== 1) fail.push('saving the same medicine and time again added a second reminder');
if (!/متسجل بالفعل|already set/.test(after)) fail.push('a duplicate save says nothing to the user');

// Delete still works.
await ev("(() => { const rows=[...document.querySelectorAll('.rs-card')]; const r=rows.find(x=>/panadol/i.test(x.innerText||'')); if(!r) return 'no row'; const b=[...r.querySelectorAll('button')].find(x=>/^(حذف|Delete)$/.test((x.textContent||'').trim())); if(!b) return 'no delete'; b.click(); return 1; })()");
await sleep(1000);
if ((await reminders()).length !== 0) fail.push('Delete did not remove the reminder');

// English: the same three behaviours.
await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='English'); if(b) b.click(); return 1; })()");
await sleep(1400);
await remindersTab();
await ev("(() => { const i=[...document.querySelectorAll('input')].find(x=>/Medicine name/i.test(x.placeholder||'')); if(i) i.id='rmname2'; return 1; })()");
await type('#rmname2', 'concor');
await type('#rmtime', '07:00');
await ev("(() => { const b=document.querySelector('[data-rmsave]'); if(!b) return 'none'; b.click(); return 1; })()");
await sleep(1200);
list = await reminders();
console.log('en after save: ' + JSON.stringify(list.map(x => x.name + '@' + (x.times || []).join(','))));
if (!list.some(x => /concor/i.test(x.name))) fail.push('the English form did not save a reminder');
if (!/Your reminders \([0-9]+\)/.test(await body())) fail.push('the English heading does not show a count');
if (!(await ev("(() => !!document.querySelector('[data-rmedit]'))()"))) fail.push('the English reminder row has no Edit control');
if (!(await ev("(() => !!document.querySelector('[data-rmsave]'))()"))) fail.push('the English form has no save control');

if (fail.length) { console.log('FAIL'); fail.forEach(f => console.log(' - ' + f)); chrome.kill('SIGKILL'); server.close(); process.exit(1); }
console.log('PASS');
chrome.kill('SIGKILL'); server.close(); process.exit(0);
