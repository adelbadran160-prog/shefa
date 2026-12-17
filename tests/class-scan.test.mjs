// Class-term sweep test. Run: node tests/class-scan.test.mjs
// The Arabic class line on a card never transliterates an English term into
// Arabic letters. A term the dictionary knows reads in Arabic; a term it does
// not know stays in English, exactly as the catalogue writes it. Vitamin
// letters stay Latin so C can never be read as K.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'out/main.js'), 'utf8');
const fail = [];

// catalogue
const probe = src.indexOf('awadist joint 665mg 20 tabs');
let start = src.lastIndexOf('=[[', probe); start = src.indexOf('[[', start);
let depth = 0, end = -1, inStr = false;
for (let i = start; i < src.length; i++) { const c = src[i];
  if (inStr) { if (c === '\\') { i++; continue; } if (c === '"') inStr = false; continue; }
  if (c === '"') { inStr = true; continue; }
  if (c === '[') depth++; else if (c === ']') { depth--; if (depth === 0) { end = i + 1; break; } } }
const rows = new Function('return ' + src.slice(start, end))();
if (rows.length < 27000) fail.push('the catalogue did not load (' + rows.length + ' rows)');

// dictionary and the two functions under test
function slice(src, needle) {
  const i = src.indexOf(needle);
  let d = 0, j = i, instr = false;
  for (; j < src.length; j++) { const c = src[j];
    if (instr) { if (c === '\\') { j++; continue; } if (c === '"') instr = false; continue; }
    if (c === '"') { instr = true; continue; }
    if (c === '{') d++; else if (c === '}') { d--; if (d === 0) { j++; break; } } }
  return src.slice(src.indexOf('{', i), j);
}
const dict = new Function('return ' + slice(src, 'SHEFA_CLASS_AR={'))();
function fn(src, name) {
  const i = src.indexOf('function ' + name);
  let d = 0, j = src.indexOf('{', i), instr = false;
  for (; j < src.length; j++) { const c = src[j];
    if (instr) { if (c === '\\') { j++; continue; } if (c === '"') instr = false; continue; }
    if (c === '"') { instr = true; continue; }
    if (c === '{') d++; else if (c === '}') { d--; if (d === 0) { j++; break; } } }
  return src.slice(i, j);
}
const titleSrc = fn(src, '__title');
const clsSrc = fn(src, '__cls');
const __title = new Function('return ' + titleSrc.trim())();
const __cls = new Function('SHEFA_CLASS_AR', '__title', 'return ' + clsSrc.trim())(dict, __title);

const values = new Map();
for (const r of rows) { const v = String(r[4] || '').trim(); if (v) values.set(v, (values.get(v) || 0) + 1); }
console.log('catalogue rows ' + rows.length + ' · distinct class values ' + values.size + ' · dictionary entries ' + Object.keys(dict).length);

// 1. no transliteration: a part with no Arabic entry must come out in English
let translit = [], english = 0;
for (const [v] of values) {
  for (const part of v.split(/[.,]/).map(x => x.trim()).filter(Boolean)) {
    if (dict[part.toLowerCase()]) continue;
    if (!/[A-Za-z]/.test(part)) continue;
    const rendered = __cls(part, true);
    if (!/[A-Za-z]/.test(rendered)) translit.push(v + ' -> ' + rendered);
    else english++;
  }
}
console.log('parts with no Arabic entry, rendered in English: ' + english + ' · rendered in Arabic letters (transliteration): ' + translit.length);
if (translit.length) fail.push(translit.length + ' class terms are still transliterated, e.g. ' + translit.slice(0, 3).join(' | '));

// 2. the hundred most used terms are all real Arabic
const subs = new Map();
for (const r of rows) { const v = String(r[4] || '').trim(); if (!v) continue; for (const p of v.split(/[.,]/).map(x => x.trim()).filter(Boolean)) subs.set(p.toLowerCase(), (subs.get(p.toLowerCase()) || 0) + 1); }
const top = [...subs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 100);
const topMissing = top.filter(([k]) => !dict[k]);
console.log('top-100 terms without Arabic: ' + topMissing.length + (topMissing.length ? ' -> ' + topMissing.map(x => x[0]).join(', ') : ''));
if (topMissing.length) fail.push('top-100 terms still in English: ' + topMissing.map(x => x[0]).join(', '));

// 3. vitamin letters
const vit = { 'vitamin c': 'فيتامين C', 'vitamin d': 'فيتامين D', 'vitamin k': 'فيتامين K', 'vitamin b12': 'فيتامين B12', 'vitamin b6': 'فيتامين B6', 'vitamin a': 'فيتامين A', 'vitamin e': 'فيتامين E', 'vitamin d3': 'فيتامين D3' };
for (const [k, want] of Object.entries(vit)) {
  const got = __cls(k, true);
  console.log(k + ' -> ' + got);
  if (got !== want) fail.push(k + ' reads "' + got + '" instead of "' + want + '"');
}
if (/فيتامين ك/.test(__cls('vitamin c', true))) fail.push('vitamin C still reads فيتامين ك');

// 4. the augmentin line says بنسلين once
const aug = __cls('antibiotic.penicillin with b-lactamase inhibitor.antibiotic', true);
console.log('augmentin class: ' + aug);
if ((aug.match(/بنسلين/g) || []).length > 1) fail.push('the augmentin class line repeats بنسلين: ' + aug);
if (!/مضاد حيوي/.test(aug)) fail.push('the augmentin class line lost its antibiotic part');

// 5. a value that mixes a known and an unknown term keeps both, without letters converted
const mix = __cls('antibiotic.some unknown class', true);
console.log('mixed: ' + mix);
if (!/مضاد حيوي/.test(mix)) fail.push('the known part of a mixed class line was lost');
if (!/Some Unknown Class/.test(mix)) fail.push('an unknown class term was not left in English: ' + mix);

if (fail.length) { console.log('FAIL'); fail.forEach(f => console.log(' - ' + f)); process.exit(1); }
console.log('PASS');
