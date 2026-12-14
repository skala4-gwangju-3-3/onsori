// Where the eval reads and writes. EVAL_OUT: results folder (default ./out). EVAL_BIN: built swift tools (default $EVAL_OUT/bin).
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
export const HERE = dirname(fileURLToPath(import.meta.url));
export const OUT = resolve(process.env.EVAL_OUT || join(HERE, 'out'));
export const BIN = resolve(process.env.EVAL_BIN || join(OUT, 'bin'));
export const TODAY = '2026-12-14'; // the date the sets (and scam_rules.json) are written for
