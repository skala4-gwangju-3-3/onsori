#!/usr/bin/env python3
"""Does the gate in score_choice.py really bite? Build a perfect result from answers.json (must exit 0), then break one thing at a time (must exit 1).
Usage: EVAL_OUT=<a finished results folder> [ONSORI_52_SRC=… or EVAL52_*] python3 selftest_score.py   (reads preds_52.json for the 52-picture sets; writes only to a temp folder)"""
import json, os, shutil, subprocess, sys, tempfile
HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.environ.get('EVAL_OUT') or os.path.join(HERE, 'out')
ans = json.load(open(f'{HERE}/answers.json'))
HAS52 = bool(os.environ.get('ONSORI_52_SRC') or (os.environ.get('EVAL52_V1_ANSWERS') and os.environ.get('EVAL52_V2_DIR')))  # the same switch as score_choice.py

def build(tmp):
    p52 = json.load(open(f'{SRC}/preds_52.json')) if HAS52 else {}  # run_eval.sh writes no preds_52 without it
    for f, p in p52.items(): p['choice'] = p['twokey'] = p['rules']  # 'rules' meets every 52-picture criterion in the real run: a known-good base
    hard = {i + '.png': {m: {'amount': a['amount'], 'due': a['due'], 'level': 'low', 'kind': 'paper', 'signals': []} for m in ('rules', 'choice', 'twokey')} | {'cands': {'amounts': [], 'dates': []}, 'fm': None, 'fm_sec': 0, 'ocr_sec': 0} for i, a in ans['hard'].items()}
    smish = {i + '.png': {m: {'amount': None, 'due': None, 'level': 'high' if a['expect'] == 'scam' else 'low', 'kind': 'message', 'signals': []} for m in ('rules', 'choice', 'twokey')} | {'fm': None, 'fm_sec': 0, 'ocr_sec': 0} for i, a in ans['smish'].items()}
    for tag in ('', '_android'):
        for s, d in (('52', p52), ('hard', hard), ('smish', smish)): json.dump(d, open(f'{tmp}/preds_{s}{tag}.json', 'w'))

def run(tmp): return subprocess.run([sys.executable, f'{HERE}/score_choice.py'], env={**os.environ, 'EVAL_OUT': tmp}, capture_output=True, text=True).returncode

def mutate(tmp, set_, fn):
    path = f'{tmp}/preds_{set_}.json'; d = json.load(open(path)); fn(d); json.dump(d, open(path, 'w'))

def wrong_amount(d): [d['hb01.png'][m].update(amount=1) for m in ('rules', 'twokey')]
def hold_many(d):  # 20 of 48 items not said: 28/48 = 58% < 60%
    for i, k in enumerate(list(d)[:10]): [d[k][m].update(amount=None, due=None) for m in ('rules', 'twokey')]
def two_scams_missed(d): [d[k][m].update(level='low') for k in ('sm01.png', 'sm02.png') for m in ('rules', 'twokey')]  # 30/32 = 93.75% < 95%
def two_false_alarms(d): [d[k][m].update(level='high') for k in ('ok01.png', 'ok02.png') for m in ('rules', 'twokey')]  # 8/10 < 9
def wrong_52(d): [d['p10.jpg'][m].update(amount=1) for m in ('rules', 'twokey')]

TESTS = [('hard: 틀리게 확정 1건', 'hard', wrong_amount), ('hard: 맞게 확정 58%', 'hard', hold_many), ('smish: 스미싱 93.75%', 'smish', two_scams_missed),
         ('smish: 정상 문자 오경보 2건', 'smish', two_false_alarms), ('52장: 틀리게 확정 1건', '52', wrong_52)]
if not HAS52: TESTS = [t for t in TESTS if t[1] != '52']; print('52장 건너뜀 (EVAL52_* / ONSORI_52_SRC 없음)')  # score_choice.py skips them too
ok = True
tmp = tempfile.mkdtemp()
try:
    build(tmp); good = run(tmp); print(f'완전한 결과 → 종료 코드 {good} (0이어야 함)'); ok &= good == 0
    for name, set_, fn in TESTS:
        build(tmp); mutate(tmp, set_, fn); code = run(tmp); print(f'{name} → 종료 코드 {code} (1이어야 함)'); ok &= code == 1
finally: shutil.rmtree(tmp)
print('자체 검사', '통과' if ok else '실패'); sys.exit(0 if ok else 1)
