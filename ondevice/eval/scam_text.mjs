// Scam judgement on typed sentences, rules only (no model answer), each shown as a text-message screen.
// Run: node ondevice/eval/scam_text.mjs <set.tsv> [pipeline.js of another rules version]
// set.tsv: label<TAB>[source<TAB>]text per line, label scam|normal, '#' lines skipped. Prints misses and false alarms.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { assemble } from '../../api/analyze.js';
const [setPath, pipePath = new URL('../pipeline.js', import.meta.url).pathname] = process.argv.slice(2);
const P = await import(pathToFileURL(resolve(pipePath)).href);
const T = '2026-12-15';
const L = (texts) => texts.map((text, i) => ({ text, conf: 1, x: 0.1, y: 0.05 + i * 0.05, w: 0.8, h: 0.03 }));
const rows = readFileSync(setPath, 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => { const f = l.split('\t'); return [f[0], f[f.length - 1]]; });
let miss = 0, alarm = 0, scams = 0;
for (const [label, text] of rows) {
  // '오후 3:21' is the chat timestamp a message screenshot carries, so the text takes the message path
  const warned = assemble(P.toX(P.prepare(L(['오후 3:21', text]), T), null), null, T).scam.level !== 'low';
  if (label === 'scam') { scams++; if (!warned) { miss++; console.log('놓침     |', text); } } else if (warned) { alarm++; console.log('괜한 경고 |', text); }
}
console.log(`rules v${P.RULES.version}: 사기 ${scams}개 중 놓침 ${miss}, 정상 ${rows.length - scams}개 중 괜한 경고 ${alarm}`);
