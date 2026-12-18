// On-device text cleanup test. Run: node tests/rxclean.test.mjs
// The reader cleans what it read before anyone sees it: the unit the OCR
// mangles after a number, and the classic letter confusions inside a number.
// It never touches a word, and it never touches Arabic letters.
import fs from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve(import.meta.dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'out/main.js'), 'utf8');
const fail = [];
const i = src.indexOf('function __rxClean');
if (i < 0) { console.log('FAIL'); console.log(' - the cleanup is not in the bundle'); process.exit(1); }
const body = src.slice(i, src.indexOf('function ', i + 10));
const __rxClean = new Function('return ' + body.trim())();
const cases = [
  ['concor 5myg tabs', 'concor 5mg tabs'],
  ['augmentin 525my tabs', 'augmentin 525mg tabs'],
  ['janumet 50/1000myg tabs', 'janumet 50/1000mg tabs'],
  ['flagyl 500 mq tabs', 'flagyl 500mg tabs'],
  ['glucophage 85O mg tabs', 'glucophage 850 mg tabs'],
  ['panadol 5O0mg tabs', 'panadol 500mg tabs'],
  ['crestor 2Omg tabs', 'crestor 20mg tabs'],
  ['zithromax 5OOmg caps', 'zithromax 500mg caps'],
  ['after food', 'after food'],
  ['pharmacy my', 'pharmacy my'],
  ['بانادول 500 مجم اقراص', 'بانادول 500 مجم اقراص'],
  ['اوجمنتين 625 مجم اقراص', 'اوجمنتين 625 مجم اقراص']
];
for (const [inp, want] of cases) {
  const got = __rxClean(inp);
  console.log(JSON.stringify(inp) + ' -> ' + JSON.stringify(got));
  if (got !== want) fail.push('"' + inp + '" became "' + got + '", expected "' + want + '"');
}
if (fail.length) { console.log('FAIL'); fail.forEach(f => console.log(' - ' + f)); process.exit(1); }
console.log('PASS');
