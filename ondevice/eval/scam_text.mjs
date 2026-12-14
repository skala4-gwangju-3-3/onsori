// Scam judgement on typed sentences, rules only (no model answer), each shown as a text-message screen: 위험, 주의 or 낮음.
// Run: node ondevice/eval/scam_text.mjs <set.tsv> [pipeline.js of another rules version]
// set.tsv: label<TAB>[source<TAB>]text per line, label scam|normal, '#' lines skipped. Prints misses and false alarms by level.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { assemble } from '../../api/analyze.js';
const [setPath, pipePath = new URL('../pipeline.js', import.meta.url).pathname] = process.argv.slice(2);
const P = await import(pathToFileURL(resolve(pipePath)).href);
const T = '2026-12-15';
const L = (texts) => texts.map((text, i) => ({ text, conf: 1, x: 0.1, y: 0.05 + i * 0.05, w: 0.8, h: 0.03 }));
const rows = readFileSync(setPath, 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => { const f = l.split('\t'); return [f[0], f[f.length - 1]]; });
// level: '위험' = high, '주의' = medium (a link alone, the page's own caution screen) or the on-device caution line (v7)
const levelOf = (text) => {
  // '오후 3:21' is the chat timestamp a message screenshot carries, so the text takes the message path
  const out = assemble(P.toX(P.prepare(L(['오후 3:21', text]), T), null), null, T);
  return out.scam.level === 'high' ? '위험' : out.scam.level === 'medium' || out.actions.includes(P.CAUTION) ? '주의' : '낮음';
};
const n = { scam: { 위험: 0, 주의: 0, 낮음: 0 }, normal: { 위험: 0, 주의: 0, 낮음: 0 } };
for (const [label, text] of rows) {
  if (!n[label]) throw new Error(`label must be scam or normal: ${label}`);
  const level = levelOf(text);
  n[label][level]++;
  if (label === 'scam' && level === '낮음') console.log('놓침        |', text);
  if (label === 'normal' && level !== '낮음') console.log(`괜한 ${level}   |`, text);
}
const sum = (o) => o.위험 + o.주의 + o.낮음;
console.log(`rules v${P.RULES.version}: 사기 ${sum(n.scam)}개 중 놓침 ${n.scam.낮음}·주의 ${n.scam.주의}·위험 ${n.scam.위험}, 정상 ${sum(n.normal)}개 중 괜한 주의 ${n.normal.주의}·괜한 위험 ${n.normal.위험}`);
