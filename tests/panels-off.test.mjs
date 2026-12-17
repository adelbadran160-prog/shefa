// Medical depth and Q&A panels test. Run: node tests/panels-off.test.mjs
// Both panels borrowed another product's label (insulin glargine showing the
// lispro label, an intravitreal implant showing oral dexamethasone, a 100 mg/mL
// vial showing oral tablets). They are switched off for every product until
// identity is proven.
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
const chrome = spawn(chromeBin, ['--headless=new', `--remote-debugging-port=${DPORT}`, `--user-data-dir=/tmp/shefa-panels-${Date.now()}`, '--no-first-run', '--disable-gpu', '--window-size=390,900', 'about:blank'], { stdio: 'ignore' });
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
const src = fs.readFileSync(path.join(ROOT, 'out/main.js'), 'utf8');
if (!src.includes('var SHEFA_DEPTH_PANEL=false;')) fail.push('the medical depth switch is not off');
if (!src.includes('var SHEFA_QA_PANEL=false;')) fail.push('the Q&A switch is not off');
if (!src.includes('var SHEFA_AI_USE=false;')) fail.push('the AI general-use switch is not off');

for (const [q, row] of [['Lantus', 'solo'], ['Ozurdex', '0.7'], ['Emthexate', '100']]) {
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }); await sleep(2200);
  await ev(`(() => { const i=document.querySelector('input[type=search]'); i.focus(); i.value=${JSON.stringify(q)}; i.dispatchEvent(new Event('input',{bubbles:true})); return 1; })()`);
  await sleep(1000);
  const clicked = await ev(`(() => { const els=[...document.querySelectorAll('div,li,a')].filter(e=>e.innerText && e.innerText.toLowerCase().includes(${JSON.stringify(row)}) && e.innerText.length<200); const t=els[els.length-1]; if(!t) return 'no row'; t.click(); return t.innerText.split('\\n')[0].slice(0,40); })()`);
  await sleep(1400);
  const depth = await ev("(() => !!document.querySelector('[data-depth=\"card\"]'))()");
  const qa = await ev("(() => /اسأل عن الدوا|Ask about this medicine/.test(document.body.innerText))()");
  console.log(q + ' -> depth=' + depth + ' qa=' + qa + ' clicked=' + JSON.stringify(clicked));
  if (depth) fail.push(q + ': the medical depth panel is still on screen');
  if (qa) fail.push(q + ': the Q&A panel is still on screen');
}
// The fallback that borrowed another product's use text is off too: a wrong
// indication next to a medicine is worse than a blank space, in any language.
const FALLBACK = [/منتجات تانية بنفس المادة الفعالة موصوفة كده/, /النص لمنتجات أخرى وليس لهذا المنتج/, /Other products with the same active ingredient are described as/, /The text belongs to other products, not this one/];
const PRODUCTS = [['Lantus', 'lantus'], ['Panadol Advance', 'panadol advance'], ['Marevan', 'marevan'], ['Augmentin', 'augmentin'], ['Ozurdex', 'ozurdex']];
async function checkUsePanels(lang) {
  for (const [q, row] of PRODUCTS) {
    await ev(`(() => { const i=document.querySelector('input[type=search]'); if(!i) return 0; i.focus(); i.value=${JSON.stringify(q)}; i.dispatchEvent(new Event('input',{bubbles:true})); return 1; })()`);
    await sleep(900);
    await ev(`(() => { const els=[...document.querySelectorAll('div,li,a')].filter(e=>e.innerText && e.innerText.toLowerCase().includes(${JSON.stringify(row)}) && e.innerText.length<200); const t=els[els.length-1]; if(t) t.click(); return 1; })()`);
    await sleep(1300);
    const txt = String(await ev('document.body.innerText') || '');
    const opened = /المادة الفعالة|Active ingredient/.test(txt);
    if (!opened) fail.push(lang + ': the ' + q + ' card did not open, so nothing was verified');
    const hit = FALLBACK.some(r => r.test(txt));
    console.log(lang + ' ' + q + ' -> opened=' + opened + ' borrowedUse=' + hit);
    if (hit) fail.push(lang + ': ' + q + ' still shows another product\'s use text');
    await ev("(() => { const b=[...document.querySelectorAll('button,a')].find(x=>/رجوع|Back/.test(x.textContent||'')); if(b) b.click(); return 1; })()");
    await sleep(900);
  }
}
await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }); await sleep(2500);
await checkUsePanels('ar');
await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='English'); if(b) b.click(); return 1; })()");
await sleep(1500);
await checkUsePanels('en');
if (!src.includes('var SHEFA_PEER_USE=false;')) fail.push('the borrowed-use switch is not off');
// The use text we hold is Arabic. It belongs on the Arabic card only; an English
// card shows the empty state instead of an Arabic sentence under an English caption.
for (const lang of ['ar', 'en']) {
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }); await sleep(2200);
  if (lang === 'en') {
    await ev("(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='English'); if(b) b.click(); return 1; })()");
    await sleep(1400);
  }
  await ev("(() => { const i=document.querySelector('input[type=search]'); i.focus(); i.value='detronin'; i.dispatchEvent(new Event('input',{bubbles:true})); return 1; })()");
  await sleep(900);
  await ev("(() => { const els=[...document.querySelectorAll('div,li,a')].filter(e=>e.innerText && e.innerText.toLowerCase().includes('detronin') && e.innerText.length<200); const t=els[els.length-1]; if(t) t.click(); return 1; })()");
  await sleep(1400);
  const txt = String(await ev('document.body.innerText') || '');
  const empty = lang === 'ar' ? /بيانات الاستخدام التفصيلية مش متاحة/.test(txt) : /Detailed usage information is not available/.test(txt);
  const arabicUse = /لعلاج حالات التبول/.test(txt);
  console.log(lang + ' detronin -> empty=' + empty + ' arabicUseText=' + arabicUse);
  if (lang === 'ar' && !arabicUse) fail.push('the Arabic card lost its exact-product use text');
  if (lang === 'ar' && empty) fail.push('the Arabic card shows the empty state even though we hold Arabic text');
  if (lang === 'en' && !empty) fail.push('the English card does not show the empty state for Arabic-only use text');
  if (lang === 'en' && arabicUse) fail.push('the English card still shows the Arabic use sentence');
}
// A catalogue class string is not a use: the uses block must not carry it.
for (const [q, row] of [['Lantus', 'lantus'], ['Augmentin', 'augmentin'], ['Marevan', 'marevan']]) {
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }); await sleep(2200);
  await ev(`(() => { const i=document.querySelector('input[type=search]'); i.focus(); i.value=${JSON.stringify(q)}; i.dispatchEvent(new Event('input',{bubbles:true})); return 1; })()`);
  await sleep(900);
  await ev(`(() => { const els=[...document.querySelectorAll('div,li,a')].filter(e=>e.innerText && e.innerText.toLowerCase().includes(${JSON.stringify(row)}) && e.innerText.length<200); const t=els[els.length-1]; if(t) t.click(); return 1; })()`);
  await sleep(1400);
  const txt = String(await ev('document.body.innerText') || '');
  const classLine = /التصنيف في القاعدة/.test(txt);
  console.log(q + ' -> classLineInUses=' + classLine);
  if (classLine) fail.push(q + ': the uses block still prints a catalogue class as a use');
}

// The general-use note that was written with AI help claimed a use for a
// molecule with no source the pharmacist can check. It is off: those cards show
// nothing rather than a claim.
for (const [q, row] of [['Panadol Advance', 'advance'], ['Augmentin', 'augmentin']]) {
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }); await sleep(2200);
  await ev(`(() => { const i=document.querySelector('input[type=search]'); i.focus(); i.value=${JSON.stringify(q)}; i.dispatchEvent(new Event('input',{bubbles:true})); return 1; })()`);
  await sleep(1000);
  await ev(`(() => { const els=[...document.querySelectorAll('div,li,a')].filter(e=>e.innerText && e.innerText.toLowerCase().includes(${JSON.stringify(row)}) && e.innerText.length<200); const t=els[els.length-1]; if(t) t.click(); return 1; })()`);
  await sleep(1500);
  const txt = String(await ev('document.body.innerText') || '');
  const aiNote = /بمساعدة الذكاء الاصطناعي|Written with AI help/.test(txt);
  console.log(q + ' -> aiNote=' + aiNote);
  if (aiNote) fail.push(q + ': the AI-written general-use note is still on the card');
}
if (fail.length) { console.log('FAIL'); fail.forEach(f => console.log(' - ' + f)); chrome.kill('SIGKILL'); server.close(); process.exit(1); }
console.log('PASS');
chrome.kill('SIGKILL'); server.close(); process.exit(0);
