// Synthetic reader responses only. The remote worker is never called.
import vm from 'node:vm';
import assert from 'node:assert/strict';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { spawn } from 'node:child_process';
const ROOT=path.resolve(import.meta.dirname,'..'), IMG=path.join(ROOT,'tests/fixtures/rx-phone.png');
// Optional private replay: pass the three JSON responses from one session.
// Inputs are read from disk and never included in this test or sent anywhere.
const lines=process.env.READER_CASE==='lines', prose=process.env.READER_CASE==='prose', union=process.env.READER_CASE==='union', replay=process.env.REPLAY_CLOUD==='1', reference=process.env.READER_CASE==='reference'||union||prose||lines;
if (process.argv.length > 2&&!replay&&!reference) {
  const src=fs.readFileSync(path.join(ROOT,'out/main.js'),'utf8');
  const between=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)));
  const vote=vm.runInNewContext([
    between('function Vq(', 'function __rxWordScore('),
    between('function __rxHasWord(', 'function __rxCataloguePrefix('),
    between('function __rxEd(', 'var __rxP='),
    between('function __rxVote(', 'async function Vb('),
    '(reads)=>{const good=reads.filter(r=>r.ok).map(r=>Vq(r.result,"rx"));return __rxVote(good,good.length)}'
  ].join('\n'));
  const replies=process.argv.slice(2).map(f=>JSON.parse(fs.readFileSync(f,'utf8')));
  assert.equal(replies.length,3);
  const out=vote(replies);
  console.log(JSON.stringify(out.drugs.map(r=>({text:r.illegible?r.raw:r.name,unclear:r.illegible,votes:r.votes,approximate:r.approximate??false,strength:r.strength,evidence:r.strengthEvidence})),null,2));
  process.exit(0);
}
const PORT=21000+Math.floor(Math.random()*9000), DPORT=PORT+1;
const MIME={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.wasm':'application/wasm','.gz':'application/gzip','.webmanifest':'application/manifest+json'};
const server=http.createServer((q,r)=>{const u=decodeURIComponent(q.url.split('?')[0]);const f=path.join(ROOT,u==='/'?'/index.html':u);fs.readFile(f,(e,b)=>{if(e){r.writeHead(404);r.end('nf');return;}r.writeHead(200,{'content-type':MIME[path.extname(f)]||'application/octet-stream'});r.end(b)})});
await new Promise(r=>server.listen(PORT,'127.0.0.1',r));
const chromeBin=['/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(p=>fs.existsSync(p));
const chrome=spawn(chromeBin,['--headless=new',`--remote-debugging-port=${DPORT}`,`--user-data-dir=/tmp/shefa-cl-${Date.now()}`,'--no-first-run','--disable-gpu','--window-size=390,900','about:blank'],{stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let wsUrl=null; for(let i=0;i<80&&!wsUrl;i++){try{const l=await(await fetch(`http://127.0.0.1:${DPORT}/json/list`)).json();wsUrl=l.find(t=>t.type==='page')?.webSocketDebuggerUrl}catch{} if(!wsUrl)await sleep(250)}
const ws=new WebSocket(wsUrl); await new Promise(r=>ws.addEventListener('open',r));
let id=0;const pend=new Map();
ws.addEventListener('message',e=>{const m=JSON.parse(e.data); if(m.id&&pend.has(m.id)){pend.get(m.id)(m);pend.delete(m.id)}});
const send=(m,p={})=>new Promise(r=>{const i=++id;pend.set(i,r);ws.send(JSON.stringify({id:i,method:m,params:p}))});
const ev=async x=>{const r=await send('Runtime.evaluate',{expression:x,returnByValue:true,awaitPromise:true});return r.result?.result?.value};
await send('Page.enable'); await send('Runtime.enable'); await send('DOM.enable');
await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
const rx = (name, strength='', extra={}) => ({name,strength,...extra});
const sample = [
  [rx('150 mg'),rx('sofin cli'),rx('melingate cap'),rx('Concor','5 mg'),rx('Augmentin first'),rx('Telfast','120 mg'),rx('Flagyl [غير واضح]','150',{starts:'Flag',ends:'yl'}),rx('Rivan balymil'),rx('Nevoin chi')],
  [rx('150 mg'),rx('sofin cli'),rx('melingate cap'),rx('Concor','5 mg'),rx('Augmentin second'),rx('Telfast','180 mg'),rx('[غير واضح] cap'),rx('Rivan balymil'),rx('Nevoi chi')],
  [rx('150 mg'),rx('sofin cli'),rx('melingate cap'),rx('Concor','5 mg'),rx('Augmentin third'),rx('Telfast','60 mg'),rx('[غير واضح] cap'),rx('Rivan balynil'),rx('Nevoi chi')]
];
if(process.env.READER_CASE==='shelf'){
  try {
    await send('Page.navigate',{url:`http://127.0.0.1:${PORT}/`});await sleep(2300);
    async function type(query){
      await ev(`document.querySelector('input[type=search]').focus()`);
      await send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'a',code:'KeyA',modifiers:2,windowsVirtualKeyCode:65});
      await send('Input.dispatchKeyEvent',{type:'keyUp',key:'a',code:'KeyA',modifiers:2,windowsVirtualKeyCode:65});
      await send('Input.insertText',{text:query});await sleep(450);
      return await ev(`Array.from(document.querySelectorAll('[data-shelf-hit]'), el=>el.closest('.rs-item').innerText)`);
    }
    let pages=await type('enfamil');assert.equal(pages.length,3,JSON.stringify(pages));
    assert.ok(pages.every(x=>x.includes('مصدر خارجي')));
    await ev(`document.querySelector('[data-shelf-hit]').closest('.rs-item').click()`);await sleep(300);
    const info=await ev(`(()=>{const c=document.querySelector('[data-shelf-card]');return c&&{text:c.innerText,links:[...c.querySelectorAll('a')].map(a=>a.href)}})()`);
    assert.ok(info?.text.includes('حالة التسجيل غير متحققة'));
    assert.equal(info.links.length,2);
    assert.ok(info.links.some(u=>u.startsWith('https://eg.iherb.com/')));
    assert.ok(info.links.some(u=>u.startsWith('https://www.enfamil.com/')));
    assert.equal(await ev(`!!document.querySelector('#alts')`),false);
    if(process.env.SCREENSHOT){const img=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(process.env.SCREENSHOT,Buffer.from(img.result.data,'base64'));}
    await ev(`document.querySelector('button.rs-back').click()`);await sleep(350);
    pages=await type('cerelac multigrain');assert.equal(pages.length,1,JSON.stringify(pages));
    pages=await type('sofi life');assert.equal(pages.length,2,JSON.stringify(pages));
    pages=await type('lixana');assert.equal(pages.length,0,JSON.stringify(pages));
    console.log('PASS shelf: 3 Enfamil, 1 Cerelac, 2 Sofi Life; external evidence only, no inferred Lixana or substitute panel');
  }finally{ws.close();chrome.kill('SIGKILL');server.close();}
  process.exit(0);
}
const scenario=union||prose||lines?'reference':replay?'replay':process.env.READER_CASE||'recover';
const alternatives=scenario==='options', partialRate=scenario==='partial-rate';
const shelfscan=scenario==='shelfscan';
if(shelfscan){const rr=[rx('Enfamil Reguline'),rx('Enfamil'),rx('Multigrain'),rx('Sofi')];sample.splice(0,sample.length,rr,rr,rr);}
const outage=scenario==='outage', partialOutput=scenario==='partial-output', duplicates=scenario==='duplicates';
// Reproduce the disputed strings in the browser, with no worker traffic.
const misread=scenario==='misread', wordwise=scenario==='wordwise';
if(alternatives){
 const lines=[rx('concor','5 mg'),rx('ultrash neutra spt flnil'),rx('ultra fluid'),rx('sofa ananas wash')];
 sample.splice(0,sample.length,lines,lines,lines);
}
const hard=scenario==='hard'||scenario==='hardpoor';
if(hard){
 const core=['Concor','Brufen','Augmentin'], varied=['Farlon','Zigmox','Pruten'];
 const page=(base,i)=>[...core.map(name=>rx(name)), ...[0,1,2,3].map(k=>rx(base[(i+k)%base.length]+[' rose',' blue',' green',' silver'][k]))];
 const first=[0,1,2].map(i=>page(varied,i));
 const second=scenario==='hard'?[page(varied,0),page(varied,0),page(varied,1)]:[0,1,2].map(i=>page(['Voltaren','Flagyl','Janumet'],i));
 sample.splice(0,sample.length,...first,...second);
}

if(wordwise){
 sample.splice(0,sample.length,
  [rx('Lixan balymil first fluid'),rx('ultrash neutra spt fluid'),rx('conc zulu tablet'),rx('farlon cap'),rx('meli-gahe first'),rx('melindale cap first'),rx('sofi first')],
  [rx('Lixan balymil second fluid'),rx('ultrash neutra fluid'),rx('conc alpha tablet'),rx('zigmox cap'),rx('meli-gahe second'),rx('melindale cap second'),rx('sofi second')],
  [rx('Lixan balynil third fluid'),rx('ultrash neutra glucon fluid'),rx('conc bravo tablet'),rx('pruten cap'),rx('meli-gahe third'),rx('melindale cap third'),rx('sofi third')]);
}
if(misread){
 const cases=[rx('ultrash neutra spt flnil'),rx('sof.'),rx('conkor','5 mg'),rx('lazix','40 mg')];
 sample.splice(0,sample.length,cases,cases,cases);
}
if(outage||partialOutput){
 const first=['Concor','Brufen','Augmentin','Farlon','Quenax','Sefuran','Velix'];
 const other=['Concor','Brufen','Augmentin','Zigmox','Bespal','Tadex','Molpin'];
 const count=outage?7:4;sample.splice(0,sample.length,first.slice(0,count).map(x=>rx(x)),other.slice(0,count).map(x=>rx(x)));
}
if(duplicates){
 const listing=[rx('Concor','5 mg'),rx('Concor','5 mg'),rx('Concor','10 mg'),rx('Flagyl','500 mg')];
 sample.splice(0,sample.length,listing,listing,listing);
}
const rawReference=reference?process.argv.slice(2).map(f=>JSON.parse(fs.readFileSync(f,'utf8'))):[];
if((process.env.READER_CASE==='reference'||process.env.READER_CASE==='prose')&&!rawReference.length){console.log('SKIP '+(process.env.READER_CASE||'')+': needs the three saved reader responses as file arguments (lost with the workspace reset; re-capture from a live run)');process.exit(0)}
// Union case: one saved response also saw a line the others never returned.
if(union){
  const four=[rx('Cytotec T.'),rx('Vibramycin','100'),rx('Flagyl','500')];
  sample.splice(0,sample.length,four,four,four);
  rawReference.length=0;
  rawReference.push(...sample.map(drugs=>({ok:true,result:{drugs:JSON.parse(JSON.stringify(drugs))}})));
  rawReference[0].result.drugs.push({name:'Gyno Cost',strength:'100 mg'});
}
if(lines&&!rawReference.length)rawReference.push(...sample.map(drugs=>({ok:true,result:{drugs}})));
if(union&&rawReference[0])rawReference[0].result.drugs.push({name:'Gyno Cost',strength:'100 mg'});
// Every written line must reach the screen: a numbered line, a dotted name and an empty line.
if(lines){
  const written=[rx('1) Concor','5 mg'),rx('R. Valira mix'),rx('', '', {illegible:true})];
  sample.splice(0,sample.length,written,written,written);
  rawReference.length=0;
  rawReference.push(...sample.map(drugs=>({ok:true,result:{drugs}})));
  rawReference.push(...rawReference.slice(0,3).map(x=>JSON.parse(JSON.stringify(x))));
}
// Prose case: one response wrote its reasoning into the strength field and another into the name.
if(prose&&rawReference[0]&&rawReference[2]){
  rawReference[0].result.drugs[0].strength="T. cryptographic or similar abbreviation... let's check starts cyt, ends T., letters 8";
  rawReference[2].result.drugs[1].name="let's check the letters: probably Vibramycin";
}
const payloads=replay?process.argv.slice(2).map(f=>JSON.parse(fs.readFileSync(f,'utf8'))).filter(r=>r.ok).map(r=>r.result.drugs):sample;
const unionRows=union?4:0, lineRows=lines?3:0;
await send('Page.addScriptToEvaluateOnNewDocument',{source:`(() => {
  const real=window.fetch.bind(window), replies=${JSON.stringify(payloads)}, reference=${JSON.stringify(rawReference)}, mode=${JSON.stringify(scenario)};
  window.__requests=[]; window.__browserReadTimers=[];
  const set=window.setTimeout.bind(window);window.setTimeout=(fn,ms,...args)=>{if(ms>=75000&&ms<=78000)window.__browserReadTimers.push(ms);return set(fn,ms,...args);};
  window.fetch=(u,o)=>{
    if(!String(u?.url||u).startsWith('https://shefa-reader.halqanoor.workers.dev'))return real(u,o);
    const n=window.__requests.push(performance.now())-1;
    const respond=(body,status,headers={})=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json',...headers}});
    if(mode==='reference')return Promise.resolve(respond(reference[n]||{ok:false},reference[n]?200:500));
    if(mode==='partial-rate'){
      const pages={0:['R. Valira mix','Farlon','Nestrile'],3:['Orimox','Zephrin'],4:['Voltaren','Panadol']};
      if(pages[n])return Promise.resolve(respond({ok:true,model:'gemini-3.5-flash-lite',attempts:1,result:{drugs:pages[n].map(name=>({name}))}},200));
      return Promise.resolve(n===2?respond({ok:false,readers:[{reader:'gemini',ok:false,error:'quota'}],attempts:1},200):respond({ok:false,error:'quota',attempts:1},429));
    }
    if(mode==='recover'&&n===0)return Promise.resolve(respond({ok:false,error:'upstream',status:503,attempts:4},502));
    if(mode==='recover'&&n===1)return Promise.resolve(respond({ok:false,error:'upstream',status:503},503));
    if(mode==='recover'&&n===2)return Promise.resolve(respond({ok:false,error:'upstream',status:504},504));
    if(['partial','replay','outage','partial-output'].includes(mode)&&n>=2)return Promise.resolve(respond({ok:false,error:'upstream',status:503},503));
    const drugs=replies[mode==='recover'?n-3:n];
    return Promise.resolve(respond({ok:!!drugs,model:drugs?(n%2?'gemini-3.5-flash':'gemini-3.5-flash-lite'):undefined,...(drugs&&mode==='recover'?{attempts:2}:{}),result:{drugs}},drugs?200:500));
  };
})()`});
try {
  await send('Page.navigate',{url:`http://127.0.0.1:${PORT}/`});
  await sleep(2600);
  await ev("[...document.querySelectorAll('button')].find(x=>x.textContent.includes('تصوير')).click()");
  await sleep(700);
  const d=await send('DOM.getDocument',{depth:-1});
  const q=await send('DOM.querySelector',{nodeId:d.result.root.nodeId,selector:'input[type=file]'});
  await send('DOM.setFileInputFiles',{nodeId:q.result.nodeId,files:[IMG]});
  await sleep(1400);
  await ev("[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='تم').click()");
  await sleep(1500);
  assert.equal(await ev('window.__requests.length'), 0, 'no upload attempt at crop confirmation');
  await ev("document.querySelector('[data-cloudread]').click()");
  let rows=[];
  for(let i=0;i<100;i++){
    await sleep(500);
    rows=await ev(`[...document.querySelectorAll('[data-reader-row]')].map(x=>({text:x.innerText,editable:!!x.querySelector('input')}))`)||[];
    if(outage&&await ev(`document.body.innerText.includes('جوجل مش مستجيبة دلوقتي')`))break;
    const expected=lines?lineRows:union?unionRows:duplicates||partialOutput||partialRate||reference?3:scenario==='partial'?7:wordwise||hard?7:replay?2:misread||alternatives||shelfscan?4:9;
    // Wait for the scheduled calls to finish too: an earlier 2-read consensus must not end the wait.
    const wantCalls=lines?3:union||reference?3:partialRate?3:outage?6:partialOutput?5:duplicates||shelfscan?3:hard?6:misread||wordwise||alternatives?3:scenario==='recover'?6:replay?0:6;
    const calls=(await ev('window.__requests'))||[];
    if(!outage&&rows.length>=expected&&(!wantCalls||calls.length>=wantCalls))break;
  }
  const requests=await ev('window.__requests');
  assert.ok((await ev('window.__browserReadTimers')).includes(75000));
  assert.equal(requests.length,lines?3:union?3:reference?3:partialRate?3:outage?6:partialOutput?5:duplicates||shelfscan?3:hard?6:misread||wordwise||alternatives?3:scenario==='recover'?6:replay?requests.length:6);
  assert.ok(requests.slice(1).every((t,k)=>t-requests[k]>=4990),JSON.stringify(requests));
  if(partialRate){
    assert.equal(await ev("document.querySelector('[data-reader-failed]').dataset.readerFailed"),'2');
    assert.doesNotMatch(await ev("document.querySelector('[data-reader-failed]').innerText"),/استخدمنا/);
    assert.match(await ev('document.body.innerText'),/قراءة جزئية، وقفنا عند حد الطلبات/);
    assert.equal(await ev(`document.querySelectorAll('[data-reader-agreement],[data-photo-unclear],[data-rx-possibilities]').length`),0);
    assert.equal(rows.length,3,JSON.stringify(rows.map(x=>x.text)));
    assert.ok(rows.every(x=>x.text.trim().length>0),JSON.stringify(rows.map(x=>x.text)));
    assert.ok(rows.some(x=>/Valira/.test(x.text)),JSON.stringify(rows.map(x=>x.text)));
    assert.equal(await ev(`document.querySelectorAll('[data-rejected]').length`),0);
  }else if(!outage&&!reference){
  const failed=await ev("Number(document.querySelector('[data-reader-failed]')?.getAttribute('data-reader-failed')||0)");
  assert.equal(failed,scenario==='recover'?requests.length-3:scenario==='partial'||partialOutput?requests.length-2:replay?requests.length-2:0);
  if(failed){assert.equal(await ev("Number(document.querySelector('[data-reader-failed]').dataset.readerCalls)"),requests.length);assert.match(await ev("document.querySelector('[data-reader-failed]').innerText"),/استخدمنا/);}
  assert.match(await ev("document.querySelector('[data-reader-models]')?.getAttribute('data-reader-models')"),/gemini-3\.5-flash/);
  if(scenario==='recover'){
    assert.equal(await ev("document.querySelector('[data-provider-attempts]').dataset.providerAttempts"),'10');
    assert.equal(await ev("document.querySelector('[data-provider-attempts]').dataset.providerFailures"),'7');
    assert.match(await ev("document.querySelector('[data-provider-attempts]').innerText"),/للردود اللي فيها بيانات المحاولات بس/);
  }else assert.equal(await ev("!!document.querySelector('[data-provider-attempts]')"),false);
  }
  if(prose){
    assert.equal(rows.length,3);
    const text=await ev('document.body.innerText');
    assert.doesNotMatch(text,/cryptographic|let'?s|abbreviation|letters|probably/i);
    assert.deepEqual(await ev(`Array.from(document.querySelectorAll('[data-reader-name]'),x=>x.textContent.trim())`),['Cytotec','Vibramycin','Flagyl']);
    assert.equal(await ev(`document.querySelectorAll('[data-strength-evidence],[data-strength-single]').length`),0);
  }else if(lines){
    assert.equal(rows.length,lineRows,JSON.stringify(rows.map(x=>x.text)));
    assert.ok(rows.some(r=>/Concor/.test(r.text)),JSON.stringify(rows.map(x=>x.text)));
    assert.equal(rows.length,3,JSON.stringify(rows.map(x=>x.text)));
    assert.ok(rows.every(r=>r.text.trim().length>0),JSON.stringify(rows.map(x=>x.text)));
    assert.ok(rows.some(r=>/غير واضح/.test(r.text)));
  }else if(union){
    assert.equal(rows.length,unionRows,JSON.stringify(rows.map(x=>x.text.slice(0,40))));
    const single=await ev(`Array.from(document.querySelectorAll('[data-reader-single]'),x=>[x.getAttribute('data-reader-single'),x.innerText])`);
    assert.deepEqual(single.map(x=>x[0]),[String(unionRows-1)]);
    assert.match(single[0][1],/ظهر في قراءة واحدة/);
    assert.match(rows[unionRows-1].text,/Gyno Cost/);
    assert.ok(await ev(`document.querySelectorAll('[data-reader-agreement]').length`)>=1);
    assert.equal(await ev(`document.querySelectorAll('[data-reader-disagree]').length`),0);
  }else if(reference){
    assert.equal(rows.length,3);
    const names=await ev(`Array.from(document.querySelectorAll('[data-reader-name]'),x=>x.textContent.trim().toLowerCase())`);
    assert.deepEqual(names,['cytotec','vibramycin','flagyl']);
    assert.deepEqual(await ev(`Array.from(document.querySelectorAll('[data-reader-name]'),x=>x.textContent.trim())`),['Cytotec','Vibramycin','Flagyl']);
    assert.match(rows[1].text,/100/);
    assert.match(rows[2].text,/500/);
    const text=await ev('document.body.innerText');
    assert.doesNotMatch(text,/100mghr|Gcat|Gyno Cost|Unconfirmed number or strength/i);
        assert.equal(await ev(`document.querySelectorAll('[data-strength-evidence],[data-strength-single]').length`),0);
    assert.match(await ev('document.body.innerText'),/سيتوتيك/);
    // A nearby but different drug is never offered as a spelling fix.
    assert.doesNotMatch(await ev('document.body.innerText'),/سيتوميد|cytomid/i);
  }else if(partialRate){
    assert.equal(rows.length,3);
  }else if(outage){
    // A read that succeeded is never thrown away because the rest hit an outage.
    for(let i=0;i<24&&!rows.length;i++){await sleep(500);rows=await ev(`[...document.querySelectorAll('[data-reader-row]')].map(x=>({text:x.innerText,editable:!!x.querySelector('input')}))`)||[];}
    assert.ok(rows.length>=1,JSON.stringify(rows));
    assert.match(await ev('document.body.innerText'),/جوجل مش مستجيبة دلوقتي، جرّب تاني بعد شوية/);
    assert.equal(await ev(`!!document.querySelector('[data-photo-unclear]')`),false);
  }else if(partialOutput){
    assert.equal(rows.length,3);
    assert.ok(rows.every(x=>!x.text.includes('[غير واضح]')));
  }else if(shelfscan){
    assert.equal(rows.length,4);
    assert.equal(await ev(`document.querySelectorAll('[data-rx-possibilities="0"] button').length`),1);
    assert.match(rows[1].text,/العلامة موجودة، اكتب النوع الموجود على العبوة/);
    assert.equal(await ev(`document.querySelectorAll('[data-rx-possibilities]').length`),1);
    await ev(`document.querySelector('[data-rx-possibilities="0"] button').click()`);await sleep(300);
    assert.ok(await ev(`document.querySelector('[data-shelf-card]')?.innerText.includes('ريجولاين')`));
    assert.equal(await ev(`!!document.querySelector('#alts')`),false);
  }else if(duplicates){
    assert.equal(rows.length,3);
    assert.equal(rows.filter(x=>x.text.includes('Concor')).length,2);
    assert.ok(rows.some(x=>x.text.includes('5 mg'))&&rows.some(x=>x.text.includes('10 mg')));
  }else if(alternatives){
    assert.equal(rows.length,4);
    const cards=await ev(`Array.from(document.querySelectorAll('[data-rx-possibilities]'), node=>({row:+node.getAttribute('data-rx-possibilities'),labels:[...node.querySelectorAll('button')].map(x=>x.innerText),head:node.firstElementChild.innerText}))`);
    assert.match(rows[0].text,/القراءات متفقة[\s\S]+concor/);
    const concor=cards.find(c=>c.row===0);
    assert.equal(concor.labels.length,3);
    assert.match(concor.labels[0],/كونكور 5مجم/);
    assert.equal(concor.head,'احتمالات مش تأكيد — اختار الصح');
    assert.ok(concor.labels.slice(1).every(x=>x.includes('تركيز مختلف عن المقروء')));
    assert.ok(rows[1].editable&&rows[1].text.includes('مش لاقي في الكاتالوج'));
    assert.doesNotMatch(cards.filter(c=>c.row===1||c.row===2).flatMap(c=>c.labels).join(' '),/الترا فير غسول|ultra fair facial wash/i);
    const select=idx=>ev(`document.querySelectorAll('[data-rx-possibilities="0"] button')[${idx}].click()`);
    await select(0); await sleep(200);
    assert.equal(await ev(`document.querySelectorAll('[data-rx-possibilities="0"] button[aria-pressed="true"]').length`),1);
    await select(1); await sleep(200);
    assert.equal(await ev(`document.querySelectorAll('[data-rx-possibilities="0"] button[aria-pressed="true"]').length`),1);
    assert.equal(await ev(`document.querySelectorAll('[data-rx-possibilities="0"] button')[0].getAttribute('aria-pressed')`),'false');
    assert.equal(await ev(`document.querySelector('[data-reader-name="0"]').innerText`),'concor');
  }else if(hard){
    assert.equal(rows.length,7);
    assert.equal(rows.filter(x=>x.text.includes('[غير واضح]')).length,scenario==='hard'?0:4);
    assert.equal(await ev(`!!document.querySelector('[data-photo-unclear]')`),false);
    assert.ok(rows.some(x=>x.text.includes('Concor')));
    if(scenario==='hard')assert.ok(rows.some(x=>x.text.includes('Farlon rose')));
  }else if(wordwise){
    assert.equal(rows.length,7);
    for(const [i,name] of ['Lixan balymil fluid','ultrash neutra fluid','conc tablet'].entries()){
      assert.equal(await ev(`document.querySelector('[data-reader-name="${i}"]').innerText`),name);
      if(i===2){assert.match(rows[i].text,/القراءة غير متفقة/);assert.equal(await ev(`!!document.querySelector('[data-rx-possibilities="2"]')`),true);}else assert.ok(rows[i].editable&&rows[i].text.includes('مش لاقي في الكاتالوج'));
      assert.doesNotMatch(rows[i].text,/\[غير واضح\]|القراءات متفقة/);
      assert.match(rows[i].text,/القراءة غير متفقة/);
    }
    assert.ok(rows[3].editable&&rows[3].text.includes('[غير واضح]'));
    for(const [idx,name] of [[4,'meli-gahe'],[5,'melindale cap'],[6,'sofi']]){
      assert.ok(rows[idx].editable&&rows[idx].text.includes(name)&&rows[idx].text.includes('مش لاقي في الكاتالوج'));
      assert.doesNotMatch(rows[idx].text,/قراءة جزئية/);
    }
    assert.equal(await ev(`document.querySelectorAll('[data-reader-agreement]').length`),0);
  }else if(misread){
    const text=await ev('document.body.innerText');
    assert.equal(rows.length,4);
    assert.ok(rows[0].editable&&rows[0].text.includes('ultrash neutra spt flnil')&&rows[0].text.includes('مش لاقي في الكاتالوج'));
    assert.ok(rows[1].editable&&rows[1].text.includes('[غير واضح]'));
    assert.doesNotMatch(rows[1].text,/sof\.|القراءات متفقة|القراءة غير متفقة/i);
    assert.doesNotMatch(text,/ultra fair facial wash|الترا فير غسول للوجه/i);
    assert.ok(!rows[2].editable&&!rows[3].editable);
    assert.match(text,/كونكور/);
    assert.match(text,/لا[زس]يكس/);
  }else if(replay){
    const text=await ev('document.body.innerText');
    const target=rows.find(row=>/ultrash/i.test(row.text));
    if(target)assert.ok(target.editable&&target.text.includes('مش لاقي في الكاتالوج'));
    assert.ok(requests.length>=5&&requests.length<=6);
    console.log('REPLAY_ROWS',JSON.stringify(await ev(`Array.from(document.querySelectorAll('[data-reader-row]'), row=>({read:row.querySelector('[data-reader-name]')?.innerText,options:[...(document.querySelector('[data-rx-possibilities=\"'+row.dataset.readerRow+'\"]')?.querySelectorAll('button')||[])].map(x=>x.innerText)}))`)));
    assert.doesNotMatch(text,/ultra fair facial wash|الترا فير غسول للوجه/i);
  }else if(scenario==='partial'){
    assert.ok(rows.some(x=>x.text.includes('Concor')&&x.text.includes('القراءات متفقة')&&!x.editable));
    assert.match(await ev("document.querySelector('[data-reader-failed]').innerText"),/الطلبات اللي فشلت: 4 من 6/);
  }else{
  assert.equal(rows.length, 9);
  assert.equal(rows.filter(x=>x.text.includes('[غير واضح]')&&x.editable).length, 2);
  assert.ok(rows.some(x=>x.text.includes('Augmentin')&&!x.text.includes('القراءات متفقة')&&!x.editable));
  for (const name of ['sofin cli','melingate cap']) assert.ok(rows.some(x=>x.text.includes(name)&&x.text.includes('مش لاقي في الكاتالوج')&&x.editable));
  for (const name of ['Rivan balymil','Nevoi chi']) assert.ok(rows.some(x=>x.text.includes(name)&&x.text.includes('القراءة غير متفقة')&&!x.text.includes('[غير واضح]')));
  assert.ok(rows[6].text.includes('150')&&rows[6].editable);
  for (const row of rows.filter(r=>r.text.includes('[غير واضح]'))) assert.doesNotMatch(row.text,/القراءات متفقة|القراءة غير متفقة/);
  assert.doesNotMatch(rows[5].text,/القراءات متفقة|القراءة غير متفقة/);
  assert.match(rows[5].text,/القراءات اختلفت في الرقم أو وحدة التركيز/);assert.ok(/120/.test(rows[5].text)&&/180/.test(rows[5].text));
  assert.match(rows[6].text,/رقم أو تركيز غير مؤكد، راجعه: /);
  assert.ok(await ev(`document.querySelectorAll('[data-reader-readings]').length`)>=2);
  assert.ok(rows.some(r=>r.text.includes('اللي اتقرا')));
  assert.equal(await ev(`document.querySelectorAll('[data-rx-possibilities]').length+document.querySelectorAll('[data-no-nearby]').length`),rows.length);
  assert.ok(rows.some(x=>x.text.includes('Concor')&&x.text.includes('القراءات متفقة')&&!x.editable));
  const text=await ev('document.body.innerText');
  assert.doesNotMatch(text, /sofa ananas|melatex|balkis|blemil|كونازول|Augmenten|Augmentan/i);
  }
  if(!replay&&!misread&&!wordwise&&!hard&&!alternatives&&!partialRate&&!reference&&!outage&&!partialOutput&&!duplicates&&!shelfscan&&scenario!=='partial'){
  const badges=await ev(`Array.from(document.querySelectorAll('[data-reader-agreement]'), badge=>{
    const row=badge.closest('[data-reader-row]'), name=badge.nextElementSibling;
    return {row:row?.getAttribute('data-reader-row'),name:name?.getAttribute('data-reader-name'),
      heading:badge.parentElement.hasAttribute('data-reader-heading'),
      before:!!name&&badge.getBoundingClientRect().bottom<=name.getBoundingClientRect().top,
      kind:badge.getAttribute('data-reader-agreement')};
  })`);
  // Only a name the catalogue actually has keeps an agreement badge.
  assert.deepEqual(badges.map(x=>Number(x.row)),[3]);
  assert.ok(badges.every(x=>x.row===x.name&&x.heading&&x.before));
  if(scenario==='recover'){
    assert.deepEqual(badges.map(x=>x.kind),['exact']);
    assert.deepEqual((await ev(`Array.from(document.querySelectorAll('[data-reader-offcatalogue]'),x=>+x.getAttribute('data-reader-offcatalogue'))`)),[1,2]);
    assert.deepEqual((await ev(`Array.from(document.querySelectorAll('[data-reader-disagree]'),x=>+x.getAttribute('data-reader-disagree'))`)),[4,7,8]);
  }
  const edited=await ev(`(()=>{
    const field=document.querySelector('[data-unread="1"]');field.value='Concor';field.dispatchEvent(new FocusEvent('focusout',{bubbles:true}));return true;
  })()`);
  assert.ok(edited);
  await sleep(200);
  assert.equal(await ev(`!!document.querySelector('[data-reader-row="1"] [data-reader-agreement]')`),false);
  assert.equal(await ev(`document.querySelector('[data-reader-row="1"] [data-reader-name]').innerText`),'Concor');
  }
  if (process.env.SCREENSHOT) {
    if(reference){await ev("document.scrollingElement.scrollTop=0");await sleep(250);}
    else await ev("([...document.querySelectorAll('.rs-warn')].find(x=>x.textContent.includes('جوجل مش مستجيبة'))||document.querySelector('[data-reader-failed]')||document.querySelector('[data-photo-unclear]')||document.querySelector('[data-reader-agreement]')||document.querySelector('[data-reader-row=\"4\"]')).scrollIntoView({block:'center'})");
    const size=await ev("({w:Math.max(document.scrollingElement.scrollWidth,390),h:document.scrollingElement.scrollHeight})");
    const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width:390,height:Math.min(size.h,3000),scale:1}});
    fs.writeFileSync(process.env.SCREENSHOT,Buffer.from(shot.result.data,'base64'));
  }
  console.log('PASS',union?'union rows='+unionRows:scenario,'attempts:',requests.length,'gaps:',requests.slice(1).map((t,k)=>Math.round(t-requests[k])),'ms');
} finally {
  ws.close(); chrome.kill('SIGKILL'); server.close();
}
