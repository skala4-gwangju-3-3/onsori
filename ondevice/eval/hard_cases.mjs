// 52장이 재지 못하는 것: 숫자가 여러 개인 고지서에서 '내야 할 금액·기한'을 고르는 일.
// 52장에는 금액 후보가 둘 이상인 사진이 없다(측정). 실제 고지서 모양을 흉내 낸 글자(내가 지어낸 값)로 기기 안 모델에게만 묻는다. 글자 인식은 건너뛴다.
// 실행: node hard_cases.mjs [--reuse]   (6 hand-written bills; the 24-picture hard set is measured by eval_choice.mjs hard)
import { writeFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { prepare, toX, INSTRUCTIONS } from '../pipeline.js';
import { OUT, BIN, TODAY } from './paths.mjs';
const CASES = {
  H1_전기요금: { amount: 78265, due: '2026-12-25', text: ['전기요금 청구서 2026년 12월분', '고객번호 01-2345-6789', '사용기간 2026.11.15 ~ 2026.12.14', '기본요금 6,160원', '전력량요금 38,450원', '기후환경요금 2,340원', '연료비조정요금 1,300원', '전기요금계 48,250원', '부가가치세 4,825원', '전력산업기반기금 1,780원', '당월 요금계 54,855원', '미납요금 23,410원', '청구금액 78,265원', '납기일 2026년 12월 25일', '납기 후 금액 79,910원', '검침일 2026.12.14', '고객센터 123'] },
  H2_관리비: { amount: 234740, due: '2026-12-31', text: ['2026년 11월분 관리비 납입 고지서(입주자용)', '101동 1203호', '일반관리비 45,210원', '청소비 12,300원', '경비비 28,400원', '승강기유지비 3,200원', '수선유지비 8,900원', '장기수선충당금 21,560원', '세대전기료 38,720원', '세대수도료 14,300원', '난방비 62,150원', '당월부과액 234,740원', '미납액 0원', '납기내 금액 234,740원', '납기후 금액 239,430원', '납부마감일 2026년 12월 31일', '관리사무소 02-123-4567'] },
  H3_카드명세서: { amount: 694450, due: '2026-12-25', text: ['가람카드 12월 이용대금 명세서', '결제일 2026년 12월 25일', '이용기간 2026.11.01 ~ 2026.11.30', '일시불 512,300원', '할부 180,000원', '수수료 2,150원', '이번 달 결제하실 금액 694,450원', '최소 결제금액 69,450원', '이용한도 5,000,000원', '잔여한도 4,305,550원', '작성일 2026.12.05', '고객센터 1588-0000'] },
  H4_자동차세: { amount: 168830, due: '2026-12-31', text: ['2026년 12월 자동차세 납세고지서 겸 영수증', '과세기간 2026.07.01 ~ 2026.12.31', '자동차세 129,870원', '지방교육세 38,960원', '납기 내 금액 168,830원', '납기 내 2026.12.31 까지', '납기 후 금액 173,890원', '납기 후 2027.01.31 까지', '부과일 2026.12.10', '문의 02-000-0000'] },
  H5_통신요금: { amount: 88625, due: '2026-12-21', text: ['가람텔레콤 11월 요금 안내서', '이용기간 2026.11.01 ~ 2026.11.30', '월정액 55,000원', '선택약정 할인 -13,750원', '단말기 할부금 31,250원', '소액결제 12,000원', '부가세 4,125원', '당월 청구요금 88,625원', '미납요금 0원', '납부하실 금액 88,625원', '납부기한 2026.12.21', '자동이체일 매월 21일', '고객센터 114'] },
  H6_건강보험료: { amount: 126540, due: '2026-12-10', text: ['건강보험료 납부 고지서 2026년 11월분', '건강보험료 112,340원', '장기요양보험료 14,200원', '고지금액 126,540원', '납부기한 2026.12.10', '납부기한 경과 후 연체금 3,790원', '납기 후 금액 130,330원', '발행일 2026.11.20', '문의 1577-1000'] },
};
const prep = Object.fromEntries(Object.entries(CASES).map(([id, c]) => [id, prepare(c.text.map((text, i) => ({ text, conf: 1, x: 0.1, y: 0.05 + i * 0.05, w: 0.8, h: 0.03 })), TODAY)]));
writeFileSync(join(OUT, 'hard_in.json'), JSON.stringify(Object.keys(CASES).map((id) => ({ id, instructions: INSTRUCTIONS, prompt: prep[id].prompt, props: prep[id].props }))));
if (!process.argv.includes('--reuse')) execFileSync(join(BIN, 'fm'), [join(OUT, 'hard_in.json'), join(OUT, 'hard_out.json')], { stdio: 'ignore' });
const fm = Object.fromEntries(JSON.parse(readFileSync(join(OUT, 'hard_out.json'), 'utf8')).map((r) => [r.id, r]));
let okA = 0, okD = 0, rA = 0, rD = 0;
console.log('| 사례 | 금액 후보 수 | 모델이 고른 금액 | 정답 | 날짜 후보 수 | 모델이 고른 기한 | 정답 | 규칙만(이름표 하나) |\n|---|---|---|---|---|---|---|---|');
for (const [id, c] of Object.entries(CASES)) {
  const p = prep[id], a = fm[id].answer || {};
  const x = toX(p, fm[id].answer || null), r = toX(p, null);
  const [am, du] = [x.amount_krw.value, x.due_date.value];
  okA += am === c.amount; okD += du === c.due; rA += r.amount_krw.value === c.amount; rD += r.due_date.value === c.due;
  console.log(`| ${id} | ${p.amounts.length} | ${am} ${am === c.amount ? '맞음' : '**틀림**'} | ${c.amount} | ${p.dates.length} | ${du} ${du === c.due ? '맞음' : '**틀림**'} | ${c.due} | 금액 ${r.amount_krw.value ?? '없음'} · 기한 ${r.due_date.value ?? '없음'} |`);
}
// 두 열쇠: 모델이 고른 값에 규칙의 이름표도 붙어 있을 때만 확정. 아니면 '확실하지 않음'으로 돌린다(값을 말하지 않는다).
let said = 0, wrong = 0, held = 0;
for (const [id, c] of Object.entries(CASES)) {
  const x = toX(prep[id], fm[id].answer || null, { twoKey: true });
  for (const [f, want] of [[x.amount_krw, c.amount], [x.due_date, c.due]]) { if (!f.evidence_quote) held++; else if (f.value === want) said++; else wrong++; }
}
const n = Object.keys(CASES).length;
console.log(`\n두 열쇠(모델 고르기 + 규칙 이름표): 12개 값 중 맞게 확정 ${said} · 틀리게 확정 ${wrong} · 확실하지 않음으로 돌림 ${held}`);
console.log(`\n모델 고르기: 금액 ${okA}/${n}, 기한 ${okD}/${n}   |   규칙만: 금액 ${rA}/${n}, 기한 ${rD}/${n}`);
