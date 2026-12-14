// Measure one set: OCR lines (ocr_corners) [+ table rows (doc_ocr)] -> pipeline.prepare -> on-device model picks candidates -> toX -> assemble (server code, unchanged).
// Usage: node eval_choice.mjs <52|hard|smish> [--android] [--reuse]   -> $EVAL_OUT/preds_<set>[_android].json  (then: python3 score_choice.py)
// --android: no table recognition, only the lines' four corners + deskew (what ML Kit gives). --reuse: keep the model answers of an earlier run.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { assemble } from '../../api/analyze.js';
import { prepare, toX, INSTRUCTIONS } from '../pipeline.js';
import { OUT, BIN, TODAY } from './paths.mjs';

const SET = process.argv[2], ANDROID = process.argv.includes('--android'), TAG = `_${SET}${ANDROID ? '_android' : ''}`;
const j = (p) => JSON.parse(readFileSync(p, 'utf8'));
const ocr = j(join(OUT, `ocr_${SET}.json`));
const rowsFile = join(OUT, `rows_${SET}.json`);
const tables = !ANDROID && existsSync(rowsFile) ? Object.fromEntries(j(rowsFile).map((d) => [d.file, d.tableRows])) : {};
const prep = Object.fromEntries(ocr.map((o) => [o.file, prepare(o.lines, TODAY, tables[o.file] || [])]));

const asks = ocr.filter((o) => prep[o.file].chars >= 8).map((o) => ({ id: o.file, instructions: INSTRUCTIONS, prompt: prep[o.file].prompt, props: prep[o.file].props }));
const inF = join(OUT, `fm_in${TAG}.json`), outF = join(OUT, `fm_out${TAG}.json`);
writeFileSync(inF, JSON.stringify(asks, null, 1));
if (!(process.argv.includes('--reuse') && existsSync(outF))) execFileSync(join(BIN, 'fm'), [inF, outF], { stdio: 'inherit' });
const fm = Object.fromEntries(j(outF).map((r) => [r.id, r]));

const pred = (p, choice, opt) => {
  const x = toX(p, choice, opt), out = assemble(x, null, TODAY);
  return { kind: out.status === 'none' ? 'none' : out.status === 'retake' ? 'unreadable' : x.kind, amount: out.amount.value, due: out.due.date, level: out.scam.level,
    status: out.status, signals: x.scam_risk.signals };
};
const preds = {};
for (const o of ocr) {
  const p = prep[o.file], r = fm[o.file], ans = r && r.answer ? r.answer : null;
  // rules: no model. choice: model picks, no rule key. twokey: model picks and the rule's label must agree (the shipped setting).
  preds[o.file] = { rules: pred(p, null, { twoKey: true }), choice: pred(p, ans, { twoKey: false }), twokey: pred(p, ans, { twoKey: true }), fm: r ? (ans || { error: r.error }) : null,
    fm_sec: r ? r.sec : null, ocr_sec: o.sec ?? null, chars: p.chars, sharp: +p.sharp.toFixed(2), cands: { amounts: p.amounts.map((c) => c.value), dates: p.dates.map((c) => c.value) } };
}
writeFileSync(join(OUT, `preds${TAG}.json`), JSON.stringify(preds, null, 1));
const secs = Object.values(fm).filter((r) => r.answer).map((r) => r.sec);
console.log(`${SET}${ANDROID ? ' (android)' : ''}: 모델 답 ${secs.length}/${asks.length}, 거절·오류 ${asks.length - secs.length}, 평균 ${(secs.reduce((a, b) => a + b, 0) / secs.length).toFixed(2)}초`);
