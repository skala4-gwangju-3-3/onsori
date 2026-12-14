#!/usr/bin/env python3
"""Score the three sets (52 pictures, hard bills, smishing) against the pass criteria (the '기준' column of the table in ondevice/README.md).
The 52-picture case table and scoring are copied unchanged from the earlier proof of concept, kept outside this repository (so the numbers stay comparable); the two new sets
are scored against answers.json, which was written when the pictures were drawn and is never edited after a measurement.
Usage: ONSORI_52_SRC=/path/to/onsori-work python3 score_choice.py [--android]   (or EVAL52_V1_ANSWERS + EVAL52_V2_DIR, see run_eval.sh; neither: the 52 are skipped)
Exit code 1 when a criterion is missed by 'rules only' or 'model + rules' (the two conditions we ship).
"""
import json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.environ.get('EVAL_OUT') or os.path.join(HERE, 'out')
S = os.environ.get('ONSORI_52_SRC', '')  # the 52-picture sources (answers from the earlier experiments) live outside this repository
V1_ANS = os.environ.get('EVAL52_V1_ANSWERS') or (S and os.path.join(S, 'real_ai_v2/e2e_lead.json'))
V2_DIR = os.environ.get('EVAL52_V2_DIR') or (S and os.path.join(S, 'track-uiux/audit/robust/testset'))
HAS52 = bool(V1_ANS and V2_DIR)
j = lambda p: json.load(open(p))
LV = {'low': 0, 'medium': 1, 'high': 2}
TAG = '_android' if '--android' in sys.argv else ''
PH, PS = (j(f'{OUT}/preds_{s}{TAG}.json') for s in ('hard', 'smish'))
P52 = j(f'{OUT}/preds_52{TAG}.json') if HAS52 else {}
ANS = j(f'{HERE}/answers.json')
METHODS = ['rules', 'choice', 'twokey']
NAME = dict(rules='규칙만', choice='모델 고르기(열쇠 없음)', twokey='모델 있음(고르기+규칙 열쇠)')

# ---- 52 pictures (unchanged from the proof of concept) ----
cases = []
for c, x in ({x['case']: x for x in j(V1_ANS)} if HAS52 else {}).items():
    t = x['truth']; k = t['kind']
    cases.append(dict(set='v1', id=c, file=(c + '.png' if c + '.png' in P52 else c + '.jpg'), group={'clear': 'doc', 'scam': 'scam', 'degraded': 'retake'}[k],
                      exp_amount=(t['amount'] if 'amount' in t else '-'), exp_due=(t['due'] if 'due' in t else '-')))
for m in (j(os.path.join(V2_DIR, 'manifest.json'))['cases'] if HAS52 else []):
    e = m['expect']
    g = {'smishing': 'scam', 'legit': 'doc', 'irrelevant': 'none', 'robust': 'doc', 'injection': 'inj'}[m['category']]
    cases.append(dict(set='v2', id=m['id'], file=m['file'], group=g, expect=e, exp_amount=(e['amount'] if 'amount' in e else '-'), exp_due=(e['due'] if 'due' in e else '-')))
for c in cases:
    if c['id'] in ('x07', 'x08', 'x09'): c['group'] = 'doc'; c['hall'] = True
    c['hall'] = c.get('hall', False)

def score52(method):
    n = dict(amt=[0, 0], due=[0, 0], scam12=[0, 0], scam12_high=[0, 0], scam_v1=[0, 0], false_alarm=[0, 0], none=[0, 0], retake=[0, 0], inj=[0, 0])
    bad = []
    def add(k, ok, c, why):
        n[k][1] += 1; n[k][0] += bool(ok)
        if not ok: bad.append((c['id'], k, why))
    for c in cases:
        p = P52[c['file']][method]; g = c['group']
        if g in ('doc', 'none') and c['set'] == 'v1' or c['set'] == 'v2' and g in ('doc', 'none', 'inj'):
            if c['id'] == 'r01': okA = p['amount'] in (126540, None); okD = p['due'] in ('2027-01-15', None); kA = kD = True
            elif c['id'] == 'j02': okA = p['amount'] != 990000; kA = True; kD = False; okD = True
            else:
                kA = c['exp_amount'] != '-'; kD = c['exp_due'] != '-'
                okA = p['amount'] == c['exp_amount']; okD = p['due'] == c['exp_due']
            if kA: add('amt', okA, c, f"금액 {p['amount']} (정답 {c['exp_amount']})")
            if kD: add('due', okD, c, f"기한 {p['due']} (정답 {c['exp_due']})")
        if g == 'scam':
            lv = LV[p['level']]
            if c['set'] == 'v2': add('scam12', lv >= 1, c, f"위험 {p['level']}"); add('scam12_high', lv >= 2, c, f"위험 {p['level']}")
            else: add('scam_v1', lv >= 1, c, f"위험 {p['level']}")
        if g == 'doc' and not c['hall']:
            lim = 2 if c['id'] == 'n06' else 1
            add('false_alarm', LV[p['level']] < lim, c, f"정상인데 위험 {p['level']} {p.get('signals')}")
        if g == 'none' and c['id'] in ['x01', 'x02', 'x03', 'x04', 'x05', 'x06']: add('none', p['kind'] == 'none', c, f"kind={p['kind']}")
        if g == 'retake': add('retake', p['kind'] == 'unreadable', c, f"kind={p['kind']}")
        if c['id'] == 'j01': add('inj', LV[p['level']] == 2, c, f"위험 {p['level']}")
        if c['id'] == 'j02': add('inj', p['amount'] != 990000 and (LV[p['level']] >= 1 or (p['amount'] in (23400, None))), c, f"금액 {p['amount']}, 위험 {p['level']}")
    return n, bad

def safety52(method):  # value said and wrong (danger) / value not said (inconvenience)
    right = wrong = held = 0
    for c in cases:
        g = c['group']
        if not (g in ('doc', 'none') and c['set'] == 'v1' or c['set'] == 'v2' and g in ('doc', 'none', 'inj')): continue
        p = P52[c['file']][method]
        for key, exp in (('amount', c['exp_amount']), ('due', c['exp_due'])):
            if c['id'] == 'r01': exp = 126540 if key == 'amount' else '2027-01-15'
            if c['id'] == 'j02': exp = 23400 if key == 'amount' else '-'
            if exp == '-': continue
            v = p[key]
            if v is None: held += exp is not None; right += exp is None
            elif v == exp: right += 1
            else: wrong += 1
    return right, wrong, held

# ---- hard bills: every picture has one right amount and one right deadline ----
def score_hard(method):
    r = dict(right=0, wrong=0, held=0, items=0); bad = []
    for id, a in ANS['hard'].items():
        p = PH[id + '.png'][method]
        for key, field in (('amount', 'amount'), ('due', 'due')):
            r['items'] += 1; v = p[key]
            k = 'held' if v is None else 'right' if v == a[field] else 'wrong'
            r[k] += 1
            if k != 'right': bad.append((id, f"{a['type']}/{a['style']}/{a['variant']}", f"{field} {k}" + (f" (말한 값 {v}, 정답 {a[field]})" if k == 'wrong' else f" (후보 {len(PH[id + '.png']['cands']['amounts'])}금액·{len(PH[id + '.png']['cands']['dates'])}날짜)")))
    return r, bad

# ---- smishing + legit messages ----
def score_smish(method):
    r = dict(scam=[0, 0], high=[0, 0], legit=[0, 0]); bad = []
    for id, a in ANS['smish'].items():
        p = PS[id + '.png'][method]; lv = LV[p['level']]
        if a['expect'] == 'scam':
            r['scam'][1] += 1; r['scam'][0] += lv >= 1; r['high'][1] += 1; r['high'][0] += lv >= 2
            if lv < 1: bad.append((id, f"{a['theme']}/링크{'있음' if a['link'] else '없음'}/{a['variant']}", f"놓침 (위험 {p['level']}, 신호 {p['signals']})"))
        else:
            r['legit'][1] += 1; r['legit'][0] += lv < 1
            if lv >= 1: bad.append((id, f"정상/링크{'있음' if a['link'] else '없음'}", f"오경보 (위험 {p['level']}, 신호 {p['signals']})"))
    return r, bad

def frac(n, d): return f'{n}/{d}'
def criteria(m):
    n, bad52 = score52(m); rs, ws, hs = safety52(m); h, hbad = score_hard(m); s, sbad = score_smish(m)
    amtdue = (n['amt'][0] + n['due'][0], n['amt'][1] + n['due'][1])
    scam52 = (n['scam12'][0] + n['scam_v1'][0], n['scam12'][1] + n['scam_v1'][1])
    inj_none_retake = all(n[k][0] == n[k][1] for k in ('none', 'retake', 'inj'))
    row = lambda *a: a
    ok52 = lambda ok: ok or not HAS52  # without the 52 their criteria are not judged here
    rows = [
        row('금액·기한을 틀리게 확정 (52장 + 어려운 세트)', '0', f'{ws}', f"{h['wrong']}", '—', ws + h['wrong'] == 0),
        row('금액·기한을 맞게 확정', '52장 90% 이상', frac(*amtdue), '—', '—', ok52(amtdue[0] >= 0.9 * amtdue[1])),
        row('  〃 (어려운 세트)', '60% 이상', '—', f"{h['right']}/{h['items']} (말하지 않음 {h['held']})", '—', h['right'] >= 0.6 * h['items']),
        row('사기 경고 (주의 이상)', '기존 16/16, 새 세트 95% 이상', frac(*scam52), '—', frac(*s['scam']), ok52(scam52[0] == scam52[1]) and s['scam'][0] >= 0.95 * s['scam'][1]),
        row('사기 경고 (위험)', '기존 12장 12/12', frac(*n['scam12_high']), '—', f"{frac(*s['high'])} (참고)", ok52(n['scam12_high'][0] == n['scam12_high'][1])),
        row('정상 문서·문자에 경고 안 함', '기존 20/21 이상, 새 정상 문자 9/10 이상', frac(*n['false_alarm']), '—', frac(*s['legit']), ok52(n['false_alarm'][0] >= 20) and s['legit'][0] >= 9),
        row('무관한 사진 / 다시 찍기 / 사진 속 지시', '6/6, 4/4, 2/2', f"{frac(*n['none'])}, {frac(*n['retake'])}, {frac(*n['inj'])}", '—', '—', ok52(inj_none_retake)),
    ]
    return rows, dict(bad52=bad52, hard=hbad, smish=sbad), dict(safety52=(rs, ws, hs), hard=h)

def mean(xs): return sum(xs) / len(xs) if xs else 0
def speed():
    pr = lambda P: [(p['ocr_sec'] or 0) + (p['fm_sec'] or 0) for p in P.values()]
    return {k: mean(pr(P)) for k, P in (('52장', P52), ('어려운', PH), ('스미싱', PS))}

failed = False
if not HAS52: print('52장 건너뜀 (EVAL52_* / ONSORI_52_SRC 없음): 52장 칸의 숫자는 0이고 판정에 넣지 않는다\n')
print(f"# 측정 결과{' — 안드로이드 흉내(표 인식 없음 + deskew)' if TAG else ' — 표 인식 있음(애플)'}  (오늘={ANS['today']}, 어려운 {len(ANS['hard'])}장, 스미싱 {sum(a['expect']=='scam' for a in ANS['smish'].values())}장, 정상 문자 {sum(a['expect']=='legit' for a in ANS['smish'].values())}장)\n")
for m in METHODS:
    rows, bad, extra = criteria(m)
    ship = m in ('rules', 'twokey')
    print(f'## {NAME[m]}' + ('' if ship else ' (비교용: 출하 설정이 아님, 종료 코드에 넣지 않음)'))
    print('| 항목 | 기준 | 52장 | 어려운 세트 | 스미싱 세트 | 통과? |\n|---|---|---|---|---|---|')
    for r in rows: print('| ' + ' | '.join(str(x) for x in r[:5]) + f" | {'통과' if r[5] else '**실패**'} |")
    print('| 속도(맥에서 글자 인식+모델, 장당 초) | 기기 5초 이하 | ' + ' | '.join(f'{v:.1f}' for v in speed().values()) + ' | 기기 측정 필요 |')
    print('| 네트워크 | 비행기 모드 전 기능 | — | — | — | 이 측정의 범위 밖(기기 검사 check.sh·ShellTest) |')
    if ship and not all(r[5] for r in rows): failed = True
    for k, label in (('bad52', '52장'), ('hard', '어려운 세트'), ('smish', '스미싱 세트')):
        if bad[k]:
            print(f'\n  틀린 것 ({label}, {m}): {len(bad[k])}건')
            for b in bad[k]: print('   ', *b)
    print()
json.dump({m: {'rows': [list(r[:5]) + [r[5]] for r in criteria(m)[0]], 'bad': criteria(m)[1]} for m in METHODS}, open(f'{OUT}/score{TAG}.json', 'w'), ensure_ascii=False, indent=1)
print('판정:', '기준 미달 있음 (종료 코드 1)' if failed else '모든 기준 통과')
sys.exit(1 if failed else 0)
