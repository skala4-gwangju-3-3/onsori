// Self-checks for the server's checks (api/analyze.js) and the page's rules and wiring (public/). Run: npm test
import assert from 'node:assert/strict';
import handler, { amountMatches, dateMatches, dday, mask, assemble, todaySeoul, rateLimited, verifiedPhone } from '../api/analyze.js';

assert.ok(amountMatches(58320, '청구 금액 58,320원'));
assert.ok(!amountMatches(58230, '청구 금액 58,320원'));
assert.ok(!amountMatches(26540, '체납 보험료 126,540원'));
assert.ok(!amountMatches(5832, '58,320원'));
assert.ok(amountMatches(1200, '수수료(1,200원) 결제'));
assert.ok(!dateMatches('2026-12-10', '2026년 12월 105일'));
assert.ok(!dateMatches('2026-12-01', '2026년 12월 10일'));
assert.ok(dateMatches('2026-11-14', '사용 기간 2026.10.15 ~ 2026.11.14'));
assert.ok(dateMatches('2026-12-05', '12월 5일까지'));
assert.ok(dateMatches('2026-12-10', '납부 기한 2026년 12월 10일'));
assert.ok(dateMatches('2026-12-05', '2026. 12. 05.'));
assert.ok(dateMatches('2026-12-03', '접수 마감 2026.12.03(수) 18:00'));
assert.ok(!dateMatches('2026-12-01', '2026년 12월 10일'));
assert.equal(dday('2026-12-10', '2026-11-23'), 17);
assert.equal(dday('2026-11-20', '2026-11-23'), -3);
assert.equal(mask('주민등록번호 991231-1234567'), '주민등록번호 991231-*******');
assert.equal(mask('결제: http://dlv-kr.top/a8K2 에서'), '결제: 문자 속 링크 에서');
assert.equal(mask('카드 1234-5678-9012-3456, 1234 5678 9012 3456'), '카드 ************3456, ************3456');
assert.equal(mask('담당 010-1234-5678', '1600-0000'), '담당 ***-****-5678');
assert.equal(mask('문의 070-0000-1234', '070-0000-1234'), '문의 070-0000-1234');
assert.equal(mask('가상은행 123-456789-01-234'), '가상은행 **********1234');
assert.equal(mask('문의 070-0000-1234, 1600-0000, 2026-12-10'), '문의 ***-****-1234, 1600-0000, 2026-12-10');
for (let i = 0; i < 10; i++) assert.equal(rateLimited('t', 1000 + i), false);
assert.equal(rateLimited('t', 2000), true);
assert.equal(rateLimited('t', 1000 + 10 * 60 * 1000 + 5), false);
assert.match(todaySeoul(new Date('2026-11-23T16:00:00Z')), /^2026-11-24$/);

const base = {
  doc_type: '공과금 고지서', sender: '새빛에너지', summary: 's', actions: ['a'],
  due_date: { value: '2026-12-10', evidence_quote: '2026년 12월 10일', confidence: 'high' },
  amount_krw: { value: 58320, evidence_quote: '58,320원', confidence: 'medium' },
  contact_phone: { value: '1600-0000', evidence_quote: '1600-0000', confidence: 'high' },
  how_to_pay_or_apply: '가상은행 123-456789-01-234', disability_accommodation_or_preference: null,
  scam_risk: { level: 'low', reasons: [] }, image_quality: { ok: true, problem: null, retake_hint: null },
  contains_sensitive: ['계좌번호'], inquiry_message: 'm',
};
const ok = assemble(base, { due_date: base.due_date, amount_krw: base.amount_krw }, '2026-11-23');
assert.equal(ok.status, 'ok'); assert.equal(ok.due.dday, 17); assert.equal(ok.amount.value, 58320);
assert.equal(ok.how_to, '가상은행 **********1234');
const dis = assemble(base, { due_date: base.due_date, amount_krw: { ...base.amount_krw, value: 53820 } }, '2026-11-23');
assert.equal(dis.status, 'retake'); assert.equal(dis.amount.value, null); assert.equal(dis.amount.certain, false);
assert.ok(dis.actions.every((a) => !/\d/.test(a)));
const scam = assemble({ ...base, scam_risk: { level: 'high', reasons: ['r'] } }, null, '2026-11-23');
assert.equal(scam.phone, null); assert.ok(scam.scam.advice);
const scam2 = assemble({ ...base, scam_risk: { level: 'high', reasons: ['문의 070-0000-1234'] }, contact_phone: { value: '070-0000-1234', evidence_quote: '070-0000-1234', confidence: 'high' } }, null, '2026-11-23');
assert.deepEqual(scam2.scam.reasons, []); // under scam risk nothing the model wrote comes back, masked or not
const blurry = assemble({ ...base, image_quality: { ok: false, problem: 'p', retake_hint: '아래쪽이 잘렸어요.' } }, null, '2026-11-23');
assert.equal(blurry.status, 'retake'); assert.equal(blurry.retake_hint, '아래쪽이 잘렸어요.');
const late = assemble(base, null, '2026-12-12');
assert.equal(late.due.overdue, true);

// numbers: 만원, full-width digits, two-digit years, month/day
assert.ok(amountMatches(120000, '납부금액 12만원'));
assert.ok(amountMatches(123000, '12만 3,000원'));
assert.ok(amountMatches(52340, '５２，３４０원'));
assert.ok(!amountMatches(12000, '12만원'));
// 억, 만, 천 and 백 are read together, and a number standing before a unit vouches for nothing by itself
for (const [value, quote] of [
  [120000000, '보증금 1억 2,000만원'], [120000000, '1억2천만원'], [100000000, '1억원'], [100005000, '1억 5천원'],
  [20000000, '2천만 원'], [12000000, '1천2백만원'], [5000, '수수료 5천원'], [52000, '5만2천원'], [52300, '5만 2천3백원'],
  [350000, '35만원'], [58320, '5만 8,320원'], [1200000, '금 1,200,000원(일백이십만원)'], [100000, '10만원 또는 20만원'], [200000, '10만원 또는 20만원'],
]) assert.ok(amountMatches(value, quote), `${quote} is ${value}`);
for (const [value, quote] of [
  [20000000, '보증금 1억 2,000만원'], [2000, '보증금 1억 2,000만원'], [1, '1억원'], [5, '수수료 5천원'], [35, '35만원'], [3000, '12만 3,000원'],
  [2, '2천만원'], [10000000, '2천만원'], [120, '보증금 120만'], [12, '보증금 120만'], [50000, '3.5만원'], [35000, '3.5만원'],
  [120000, '12 만료일 2026.12.10'], [120000, '12.10 만기'], [120000, '체납액 5,000원, 12 만료일'],
]) assert.ok(!amountMatches(value, quote), `${quote} is not ${value}`);
assert.ok(amountMatches(58320, '58,320 천안시청')); // a unit letter that starts the next word is no unit
{
  const t = Date.now();
  for (const q of [`5천${' '.repeat(20000)}x`, `${'5천 '.repeat(10000)}x`, `1억${' '.repeat(20000)}2만${' '.repeat(20000)}x`, `${'9'.repeat(40000)}만`, `${'1,'.repeat(20000)}천`, `${'1,'.repeat(20000)}.5`]) amountMatches(5, q);
  assert.ok(Date.now() - t < 300, 'amount regex must stay fast on long runs');
}
assert.ok(dateMatches('2026-12-10', '납기일 26.12.10'));
assert.ok(dateMatches('2026-12-10', '12/10까지'));
assert.ok(dateMatches('2026-12-10', '２０２６．１２．１０'));
assert.ok(!dateMatches('2026-12-10', '2025.12.10'));
assert.ok(!dateMatches('2026-12-10', '문의 02-123-4567'));

// masking: foreign / hyphenless registration numbers, bare 10-16 digit runs, links without a scheme
assert.equal(mask('외국인등록번호 900101-5234567'), '외국인등록번호 900101-*******');
assert.equal(mask('주민번호 9912311234567'), '주민번호 991231-*******');
assert.equal(mask('계좌 56012345678901, 카드 1234567890123456'), '계좌 **********8901, 카드 ************3456');
assert.equal(mask('담당 01012345678'), '담당 *******5678');
assert.equal(mask('문의 0212345678', '0212345678'), '문의 0212345678');
const plainText = '청구 금액 58,320원, 납부 기한 2026-12-10, 고객센터 1600-0000, 02-123-4567, 연체료 1.5%, recruit@example.com';
assert.equal(mask(plainText, '02-123-4567'), plainText);
assert.equal(mask('링크 bit.ly/3kQ9aZ 접속'), '링크 문자 속 링크 접속');
assert.equal(mask('HTTP://DLV-KR.TOP/a8K2'), '문자 속 링크');
assert.equal(mask('www.dlv-kr.top/a8K2 에서'), '문자 속 링크 에서');

// phone: first number only, tail dropped, digits must be printed in the quote
assert.equal(verifiedPhone('02-123-4567(내선 2)', '문의 02-123-4567(내선 2)'), '02-123-4567');
assert.equal(verifiedPhone('1588-1234, 02-123-4567', '1588-1234, 02-123-4567'), '1588-1234');
assert.equal(verifiedPhone('02)123-4567', '☎ 02)123-4567'), '02)123-4567');
assert.equal(verifiedPhone('1600-0001', '고객센터 1600-0000'), null);
assert.equal(verifiedPhone('1600-0000', null), null);
assert.equal(assemble({ ...base, contact_phone: { value: '1600-0000(유료)', evidence_quote: '고객센터 1600-0000(유료)', confidence: 'high' } }, null, '2026-11-23').phone, '1600-0000');
assert.equal(assemble({ ...base, contact_phone: { value: '1600-0001', evidence_quote: '고객센터 1600-0000', confidence: 'high' } }, null, '2026-11-23').phone, null);

// poor photo: no number is confirmed, and none comes back through free text
assert.equal(blurry.amount.certain, false); assert.equal(blurry.amount.value, null);
assert.equal(blurry.due.certain, false); assert.equal(blurry.due.date, null);
const blurryBill = assemble({ ...base, summary: '11월 전기요금 58,320원 청구서예요.', actions: ['58,320원을 내세요.', '아래쪽까지 다시 찍어 주세요.'], image_quality: { ok: false, problem: 'p', retake_hint: 'h' } }, null, '2026-11-23');
assert.equal(blurryBill.summary, '새빛에너지에서 보낸 공과금 고지서예요.');
assert.deepEqual(blurryBill.actions, ['아래쪽까지 다시 찍어 주세요.']);
const blurryJob = assemble({ ...base, doc_type: '채용공고', amount_krw: { value: null, evidence_quote: null, confidence: 'high' }, image_quality: { ok: false, problem: 'p', retake_hint: 'h' } }, null, '2026-11-23');
assert.equal(blurryJob.amount.certain, true); assert.equal(blurryJob.due.certain, false);

// clear photo, number does not match the print: ask the institution, not for a retake
const mismatch = assemble({ ...base, amount_krw: { value: 58230, evidence_quote: '58,320원', confidence: 'high' },
  summary: '새빛에너지 전기요금 청구서예요. 금액은 58,230원이에요.', how_to_pay_or_apply: '가상은행 123-456789-01-234로 내세요. 자동이체도 돼요.' }, null, '2026-11-23');
assert.equal(mismatch.status, 'check'); assert.match(mismatch.retake_hint, /기관에 확인/);
assert.equal(mismatch.summary, '새빛에너지 전기요금 청구서예요.');
assert.equal(mismatch.how_to, '자동이체도 돼요.');
assert.ok(mismatch.actions.every((a) => !/\d/.test(a)));
assert.equal(assemble({ ...base, amount_krw: { value: 120000, evidence_quote: '12만원', confidence: 'high' } }, null, '2026-11-23').status, 'ok');
const noAmount = assemble({ ...base, amount_krw: { value: null, evidence_quote: null, confidence: 'medium' } }, null, '2026-11-23');
// a clean bill with no amount stays ok (a tax notice may print none); only a retake makes it uncertain
assert.equal(noAmount.status, 'ok'); assert.equal(noAmount.amount.certain, true); assert.ok(noAmount.actions.length);
const noAmountBlur = assemble({ ...base, amount_krw: { value: null, evidence_quote: null, confidence: 'medium' }, image_quality: { ok: false, problem: 'p', retake_hint: 'h' } }, null, '2026-11-23');
assert.equal(noAmountBlur.status, 'retake'); assert.equal(noAmountBlur.amount.certain, false);
assert.equal(assemble({ ...base, doc_type: '채용공고', amount_krw: { value: null, evidence_quote: null, confidence: 'high' } }, null, '2026-11-23').status, 'ok');

// overdue: no dated instruction survives
const overdue = assemble({ ...base, actions: ['12월 10일까지 58,320원을 내세요.', '2026. 12. 10.까지 은행에 내세요.', '자동이체도 돼요.'],
  how_to_pay_or_apply: '12월 10일까지 은행에서 내세요. 자동이체도 돼요.' }, null, '2026-12-12');
assert.deepEqual(overdue.actions, ['기한이 지났어요. 기관에 문의하세요.', '자동이체도 돼요.']);
assert.equal(overdue.how_to, '자동이체도 돼요.'); // the fixed line lives in the to-do list only
assert.deepEqual(assemble(base, null, '2026-11-23').actions, ['a']);

// scam medium: no call, a milder warning
const medium = assemble({ ...base, scam_risk: { level: 'medium', reasons: ['r'] } }, null, '2026-11-23');
assert.equal(medium.phone, null); assert.ok(medium.scam.advice); assert.notEqual(medium.scam.advice, scam.scam.advice);
assert.equal(ok.scam.advice, null);

// upstream: one retry on 529 with the same model, every call with a timeout signal; no retry on 400
const realFetch = globalThis.fetch;
const env = process.env.ANTHROPIC_API_KEY;
process.env.ANTHROPIC_API_KEY = 'test-placeholder';
const sent = [];
const reply = JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ ...base, amount_krw: { ...base.amount_krw, confidence: 'high' } }) }] });
const call = async (ip, codes) => {
  sent.length = 0;
  globalThis.fetch = async (url, opt) => {
    sent.push({ model: JSON.parse(opt.body).model, signal: opt.signal instanceof AbortSignal });
    const code = codes[sent.length - 1];
    return new Response(code === 200 ? reply : '{"type":"error"}', { status: code });
  };
  const res = { status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await handler({ method: 'POST', headers: { 'x-forwarded-for': ip, 'content-type': 'application/json' }, body: { image: 'AAAA', media_type: 'image/jpeg' } }, res);
  return res;
};
let res = await call('retry', [529, 200]);
assert.equal(res.code, 200); assert.equal(sent.length, 2); assert.equal(sent[0].model, sent[1].model); assert.ok(sent.every((s) => s.signal));
res = await call('no-retry', [400, 200]);
assert.equal(res.code, 502); assert.equal(sent.length, 1);
res = await call('twice', [503, 503, 200]);
assert.equal(res.code, 502); assert.equal(sent.length, 2);
globalThis.fetch = realFetch;
if (env === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = env;
console.log('server checks ok');

// ---- server: yearless dates, the verified contact, phone shapes, overdue sentences, the shared deadline ----
{
  const { dateMatches: dm, mentionsDate, mask: mk, verifiedPhone: vp, assemble: as, post } = await import('../api/analyze.js');
  // yearless dates only vouch for the next occurrence within a year, and fractions are not dates
  assert.equal(dm('2025-12-10', '12/10까지', '2026-11-30'), false);
  assert.equal(dm('2026-12-10', '12/10까지', '2026-11-30'), true);
  assert.equal(dm('2027-01-10', '1월 10일', '2026-11-30'), true);
  assert.equal(dm('2026-11-15', '11월 15일', '2026-11-30'), true); // a recently passed yearless date stays passed
  assert.equal(dm('2027-01-02', '1/2 페이지', '2026-11-30'), false);
  assert.equal(dm('2027-03-04', '3/4분기', '2026-11-30'), false);
  assert.equal(dm('2027-02-30', '2/30', '2026-11-30'), false);
  assert.equal(dm('2025-12-10', '2025.12.10', '2026-11-30'), true); // a printed year still counts when overdue
  const yearless = { doc_type: '공과금 고지서', sender: 'S', summary: '요약이에요.', actions: ['12월 10일까지 내세요.'],
    due_date: { value: '2025-12-10', evidence_quote: '12/10까지', confidence: 'high' },
    amount_krw: { value: 5000, evidence_quote: '5,000원', confidence: 'high' },
    contact_phone: { value: null, evidence_quote: null, confidence: 'high' }, how_to_pay_or_apply: null,
    disability_accommodation_or_preference: null, scam_risk: { level: 'low', reasons: [] },
    image_quality: { ok: true, problem: null, retake_hint: null }, contains_sensitive: [], inquiry_message: 'm' };
  const y1 = as(yearless, null, '2026-11-30');
  assert.equal(y1.due.certain, false); assert.equal(y1.due.overdue, false); assert.equal(y1.status, 'check');

  // the verified contact survives masking whole
  assert.equal(mk('문의 0507-1234-5678', '0507-1234-5678'), '문의 0507-1234-5678');
  assert.equal(mk('문의 +82-10-1234-5678', '+82-10-1234-5678'), '문의 +82-10-1234-5678');
  const c1 = as({ ...yearless, due_date: { value: '2026-12-10', evidence_quote: '2026.12.10', confidence: 'high' },
    contact_phone: { value: '0507-1234-5678', evidence_quote: '문의 0507-1234-5678', confidence: 'high' } }, null, '2026-11-30');
  assert.equal(c1.phone, '0507-1234-5678');
  const c2 = as({ ...yearless, due_date: { value: '2026-12-10', evidence_quote: '2026.12.10', confidence: 'high' },
    contact_phone: { value: '+82-10-1234-5678', evidence_quote: '+82-10-1234-5678', confidence: 'high' } }, null, '2026-11-30');
  assert.equal(c2.phone, '+82-10-1234-5678');

  // phone shapes; trailing numbers are not absorbed
  assert.equal(vp('1600-0000 24시간', '고객센터 1600-0000 24시간 상담'), '1600-0000');
  assert.equal(vp('02-123-4567 09:00~18:00', '문의 02-123-4567 09:00~18:00'), '02-123-4567');
  assert.equal(vp('126', '국세청 126'), '126');
  assert.equal(vp('1355', '국민연금 1355'), '1355');
  assert.equal(vp('126', '요금 1,126원'), null);
  assert.equal(vp('(02)123-4567', '(02)123-4567'), '(02)123-4567');
  { const t = Date.now(); mk('a-'.repeat(10000) + 'b', null, true); mk('a-'.repeat(10000)); assert.ok(Date.now() - t < 300, 'link regex must stay linear'); }
  assert.equal(vp('010-1234-5678', '문의 010-1234-5679'), null);

  // full-width digits count as digits in the uncertain-number filter
  const fw = as({ ...yearless, due_date: { value: '2026-12-10', evidence_quote: '2026.12.10', confidence: 'high' },
    amount_krw: { value: 5000, evidence_quote: '4,000원', confidence: 'high' }, actions: ['５,０００원을 내세요.', '기관에 문의하세요.'] }, null, '2026-11-30');
  assert.deepEqual(fw.actions, ['기관에 문의하세요.']);

  // overdue: only sentences about the due date (or "N일까지") are replaced; a later seizure date stays
  assert.equal(mentionsDate('10일까지 내세요.', '2026-11-10'), true);
  assert.equal(mentionsDate('12.10까지 내세요.', '2026-12-10'), true);
  assert.equal(mentionsDate('12월 20일 이후 압류될 수 있어요.', '2026-12-10'), false);
  const od = as({ ...yearless, summary: '11월 10일까지 내야 하는 고지서예요.',
    due_date: { value: '2026-11-10', evidence_quote: '2026.11.10', confidence: 'high' },
    actions: ['11월 10일까지 5,000원을 내세요.', '10일까지 못 내면 연체료가 붙어요.', '12월 20일 이후 압류될 수 있어요.'] }, null, '2026-11-30');
  assert.equal(od.due.overdue, true);
  assert.deepEqual(od.actions, ['기한이 지났어요. 기관에 문의하세요.', '12월 20일 이후 압류될 수 있어요.']);
  assert.equal(od.summary, 'S에서 보낸 공과금 고지서예요.'); // the fixed line is said once, in the to-do list

  // no amount on a clean tax notice: ok, to-dos kept
  const tax = as({ ...yearless, doc_type: '세금·보험료', due_date: { value: '2026-12-10', evidence_quote: '2026.12.10', confidence: 'high' },
    amount_krw: { value: null, evidence_quote: null, confidence: 'high' } }, null, '2026-11-30');
  assert.equal(tax.status, 'ok'); assert.ok(tax.actions.length);

  // masking: no false links or IDs on amounts; scam links masked even without a path
  assert.equal(mk('요금은 www.kepco.co.kr 에서 확인'), '요금은 www.kepco.co.kr 에서 확인');
  assert.equal(mk('요금은 www.kepco.co.kr 에서 확인', null, true), '요금은 문자 속 링크 에서 확인');
  assert.equal(mk('사용량 123.kWh/월'), '사용량 123.kWh/월');
  assert.equal(mk('보증금 100000-5000000원'), '보증금 100000-5000000원');
  assert.equal(mk('총액 1234567890원'), '총액 1234567890원');
  assert.equal(mk('주소 dlv-kr.top 접속', null, true), '주소 문자 속 링크 접속');
  assert.equal(mk('이력서는 recruit@example.com 으로', null, true), '이력서는 recruit@example.com 으로');
  assert.equal(mk('주민번호 ９９１２３１－１２３４５６７'), '주민번호 991231-*******');
  assert.equal(mk('주민번호 991231–1234567'), '주민번호 991231-*******');
  assert.equal(mk('결제 bit.ly/3kQ9aZ'), '결제 문자 속 링크');

  // scam medium/high: phone numbers and links never reach the to-do list
  const sc = as({ ...yearless, scam_risk: { level: 'medium', reasons: ['r'] }, due_date: { value: null, evidence_quote: null, confidence: 'high' },
    amount_krw: { value: null, evidence_quote: null, confidence: 'high' }, doc_type: '등기·택배 안내',
    actions: ['070-1234-5678로 전화하세요.', 'dlv-kr.top 에서 신청하세요.', '1588-0000으로 확인하세요.'] }, null, '2026-11-30');
  assert.ok(sc.actions.every((a) => !/\d{3,}/.test(a) && !/dlv-kr/.test(a)), JSON.stringify(sc.actions));

  // shared deadline: with under 10 s left the retry is skipped
  const realFetch2 = globalThis.fetch; let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response('{}', { status: 503 }); };
  calls = 0; await post('{}', Date.now() + 5000); assert.equal(calls, 1);
  calls = 0; await post('{}', Date.now() + 40000); assert.equal(calls, 2);
  await assert.rejects(post('{}', Date.now() - 1), { name: 'TimeoutError' });
  globalThis.fetch = realFetch2;
}
console.log('server date and phone checks ok');

// ---- server: short numbers, date windows, 원본 is not 원, the overdue line, linear 만 parsing ----
{
  const { dateMatches: dm, mask: mk, verifiedPhone: vp, amountMatches: am, assemble: as } = await import('../api/analyze.js');
  // short-number fallback never verifies a fragment of a longer number
  assert.equal(vp('0505-123-4567', '문의 0505-123-4567'), '0505-123-4567');
  assert.equal(vp('0503-1234-5678', '문의 0503-1234-5678'), '0503-1234-5678');
  assert.equal(vp('1577 - 1234', '문의 1577 - 1234'), null);
  assert.equal(vp('T.02-123-4567', 'T.02-123-4567'), '02-123-4567');
  assert.equal(vp('02-123-4567', 'TEL.02-123-4567'), '02-123-4567');
  assert.equal(vp('123', '문의 0505-123-4567'), null);
  assert.equal(vp('1355', '국민연금 1355'), '1355');
  for (const v of ['0505-123-4567', '0503-1234-5678', 'T.02-123-4567']) assert.ok(!['123', '1234'].includes(vp(v, `문의 ${v}`)));

  // yearless dates: allow-listed shapes only, -60..+180 days, a passed one stays passed
  const T = '2026-11-30';
  assert.equal(dm('2026-12-10', '1999/12/10', T), false);
  assert.equal(dm('2027-01-03', '분납 1/3회차', T), false);
  assert.equal(dm('2027-02-03', '2/3 이상', T), false);
  assert.equal(dm('2026-12-10', '12/10(목)', T), true);
  assert.equal(dm('2026-12-10', '12.10 마감', T), true);
  assert.equal(dm('2026-12-10', '12/10', T), false); // no date context
  assert.equal(dm('2026-11-29', '11/29까지', T), true);
  assert.equal(dm('2027-11-29', '11/29까지', T), false); // never "364일 남았어요"
  assert.equal(dm('2027-07-01', '7월 1일', T), false); // beyond 180 days
  assert.equal(dm('2026-12-10', '2026.12.10', T), true);
  const base3 = { doc_type: '공과금 고지서', sender: 'S', summary: '요약이에요.', actions: ['11월 29일까지 내세요.'],
    due_date: { value: '2026-11-29', evidence_quote: '11/29까지', confidence: 'high' },
    amount_krw: { value: 5000, evidence_quote: '5,000원', confidence: 'high' },
    contact_phone: { value: null, evidence_quote: null, confidence: 'high' }, how_to_pay_or_apply: null,
    disability_accommodation_or_preference: null, scam_risk: { level: 'low', reasons: [] },
    image_quality: { ok: true, problem: null, retake_hint: null }, contains_sensitive: [], inquiry_message: 'm' };
  const passed = as(base3, null, T);
  assert.equal(passed.due.overdue, true); assert.equal(passed.due.dday, -1);
  const far = as({ ...base3, due_date: { value: '2027-11-29', evidence_quote: '11/29까지', confidence: 'high' } }, null, T);
  assert.equal(far.due.certain, false); assert.equal(far.due.date, null);

  // 원본/원래 is not the currency: IDs next to it are still masked
  assert.equal(mk('주민등록번호 991231-1234567 원본 지참'), '주민등록번호 991231-******* 원본 지참');
  assert.equal(mk('계좌 110-123-456789 원래 계좌'), '계좌 ********6789 원래 계좌');
  assert.equal(mk('보증금 100000-5000000원'), '보증금 100000-5000000원');

  // overdue: the fixed line appears once; summary falls back to sender + type
  const od3 = as({ ...base3, summary: '11월 29일까지 내야 해요.', how_to_pay_or_apply: '11월 29일까지 은행에 내세요.' }, null, T);
  const all = [od3.summary, od3.how_to || '', ...od3.actions].join(' ');
  assert.equal(all.split('기한이 지났어요').length - 1, 1);
  assert.equal(od3.summary, 'S에서 보낸 공과금 고지서예요.'); assert.equal(od3.how_to, null);

  // 만-amount parsing stays linear on long digit runs
  { const t = Date.now(); am(1, '1,'.repeat(20000) + '만'); am(1, '1'.repeat(40000) + '만'); assert.ok(Date.now() - t < 300, 'man regex must stay linear'); }
  assert.equal(am(120000, '12만원'), true); assert.equal(am(123000, '12만 3,000원'), true);
  assert.equal(am(120000, '12 만료일'), false); assert.equal(am(100000, '납부기한 12.10 만기'), false); assert.equal(am(50012, '5만 12월 10일'), false);
}
console.log('server edge case checks ok');

// ---- server: phone and date edges, 만 + 천, 원금 is not 원, pieces of longer numbers ----
{
  const { dateMatches: dm, mask: mk, verifiedPhone: vp, amountMatches: am } = await import('../api/analyze.js');
  const T = '2026-11-30';
  // no phone match starting right after "digit-" or "digit."
  assert.equal(vp('010-15881234', '담당자 010-15881234'), null);
  assert.equal(vp('0303-1588-1234', '0303-1588-1234'), null);
  // label before or time/weekday after makes a yearless M/D a date
  assert.equal(dm('2026-12-20', '납부기한 12/20', T), true);
  assert.equal(dm('2026-12-20', '12/20 18시까지', T), true);
  assert.equal(dm('2026-12-20', '납기일 12.20', T), true);
  assert.equal(dm('2026-12-20', '12. 20.(일)', T), true);
  assert.equal(dm('2027-02-03', '2/3 이상', T), false);
  assert.equal(dm('2027-01-03', '분납 1/3회차', T), false);
  // 만 + 천
  assert.equal(am(52000, '5만2천원'), true); assert.equal(am(35000, '3만5천원'), true);
  assert.equal(am(120000, '12 만료일'), false);
  // 원금/원서/원리금/원장 are not the currency
  assert.equal(mk('주민등록번호 991231-1234567 원금 확인'), '주민등록번호 991231-******* 원금 확인');
  assert.equal(mk('주민등록번호 991231-1234567 원서 제출'), '주민등록번호 991231-******* 원서 제출');
  assert.equal(mk('계좌 110-123-456789 원리금'), '계좌 ********6789 원리금');
  assert.equal(mk('계좌 110-123-456789 원장'), '계좌 ********6789 원장');
  // normal shapes keep working
  assert.equal(dm('2026-12-20', '2026.12.20', T), true);
  assert.equal(dm('2026-12-20', '12월 20일까지', T), true);
  assert.equal(am(52340, '52,340원'), true);
  assert.equal(vp('1588-1234', '1588-1234'), '1588-1234');
  assert.equal(vp('02-123-4567', '02-123-4567'), '02-123-4567');
  assert.equal(vp('126', '126'), '126');
  assert.equal(mk('보증금 100000-5000000원'), '보증금 100000-5000000원');
}
{
  const { verifiedPhone: vp } = await import('../api/analyze.js');
  // pieces of longer digit runs are never verified
  assert.equal(vp('1577', '1577 1234'), null);
  assert.equal(vp('1577', '1577 - 1234'), null);
  assert.equal(vp('0303 1588 1234', '0303 1588 1234'), null);
  assert.equal(vp('1588-1234-5678', '1588-1234-5678'), null);
  assert.equal(vp('15428326.1266-1739', '15428326.1266-1739'), null);
  assert.equal(vp('02-123-4567 09:00~18:00', '문의 02-123-4567 09:00~18:00'), '02-123-4567');
  assert.equal(vp('1600-0000 24시간', '고객센터 1600-0000 24시간 상담'), '1600-0000');
  assert.equal(vp('국번없이 126', '국세상담센터 국번없이 126'), '126');
}
console.log('server number edge checks ok');

// ---- server: a sentence whose deadline or amount to pay is not the confirmed one is not passed on ----
{
  const { assemble: as } = await import('../api/analyze.js');
  const T = '2026-11-30';
  const OFF = '기한이나 금액과 숫자가 달라서 뺀 할 일이 있어요. 기관에 확인하세요.';
  const b = { doc_type: '공과금 고지서', sender: 'S', summary: '전기요금 청구서예요.', actions: [],
    due_date: { value: '2026-12-30', evidence_quote: '납부 기한 2026년 12월 30일', confidence: 'high' },
    amount_krw: { value: 58320, evidence_quote: '청구 금액 58,320원', confidence: 'high' },
    contact_phone: { value: null, evidence_quote: null, confidence: 'high' }, how_to_pay_or_apply: null,
    disability_accommodation_or_preference: null, scam_risk: { level: 'low', reasons: [] },
    image_quality: { ok: true, problem: null, retake_hint: null }, contains_sensitive: [], inquiry_message: 'm' };
  const act = (t, x = {}) => as({ ...b, ...x, actions: [t] }, null, T).actions[0];

  // another day than the confirmed deadline, or another amount to pay: the fixed line stands in, said once
  for (const t of ['12월 20일까지 68,320원을 내세요.', '12월 20일까지 내세요.', '12월 20일(일) 오후 6시까지 내세요.', '12/20까지 내세요.', '20일까지 내세요.',
    '2026. 12. 20.까지 내세요.', '2027년 12월 30일까지 내세요.', '12월 20일 전까지 내세요.', '１２월 ２０일까지 내세요.',
    '전기요금 68,320원을 내세요.', '68,320원을 납부해 주세요.', '68,320원을 이 계좌로 보내세요.', '68,320원을 내셔야 해요.']) assert.equal(act(t), OFF, t);
  assert.deepEqual(as({ ...b, actions: ['12월 20일까지 내세요.', '자동이체도 돼요.', '68,320원을 내세요.'] }, null, T).actions, [OFF, '자동이체도 돼요.']);
  assert.ok(!/\d/.test(OFF));

  // the confirmed values, and numbers that are not the deadline or the sum to pay, stay
  for (const t of ['12월 30일까지 58,320원을 내세요.', '12월 30일(수) 18:00까지 내세요.', '30일까지 내세요.', '2026.12.30까지 내세요.', '12월 1일부터 12월 30일까지 내세요.',
    '12월 30일까지 안 내면 1월 15일 이후 전기가 끊길 수 있어요.', '1월 15일 이후 압류될 수 있어요.', '검침일은 12월 5일이에요.',
    '기한이 지나면 59,490원을 내야 해요.', '나눠 내면 매달 19,440원씩 내세요.', '자동이체를 신청하면 500원을 할인받을 수 있어요.', '기본요금 1,000원을 더해 모두 58,320원을 내세요.',
    '수수료 1,200원을 결제하지 마세요.', '사진 2장을 보내세요.', '기한까지 내세요.', '전액을 내세요.']) assert.equal(act(t), t);

  // the paper prints no year, so there is no date to confirm: the sentence is held to the printed month and day
  const yearless = { due_date: { value: null, evidence_quote: '12월 30일까지 재배송 신청', confidence: 'high' }, amount_krw: { value: null, evidence_quote: null, confidence: 'high' } };
  assert.equal(act('12월 3일까지 재배송을 신청하세요.', yearless), OFF);
  assert.equal(act('12월 30일까지 재배송을 신청하세요.', yearless), '12월 30일까지 재배송을 신청하세요.');
  // nothing printed to hold it to: left as it is
  const nothing = { ...yearless, due_date: { value: null, evidence_quote: null, confidence: 'high' } };
  for (const t of ['12월 3일까지 재배송을 신청하세요.', '수수료 1,200원을 내세요.']) assert.equal(act(t, nothing), t);

  // summary and how-to just lose the sentence
  const s1 = as({ ...b, actions: ['12월 30일까지 내세요.'], summary: '12월 전기요금 68,320원 청구서예요.', how_to_pay_or_apply: '12월 20일까지 은행에서 내세요. 자동이체도 돼요.' }, null, T);
  assert.deepEqual([s1.summary, s1.how_to, s1.actions], ['S에서 보낸 공과금 고지서예요.', '자동이체도 돼요.', ['12월 30일까지 내세요.']]);
  const s2 = as({ ...b, summary: '12월 30일까지 58,320원을 내는 전기요금 청구서예요.', actions: ['내세요.'] }, null, T);
  assert.equal(s2.summary, '12월 30일까지 58,320원을 내는 전기요금 청구서예요.');
  { const t = Date.now(); for (const x of [`${' '.repeat(20000)}까지`, '까지'.repeat(10000), `${'1'.repeat(20000)}일까지`, `${'('.repeat(20000)}까지`, `5${' '.repeat(20000)}x 내세요`]) act(x); assert.ok(Date.now() - t < 500, 'sentence checks must stay fast'); }
}
console.log('server sentence number checks ok');

// ---- server: the check hint names only what is unconfirmed; stale sentences after the deadline ----
{
  const { assemble: as } = await import('../api/analyze.js');
  const T = '2026-11-30';
  const b = { doc_type: '공과금 고지서', sender: 'S', summary: '전기요금 청구서예요.',
    actions: ['12월 10일까지 58,320원을 내세요.', '기한이 지나면 연체료 1.5%가 더해지니 기한 안에 내세요.', '자동이체를 신청하면 할인받을 수 있어요.'],
    due_date: { value: '2026-12-10', evidence_quote: '납부 기한 2026년 12월 10일', confidence: 'high' },
    amount_krw: { value: 58320, evidence_quote: '청구 금액 58,320원', confidence: 'high' },
    contact_phone: { value: '1600-0000', evidence_quote: '1600-0000', confidence: 'high' }, how_to_pay_or_apply: '기한 전에 은행에서 내세요. 자동이체도 돼요.',
    disability_accommodation_or_preference: null, scam_risk: { level: 'low', reasons: [] },
    image_quality: { ok: true, problem: null, retake_hint: null }, contains_sensitive: [], inquiry_message: 'm' };
  // only the amount is unconfirmed: the hint and fallback name only the amount
  const amt = as({ ...b, amount_krw: { ...b.amount_krw, value: 58230 } }, null, T);
  assert.equal(amt.status, 'check'); assert.equal(amt.retake_hint, '숫자를 확실히 읽지 못했어요. 금액은 기관에 확인해 주세요.');
  const dueOnly = as({ ...b, due_date: { ...b.due_date, evidence_quote: '납부 기한 2026년 12월 11일' } }, null, T);
  assert.equal(dueOnly.retake_hint, '숫자를 확실히 읽지 못했어요. 기한은 기관에 확인해 주세요.');
  const both = as({ ...b, actions: ['12월 10일까지 58,230원을 내세요.'], amount_krw: { ...b.amount_krw, value: 58230 }, due_date: { ...b.due_date, evidence_quote: '납부 기한 2026년 12월 11일' } }, null, T);
  assert.equal(both.retake_hint, '숫자를 확실히 읽지 못했어요. 기한과 금액은 기관에 확인해 주세요.');
  assert.deepEqual(both.actions, ['기관에 기한과 금액을 확인하세요.']);
  // overdue: "기한 안에 / 기한 전에" sentences are stale too
  const od = as({ ...b, due_date: { value: '2026-11-20', evidence_quote: '납부 기한 2026년 11월 20일', confidence: 'high' },
    actions: ['11월 20일까지 58,320원을 내세요.', '기한이 지나면 연체료 1.5%가 더해지니 기한 안에 내세요.', '자동이체를 신청하면 할인받을 수 있어요.'] }, null, T);
  assert.deepEqual(od.actions, ['기한이 지났어요. 기관에 문의하세요.', '자동이체를 신청하면 할인받을 수 있어요.']);
  assert.equal(od.how_to, '자동이체도 돼요.');
}
console.log('check hint checks ok');

// ---- server: an unconfirmed value leaves no quote behind ----
{
  const { assemble: as } = await import('../api/analyze.js');
  const b = { doc_type: '공과금 고지서', sender: 'S', summary: '요약이에요.', actions: ['내세요.'],
    due_date: { value: '2026-12-10', evidence_quote: '납부 기한 2026년 12월 11일', confidence: 'high' },
    amount_krw: { value: 58230, evidence_quote: '청구 금액 58,320원', confidence: 'high' },
    contact_phone: { value: null, evidence_quote: null, confidence: 'high' }, how_to_pay_or_apply: null,
    disability_accommodation_or_preference: null, scam_risk: { level: 'low', reasons: [] },
    image_quality: { ok: true, problem: null, retake_hint: null }, contains_sensitive: [], inquiry_message: 'm' };
  const r = as(b, null, '2026-11-30');
  assert.equal(r.amount.certain, false); assert.equal(r.amount.quote, null); assert.equal(r.amount.value, null);
  assert.equal(r.due.certain, false); assert.equal(r.due.quote, null); assert.equal(r.due.date, null);
  const ok = as({ ...b, due_date: { ...b.due_date, evidence_quote: '납부 기한 2026년 12월 10일' }, amount_krw: { ...b.amount_krw, value: 58320 } }, null, '2026-11-30');
  assert.equal(ok.amount.quote, '청구 금액 58,320원'); assert.equal(ok.due.quote, '납부 기한 2026년 12월 10일');
}
console.log('unconfirmed value checks ok');

// ---- verification badges: structured per-field verify ----
{
  const { assemble: as } = await import('../api/analyze.js');
  const T = '2026-11-30';
  const b = { doc_type: '공과금 고지서', sender: 'S', summary: '요약이에요.', actions: ['내세요.'],
    due_date: { value: '2026-12-10', evidence_quote: '납부 기한 2026년 12월 10일', confidence: 'high' },
    amount_krw: { value: 58320, evidence_quote: '청구 금액 58,320원', confidence: 'high' },
    contact_phone: { value: '1600-0000', evidence_quote: '문의 1600-0000', confidence: 'high' }, how_to_pay_or_apply: null,
    disability_accommodation_or_preference: null, scam_risk: { level: 'low', reasons: [] },
    image_quality: { ok: true, problem: null, retake_hint: null }, contains_sensitive: [], inquiry_message: 'm' };
  // confirmed, one read
  assert.deepEqual(as(b, null, T).verify, { amount: { quote: true, twice: false }, due: { quote: true, twice: false }, phone: { quote: true } });
  // confirmed, second read agrees
  const twice = as({ ...b, amount_krw: { ...b.amount_krw, confidence: 'medium' } }, { amount_krw: b.amount_krw, due_date: b.due_date }, T);
  assert.deepEqual(twice.verify.amount, { quote: true, twice: true }); assert.deepEqual(twice.verify.due, { quote: true, twice: true });
  // quote mismatch: uncertain, no badge
  const mis = as({ ...b, amount_krw: { ...b.amount_krw, value: 58230 } }, null, T);
  assert.deepEqual(mis.verify.amount, { quote: false, twice: false }); assert.equal(mis.verify.due.quote, true);
  // second read disagrees: uncertain, no badge even though the quote matched
  const dis = as(b, { amount_krw: { ...b.amount_krw, value: 58000 }, due_date: b.due_date }, T);
  assert.equal(dis.amount.certain, false); assert.deepEqual(dis.verify.amount, { quote: false, twice: false });
  // poor photo: nothing confirmed; unverified phone: no phone badge
  const blur = as({ ...b, image_quality: { ok: false, problem: 'p', retake_hint: 'h' }, contact_phone: { ...b.contact_phone, evidence_quote: '문의 1600-0001' } }, null, T);
  assert.deepEqual(blur.verify, { amount: { quote: false, twice: false }, due: { quote: false, twice: false }, phone: { quote: false } });
}
console.log('verify badge checks ok');

// ---- glance card: D-day badge branches (public/dday.js, shared with the page) ----
{
  await import('../public/dday.js');
  const badge = globalThis.onsoriDdayBadge;
  assert.deepEqual(badge(10), { text: 'D-10', sr: '10일 남음', tone: 'neutral' });
  assert.deepEqual(badge(4), { text: 'D-4', sr: '4일 남음', tone: 'neutral' });
  assert.deepEqual(badge(3), { text: 'D-3', sr: '3일 남음', tone: 'warning' });
  assert.deepEqual(badge(2), { text: 'D-2', sr: '2일 남음', tone: 'warning' });
  assert.deepEqual(badge(1), { text: '내일까지', sr: '1일 남음', tone: 'warning' }); // said in words, like "오늘까지"; read as before
  assert.deepEqual(badge(0), { text: '오늘까지', sr: '오늘까지', tone: 'warning' });
  assert.deepEqual(badge(-10), { text: '기한 지남', sr: '기한이 10일 지남', tone: 'danger' });
  assert.deepEqual(badge(-2, '마감'), { text: '마감 지남', sr: '마감이 2일 지남', tone: 'danger' });
  assert.equal(badge(null), null);
}
console.log('glance badge checks ok');

// ---- poor photo badges, check lines, date normalization ----
{
  const { assemble: as, normDate } = await import('../api/analyze.js');
  const T = '2026-11-30';
  const b = { doc_type: '공과금 고지서', sender: 'S', summary: '요약이에요.', actions: ['내세요.'],
    due_date: { value: '2026-12-10', evidence_quote: '납부 기한 2026년 12월 10일', confidence: 'high' },
    amount_krw: { value: 58320, evidence_quote: '청구 금액 58,320원', confidence: 'high' },
    contact_phone: { value: '1600-0000', evidence_quote: '문의 1600-0000', confidence: 'high' }, how_to_pay_or_apply: null,
    disability_accommodation_or_preference: null, scam_risk: { level: 'low', reasons: [] },
    image_quality: { ok: true, problem: null, retake_hint: null }, contains_sensitive: [], inquiry_message: 'm' };
  // poor photo with every quote intact: no badge at all, and no "matches" line in checks
  const blur = as({ ...b, image_quality: { ok: false, problem: 'p', retake_hint: 'h' } }, null, T);
  assert.deepEqual(blur.verify, { amount: { quote: false, twice: false }, due: { quote: false, twice: false }, phone: { quote: false } });
  assert.ok(!blur.checks.some((c) => /맞아요|같은 (값|날짜)가 나왔어요/.test(c)), JSON.stringify(blur.checks));
  assert.ok(blur.checks.includes('사진: 사진이 흐려 숫자를 확정하지 않았어요.'));
  // same principle with a second read that agreed
  const blur2 = as({ ...b, image_quality: { ok: false, problem: 'p', retake_hint: 'h' } }, { amount_krw: b.amount_krw, due_date: b.due_date }, T);
  assert.equal(blur2.verify.amount.twice, false); assert.equal(blur2.verify.due.twice, false);
  // date normalization
  assert.equal(normDate('2026-11-2'), '2026-11-02'); assert.equal(normDate('2026-2-30'), null); assert.equal(normDate('12/2'), null);
  const short = as({ ...b, due_date: { value: '2026-12-2', evidence_quote: '납부 기한 2026년 12월 2일', confidence: 'high' } }, null, T);
  assert.equal(short.due.date, '2026-12-02'); assert.equal(short.due.dday, 2); assert.equal(short.due.certain, true);
  const bad = as({ ...b, due_date: { value: '12/2', evidence_quote: '12월 2일', confidence: 'high' } }, null, T);
  assert.equal(bad.due.certain, false); assert.equal(bad.due.date, null);
}
console.log('poor photo checks ok');

// ---- server: a poor photo with an agreeing second read; the retake hint told by hand position ----
{
  const { assemble: as } = await import('../api/analyze.js');
  const b = { doc_type: '공과금 고지서', sender: 'S', summary: '요약이에요.', actions: ['내세요.'],
    due_date: { value: '2026-12-10', evidence_quote: '납부 기한 2026년 12월 10일', confidence: 'medium' },
    amount_krw: { value: 58320, evidence_quote: '청구 금액 58,320원', confidence: 'medium' },
    contact_phone: { value: null, evidence_quote: null, confidence: 'high' }, how_to_pay_or_apply: null,
    disability_accommodation_or_preference: null, scam_risk: { level: 'low', reasons: [] },
    image_quality: { ok: false, problem: 'p', retake_hint: null }, contains_sensitive: [], inquiry_message: 'm' };
  // a poor photo with an agreeing second read: no "same value" line survives
  const r = as(b, { amount_krw: b.amount_krw, due_date: b.due_date }, '2026-11-30');
  assert.ok(!r.checks.some((c) => /맞아요|같은 (값이|날짜가) 나왔어요/.test(c)), JSON.stringify(r.checks));
  // the default retake hint is told by hand position
  assert.equal(r.retake_hint, '글자가 잘 안 보여요. 휴대폰을 서류 가운데에 댔다가 한 뼘 반 들어 올린 뒤 찍어 주세요.');
}
console.log('retake hint checks ok');

// ---- camera guidance: analyzeFrame / sharpness / readyToShoot on synthetic frames (public/frame.js) ----
{
  await import('../public/frame.js');
  const { onsoriAnalyzeFrame: analyze, onsoriSharpness: sharp, onsoriReadyToShoot: ready, onsoriSharpMin: SHARP_MIN } = globalThis;
  // scene: desk luma, sheets (rect with printed lines), optional lighting function, dark/bright blobs, noise, blur, motion
  function scene(W, H, { bg = 60, papers = [], light = null, blobs = [], noise = 0, blur = 0, motion = 0, seed = 7 } = {}) {
    let L = new Float32Array(W * H).fill(bg);
    for (const p of papers) {
      const x0 = Math.round(p.cx - p.w / 2), x1 = Math.round(p.cx + p.w / 2), y0 = Math.round(p.cy - p.h / 2), y1 = Math.round(p.cy + p.h / 2);
      for (let y = Math.max(0, y0); y <= Math.min(H - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(W - 1, x1); x++) {
        const lw = p.lw ?? 1, per = (p.gap ?? 5) * lw; // stroke thickness: 1 px in the small frame, a few px at full resolution
        const line = (y - y0) % per >= 2 * lw && (y - y0) % per < 3 * lw && x > x0 + 4 && x < x1 - 4 && (x - x0) % (17 * lw) >= lw;
        L[y * W + x] = line ? (p.ink ?? 40) : (p.lum ?? 230);
      }
    }
    if (light) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) L[y * W + x] *= light(x / W, y / H);
    for (const b of blobs) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (((x - b.cx) / b.rx) ** 2 + ((y - b.cy) / b.ry) ** 2 <= 1) L[y * W + x] = b.lum;
    const box = (r, horizOnly) => {
      const o = new Float32Array(W * H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        let sum = 0, c = 0;
        for (let dy = horizOnly ? 0 : -r; dy <= (horizOnly ? 0 : r); dy++) for (let dx = -r; dx <= r; dx++) {
          const yy = y + dy, xx = x + dx;
          if (yy >= 0 && yy < H && xx >= 0 && xx < W) { sum += L[yy * W + xx]; c++; }
        }
        o[y * W + x] = sum / c;
      }
      L = o;
    };
    for (let k = 0; k < blur; k++) box(1, false);
    if (motion) box(motion, true);
    let r = seed;
    const rnd = () => { r = (r * 1103515245 + 12345) % 2147483648; return r / 2147483648; };
    if (noise) for (let i = 0; i < W * H; i++) L[i] += (rnd() + rnd() + rnd() - 1.5) * 2 * noise;
    const d = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) { d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = L[i]; d[i * 4 + 3] = 255; }
    return d;
  }
  const W = 160, H = 120, run = (o, opt) => analyze(scene(W, H, o), W, H, opt);
  const C = { cx: 80, cy: 60, w: 100, h: 90 };
  // framing
  assert.equal(run({ papers: [C] }).state, 'ok');
  assert.equal(run({ papers: [{ ...C, cx: 40 }] }).hint, '휴대폰을 왼쪽으로 옮겨 주세요');
  assert.equal(run({ papers: [{ ...C, cx: 120 }] }).hint, '휴대폰을 오른쪽으로 옮겨 주세요');
  assert.equal(run({ papers: [{ ...C, cy: 30 }] }).hint, '휴대폰을 위쪽으로 밀어 주세요');
  assert.equal(run({ papers: [{ ...C, cy: 90 }] }).hint, '휴대폰을 아래쪽으로 내려 주세요');
  assert.equal(run({ papers: [{ ...C, cx: 40, cy: 30 }] }).hint, '휴대폰을 왼쪽 위쪽으로 옮겨 주세요');
  assert.equal(run({ papers: [{ ...C, cx: 40 }] }, { front: true }).hint, '휴대폰을 오른쪽으로 옮겨 주세요');
  // cut side in shadow, under a finger, or under a dark band still counts as cut (QA 3)
  assert.equal(run({ papers: [{ ...C, cx: 40 }], light: (x) => (x < 0.15 ? 0.5 : 1) }).state, 'cut');
  assert.equal(run({ papers: [{ ...C, cx: 40 }], light: (x) => 0.55 + 0.45 * x }).state, 'cut');
  assert.equal(run({ papers: [{ ...C, cy: 90 }], light: (x, y) => (y > 0.75 ? 0.5 : 1) }).state, 'cut');
  assert.equal(run({ papers: [{ ...C, cy: 30 }], blobs: [{ cx: 80, cy: 0, rx: 60, ry: 6, lum: 90 }] }).state, 'cut');
  // bright desks and dark paper (QA 4): Otsu, the desk is the border class
  assert.equal(run({ bg: 215, papers: [{ ...C, lum: 245, ink: 40 }] }).state, 'ok');
  assert.equal(run({ bg: 170, papers: [{ ...C, lum: 235 }] }).state, 'ok');
  assert.equal(run({ bg: 200, papers: [{ ...C, lum: 110, ink: 20 }] }).state, 'ok');
  assert.equal(run({ bg: 215, papers: [{ ...C, cx: 40, lum: 245 }] }).state, 'cut');
  assert.equal(run({ bg: 215, noise: 6 }).state, 'none'); // no sheet on a white desk: never "조금 멀리"
  assert.equal(run({ bg: 170, noise: 8 }).state, 'none');
  assert.equal(run({ bg: 60, blobs: [{ cx: 80, cy: 60, rx: 25, ry: 25, lum: 240 }] }).state, 'none'); // glare, no print
  // size (QA 5): wide sheet and A4 portrait pass; a small one is "closer"; a full view is "farther"
  assert.equal(run({ papers: [{ cx: 80, cy: 60, w: 130, h: 50 }] }).state, 'ok');
  assert.equal(run({ papers: [{ cx: 80, cy: 60, w: 64, h: 92 }] }).state, 'ok');
  assert.equal(run({ papers: [{ cx: 80, cy: 60, w: 50, h: 40 }] }).state, 'near');
  assert.equal(run({ papers: [{ cx: 80, cy: 60, w: 170, h: 130 }] }).state, 'far');
  assert.equal(run({ bg: 15, papers: [{ ...C, lum: 45, ink: 10 }] }).state, 'dark');
  // sharpness on a "full-resolution" crop (QA 2): sharp passes; blur, sideways shake, blur + noise do not
  const S = 240, crop = (o) => sharp(scene(S, S, { papers: [{ cx: 120, cy: 120, w: 260, h: 260, lw: 3, gap: 3 }], ...o }), S, S);
  const sharpVal = crop({});
  assert.ok(sharpVal >= SHARP_MIN, `sharp ${sharpVal}`);
  for (const [name, o] of [['blur 6', { blur: 6 }], ['shake 41', { motion: 20 }], ['blur 4 + noise 8', { blur: 4, noise: 8 }], ['blur 4 + noise 15', { blur: 4, noise: 15 }]]) {
    const v = crop(o);
    assert.ok(v < SHARP_MIN, `${name}: ${v} should be under ${SHARP_MIN}`);
  }
  // stability gate: four ok frames whose box moved 2 px or less
  const okAt = (dx) => ({ state: 'ok', boxPx: { x0: 30 + dx, x1: 130 + dx, y0: 15, y1: 105 } });
  assert.equal(ready([okAt(0), okAt(1), okAt(0), okAt(2)]), true);
  assert.equal(ready([okAt(0), okAt(4), okAt(0), okAt(4)]), false); // jitter
  assert.equal(ready([okAt(0), okAt(0), { state: 'cut', boxPx: okAt(0).boxPx }, okAt(0)]), false);
  assert.equal(ready([okAt(0), okAt(0), okAt(0)]), false);

  // camera guidance: the wiring in the page and the script
  const { readFileSync } = await import('node:fs');
  const js = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8'), html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  // nobody waits forever. Two seconds of good frames from a drifting hand, or of a still phone that only reads as soft
  {
    const at = (state, dx) => ({ state, boxPx: { x0: 30 + dx, x1: 130 + dx, y0: 15, y1: 105 } });
    const eight = (fn) => Array.from({ length: 8 }, (_, i) => fn(i));
    assert.equal(ready(eight((i) => at('ok', i * 3))), true); // every frame good, the box drifts 3 px a frame
    assert.equal(ready(eight((i) => at('ok', i * 3)).slice(1)), false); // seven are not enough
    assert.equal(ready(eight((i) => at('blur', i % 2))), true); // still (1 px), sharpness stays low: the reading decides
    assert.equal(ready(eight((i) => at('blur', i * 2))), false); // really moving
    assert.equal(ready([...eight((i) => at('ok', i * 3)).slice(1), at('cut', 0)]), false); // a cut frame among them
    assert.match(js, /const nudge = again && !cam\.nudged && now - cam\.openedAt > NUDGE_AFTER_MS;/); // the way out is said once, eight seconds in
    assert.match(js, /\nconst NUDGE_AFTER_MS = 8000;/);
    assert.match(js, /\nconst REPEAT_MS = 2500;/); assert.match(js, /if \(again && now - cam\.saidAt < REPEAT_MS\) return;/); // a line again after 2.5 s
    assert.equal(globalThis.onsoriHistory, 8); // the eight frames above
    assert.match(js, /\nconst HISTORY = globalThis\.onsoriHistory;/); assert.match(js, /if \(cam\.history\.length > HISTORY\) cam\.history\.shift\(\);/); // the page keeps as many as it looks at
    assert.match(js, /지금 찍기 버튼을 눌러 주세요/);
    assert.match(js, /camSay\(nudge \? CAM_NUDGE : again \? short : r\.hint\)/); // a repeat is the short line
    assert.match(js, /if \(\$\('cam-hint'\)\.textContent !== short\) \$\('cam-hint'\)\.textContent = short;/); // not rewritten four times a second
  }
  // the same sharp page at 60% brightness is still sharp once the paper's brightness is given
  {
    const page = (o, paper) => sharp(scene(S, S, { papers: [{ cx: 120, cy: 120, w: 260, h: 260, lw: 3, gap: 3 }], ...o }), S, S, paper);
    assert.ok(page({ light: () => 0.6 }) < page({}) / 2, 'raw edge strength falls with the square of brightness');
    assert.ok(page({ light: () => 0.6 }, 230 * 0.6) >= SHARP_MIN, `dim page: ${page({ light: () => 0.6 }, 138)}`);
    assert.ok(Math.abs(page({ light: () => 0.6 }, 138) - page({})) <= page({}) * 0.1); // measured as if it were as bright
    assert.ok(page({ papers: [{ cx: 120, cy: 120, w: 260, h: 260, lw: 2, gap: 5 }] }) >= SHARP_MIN); // thinner, sparser print (52): 60 held it back
    assert.ok(page({ blur: 6, light: () => 0.6 }, 138) < SHARP_MIN); // a blurred page stays blurred
    assert.ok(page({ motion: 20, light: () => 0.6 }, 138) < SHARP_MIN);
    assert.ok(run({ papers: [{ cx: 80, cy: 60, w: 100, h: 90 }] }).paper > 200); // analyzeFrame reports the paper's brightness
    assert.match(js, /cropSharpness\(v, r\.paper\)/);
  }
  // too close. The page reaches past every border and has a gray table cell: "farther", never "no sheet"
  {
    assert.equal(run({ papers: [{ cx: 80, cy: 60, w: 400, h: 400, lum: 235 }, { cx: 50, cy: 60, w: 40, h: 60, lum: 205, ink: 40 }] }).state, 'far');
    assert.equal(run({ papers: [{ cx: 80, cy: 60, w: 400, h: 400, lum: 235 }, { cx: 80, cy: 40, w: 400, h: 20, lum: 200, ink: 40 }] }).state, 'far');
    assert.equal(run({ bg: 215, papers: [{ cx: 80, cy: 60, w: 40, h: 70, lum: 30, ink: 30 }] }).state, 'none'); // a phone on a white desk is not a page seen close
    assert.equal(run({ bg: 60, blobs: [{ cx: 80, cy: 60, rx: 25, ry: 25, lum: 240 }] }).state, 'none'); // glare on a dark desk is still no sheet
    assert.ok(run({ bg: 60 }).hint.startsWith('서류를 찾지 못했어요')); // the app did not find it; it does not claim there is none
  }
  // the voice switch is also on the question before the first photo
  assert.match(html.slice(html.indexOf('<section id="consent"'), html.indexOf('<section id="camera"')), /data-pref="autoread"/);
  assert.match(js, /querySelectorAll\('#autoread-note, #autoread-s-note, #autoread-c-note'\)/); // its note too, where there is no voice
  // the first opening on a device says once how to hold the phone and that it shoots by itself
  assert.match(js, /const CAM_TIP = '서류 가운데에 휴대폰을 댔다가 천천히 들어 올리세요\. 잘 맞으면 자동으로 찍어요\.'/);
  assert.match(js, /let camTipHeard = stored\('onsori\.camtip'\) === 'said';/);
  assert.match(js, /async function openCamera\([\s\S]*?\n {2}cam\.tip = !camTipHeard && camSay\(CAM_TIP\);\n {2}return true;\n\}/);
  // remembered only once the next line got through (a shot or 취소 that cut it off leaves it for the next opening),
  // and the eight seconds before "지금 찍기" count from there
  assert.match(js, /if \(cam\.tip\) \{ cam\.tip = false; camTipHeard = true; cam\.openedAt = now; remember\('onsori\.camtip', 'said'\); \}/);
  // after an automatic shot the photo is held until "찍었어요." is heard (about 0.85 s at the normal rate)
  const hold = Number(js.match(/\nconst SHOT_HOLD_MS = (\d+);/)[1]);
  assert.match(js, /analyze\(blob, \{ wait: auto \? SHOT_HOLD_MS : 0, op: my \}\)/);
  assert.ok(hold >= 1000, `held ${hold} ms`);
}
console.log('camera frame checks ok');

// ---- camera guidance: what "사진 찍기" does when the camera cannot open ----
{
  await import('../public/frame.js');
  const plan = globalThis.onsoriCameraPlan;
  assert.equal(plan({ hasGetUserMedia: false }), 'file-now'); // still inside the tap
  assert.equal(plan({ hasGetUserMedia: true }), 'camera');
  assert.equal(plan({ hasGetUserMedia: true, failed: true }), 'fallback-button'); // never auto-open the file input later
}
console.log('camera fallback checks ok');

// ---- display preferences (public/prefs.js, shared with the page) ----
{
  await import('../public/prefs.js');
  const P = globalThis.onsoriPrefs;
  const sys = { dark: false, more: false };
  // nothing saved: follow the system; a saved choice wins over the system
  assert.deepEqual(P.resolve({}, sys), { text: 'normal', themeChoice: 'auto', contrastChoice: 'auto', theme: 'light', contrast: 'normal' });
  assert.equal(P.resolve({}, { dark: true }).theme, 'dark');
  assert.equal(P.resolve({}, { more: true }).contrast, 'more');
  assert.equal(P.resolve({ theme: 'light' }, { dark: true }).theme, 'light');
  assert.equal(P.resolve({ theme: 'dark' }, sys).theme, 'dark');
  assert.equal(P.resolve({ theme: 'auto', contrast: 'off' }, { more: true }).contrast, 'normal');
  assert.equal(P.resolve({ theme: 'auto', contrast: 'on' }, sys).contrast, 'more');
  // three text steps; anything else falls back to 보통 / 자동
  assert.deepEqual(P.TEXT, ['normal', 'large', 'xlarge']);
  for (const t of P.TEXT) assert.equal(P.resolve({ text: t }, sys).text, t);
  assert.equal(P.resolve({ text: 'huge' }, sys).text, 'normal');
  assert.equal(P.resolve({ theme: 'sepia' }, sys).themeChoice, 'auto');
  // settings saved before the redesign: 글자 크게 -> 크게, the black-and-yellow 고대비 -> 어둡게 + 대비 더 높게
  assert.equal(P.resolve({ big: 'on' }, sys).text, 'large');
  const old = P.resolve({ contrast: 'on' }, sys);
  assert.deepEqual([old.themeChoice, old.theme, old.contrast], ['dark', 'dark', 'more']);
  assert.equal(P.resolve({ contrast: 'on', theme: 'light' }, sys).theme, 'light'); // new-style values are not migrated again

  // storage round trip: what is saved reads back the same and never looks like the old two-switch settings
  const mem = new Map();
  const storage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  mem.set('onsori.big', 'on');
  const first = P.resolve(P.read(storage), sys); // an old "글자 크게" user opens the new app
  assert.deepEqual([first.text, first.themeChoice, first.contrastChoice], ['large', 'auto', 'auto']);
  // then picks 아주 크게 and turns 대비 더 높게 on, the way app.js passes it: the current choices plus the change
  const chosen = P.resolve({ ...{ text: first.text, theme: first.themeChoice, contrast: null }, ...{ text: 'xlarge', contrast: 'on' } }, sys);
  assert.equal(P.save(storage, chosen), true);
  assert.deepEqual(P.read(storage), { text: 'xlarge', theme: 'auto', contrast: 'on', big: null });
  const again = P.resolve(P.read(storage), sys);
  assert.deepEqual([again.text, again.theme, again.contrast], ['xlarge', 'light', 'more']);
  P.save(storage, P.resolve({ text: 'normal', theme: 'dark' }, sys)); // contrast left automatic: stored as no value
  assert.equal(mem.has('onsori.contrast'), false);
  assert.equal(mem.get('onsori.theme'), 'dark');
  // blocked or missing storage: reads as empty, saving reports failure, nothing throws
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() {} };
  const empty = { text: null, theme: null, contrast: null, big: null };
  assert.deepEqual(P.read(blocked), empty);
  assert.deepEqual(P.read(null), empty);
  assert.equal(P.save(blocked, chosen), false);
  assert.equal(P.save(null, chosen), false);
  // system settings; a browser without matchMedia counts as light and normal contrast
  assert.deepEqual(P.system(() => { throw new Error('no matchMedia'); }), { dark: false, more: false });
  assert.deepEqual(P.system((q) => ({ matches: q.includes('dark') })), { dark: true, more: false });
  assert.deepEqual(P.system((q) => ({ matches: q.includes('contrast') })), { dark: false, more: true });
  // apply writes the three attributes the stylesheet keys on
  const root = { dataset: {} };
  P.apply(root, P.resolve({ text: 'large', theme: 'dark', contrast: 'on' }, sys));
  assert.deepEqual(root.dataset, { text: 'large', theme: 'dark', contrast: 'more' });
}
console.log('display preference checks ok');

// ---- static checks on the page, the stylesheet and the script ----
{
  const { readFileSync } = await import('node:fs');
  const read = (f) => readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
  const html = read('index.html'), css = read('style.css'), js = read('app.js');

  // CSP (script-src 'self'; style-src 'self'): no inline script or style, no style attribute, nothing from another origin
  assert.ok(!/<style[\s>]/i.test(html), 'inline <style>');
  assert.ok(!/\sstyle\s*=/i.test(html), 'style attribute');
  assert.ok(!/\son[a-z]+\s*=/i.test(html), 'inline event handler');
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) { assert.match(m[1], /\bsrc="[^":]+"/); assert.equal(m[2].trim(), ''); }
  for (const m of html.matchAll(/<link\b[^>]*href="([^"]+)"/gi)) assert.ok(!/^(https?:)?\/\//.test(m[1]), `external link ${m[1]}`);
  assert.ok(!/url\(|@import/i.test(css), 'the stylesheet loads nothing');
  assert.ok(!/setAttribute\(\s*['"]style['"]|style\s*=\s*\\?"/.test(js), 'the script writes no style attribute');
  // prefs.js runs in <head>: the saved text size and theme apply before the first paint
  const prefsAt = html.indexOf('<script src="prefs.js">');
  assert.ok(prefsAt > 0 && prefsAt < html.indexOf('</head>'));
  assert.ok(!/user-scalable\s*=\s*no|maximum-scale/i.test(html), 'pinch zoom must stay on');

  // every id the script uses exists in the page exactly once; every icon asked for is in the sprite
  for (const [, id] of js.matchAll(/\$\('([^']+)'\)/g)) assert.equal(html.split(`id="${id}"`).length - 1, 1, `id ${id}`);
  const symbols = new Set([...html.matchAll(/<symbol id="i-([a-z]+)"/g)].map((m) => m[1]));
  for (const [, name] of html.matchAll(/href="#i-([a-z]+)"/g)) assert.ok(symbols.has(name), `icon ${name}`);
  for (const [, name] of js.matchAll(/icon\('([a-z]+)'/g)) assert.ok(symbols.has(name), `icon ${name}`);
  // icons are decoration for assistive technology, in the page and from the script alike
  for (const m of html.matchAll(/<svg class="ico"[^>]*>/g)) assert.match(m[0], /aria-hidden="true" focusable="false"/);
  assert.match(js, /<svg class="ico" aria-hidden="true" focusable="false">/);
  // an icon never stands alone: every button carries text; no button can submit
  for (const m of html.matchAll(/<(button|a)\b[^>]*class="btn[^>]*>([\s\S]*?)<\/\1>/g)) {
    assert.ok(m[2].replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, '').trim().length > 0, `button without text: ${m[0].slice(0, 60)}`);
  }
  for (const m of html.matchAll(/<button\b[^>]*>/g)) assert.match(m[0], /type="button"/);

  // settings: three text sizes, three themes, reading speed in settings and on the result, auto-read in three places
  const values = (name) => [...html.matchAll(new RegExp(`value="([^"]+)" data-choice="${name}"`, 'g'))].map((m) => m[1]);
  assert.deepEqual(values('text'), globalThis.onsoriPrefs.TEXT);
  assert.deepEqual(values('theme'), globalThis.onsoriPrefs.THEME);
  assert.deepEqual(values('rate'), ['0.8', '1', '1.25', '0.8', '1', '1.25']);
  assert.equal(html.split('data-pref="autoread"').length - 1, 3); // home, settings, and the question before the first photo
  // the app must survive prefs.js failing to load, and a double tap must not reach the screen that appears under it
  assert.match(js, /const prefs = globalThis\.onsoriPrefs;/);
  assert.ok(!/\bonsoriPrefs\.(resolve|read|save|apply|system)/.test(js), 'app.js must go through the guarded prefs reference');
  assert.match(js, /e\.isTrusted && Date\.now\(\) < shieldUntil/);
  // nothing that existed before the redesign has left the page
  for (const id of ['shoot', 'pick', 'album', 'file', 'cam-shot', 'cam-cancel', 'cam-fallback', 'b-retry', 'b-cancel', 'b-retake-shoot',
    'b-replay', 'b-stop', 'b-digits', 'b-ics', 'b-call', 'b-copy', 'b-again', 'b-clear', 'scam', 'glance', 'checks', 'inquiry', 'sr-live', 'status']) {
    assert.ok(html.includes(`id="${id}"`), `missing #${id}`);
  }
  assert.equal((html.match(/data-sample="/g) || []).length, 5);

  // stylesheet: type follows the browser font size (rem, never px), both larger steps exist, nothing fades or blocks selection
  assert.ok(!/font(-size)?:\s*[^;]*\dpx/.test(css), 'font size in px');
  assert.match(css, /:root\[data-text="large"\] \{ font-size: 125%; \}/);
  assert.match(css, /:root\[data-text="xlarge"\] \{ font-size: 150%; \}/);
  assert.ok(!/\btransition\b/.test(css), 'no transitions: a theme change never passes through unreadable colors');
  assert.ok(!/user-select:\s*none/.test(css));
  for (const q of ['prefers-reduced-motion: reduce', 'forced-colors: active']) assert.ok(css.includes(`@media (${q})`), q);
  assert.match(css, /:focus-visible \{ outline: 4px solid var\(--focus\); outline-offset: 3px; \}/);

  // color tokens, read from the stylesheet itself: AAA (7:1) text in all four looks, 3:1 control edges and focus ring
  const block = (sel) => {
    const at = css.indexOf(`\n${sel} {`);
    assert.ok(at >= 0, `no ${sel} block`);
    return Object.fromEntries([...css.slice(at, css.indexOf('\n}', at)).matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2]]));
  };
  const light = block(':root'), dark = block(':root[data-theme="dark"]'), more = block(':root[data-contrast="more"]');
  const looks = { // merged in cascade order
    light,
    dark: { ...light, ...dark },
    'light, higher contrast': { ...light, ...more },
    'dark, higher contrast': { ...light, ...dark, ...more, ...block(':root[data-theme="dark"][data-contrast="more"]') },
    camera: { ...light, ...block('.camera') },
  };
  const lum = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  for (const [name, t] of Object.entries(looks)) {
    const need = (fg, bg, min) => assert.ok(ratio(t[fg], t[bg]) >= min, `${name}: ${fg} on ${bg} is ${ratio(t[fg], t[bg]).toFixed(2)}:1, need ${min}:1`);
    for (const bg of ['--bg', '--surface']) {
      for (const fg of ['--text', '--text-sub', '--accent', '--danger', '--warning', '--success']) need(fg, bg, 7);
      need('--line', bg, 3);
      need('--focus', bg, 3);
    }
    need('--text', '--sunken', 7); // a pressed button
    need('--on-accent', '--accent', 7); // the main button, a selected choice
    need('--bg', '--text', 7); // the main button under the pointer
  }
}
console.log('page static checks ok');

// ---- result screen rules: what a reading shows and says, shared with the page (public/core.js) ----
{
  await import('../public/core.js');
  const C = globalThis.onsoriCore;
  const { assemble: as } = await import('../api/analyze.js');
  const T = '2026-11-23';
  // a delivery scam text: an amount, a rushed deadline, a link and a phone number in every field the model writes
  const CANARY = ['1,200', '1200', '24시간', 'dlv-kr', '070', '우편물류센터', '재배송', '수수료', '반송'];
  const model = (o = {}) => ({
    doc_type: '등기·택배 안내', sender: '우편물류센터',
    summary: '우편물류센터라고 밝힌 문자로, 24시간 안에 수수료 1,200원을 내고 재배송을 신청하라는 내용이에요.',
    actions: ['문자에 있는 링크를 누르지 마세요.', '수수료 1,200원을 결제하지 마세요.', '070 번호로 전화하지 마세요.'],
    due_date: { value: null, evidence_quote: '24시간 안에 재배송을 신청하지 않으면 폐기됩니다.', confidence: 'high' },
    amount_krw: { value: 1200, evidence_quote: '재배송 수수료(1,200원) 결제', confidence: 'high' },
    contact_phone: { value: '070-0000-1234', evidence_quote: '문의 070-0000-1234', confidence: 'high' },
    how_to_pay_or_apply: '문자 속 링크(http://dlv-kr.top/a8K2)에서 수수료 1,200원을 결제하라고 되어 있어요.',
    disability_accommodation_or_preference: '24시간 상담 1,200원',
    scam_risk: { level: 'high', reasons: ['24시간 안이라며 재촉해요.', '재배송 수수료 1,200원 결제를 요구해요.', '낯선 주소 링크(dlv-kr.top)가 있어요.'] },
    image_quality: { ok: true, problem: null, retake_hint: null }, contains_sensitive: [],
    inquiry_message: '우편물류센터 명의로 재배송 수수료 1,200원 결제를 안내하는 문자를 받았습니다.', ...o,
  });
  const everything = (d) => JSON.stringify([C.view(d), C.speech(d), C.digits(d)]);

  // the scam warning is the first heading and the first words, whatever the status (ok / check / retake)
  const blurred = { image_quality: { ok: false, problem: '흐림', retake_hint: '글자가 흐려요. 1,200원 부분을 다시 찍어 주세요.' } };
  const mismatch = { amount_krw: { value: 1300, evidence_quote: '재배송 수수료(1,200원) 결제', confidence: 'high' } };
  for (const level of ['high', 'medium']) {
    for (const [status, extra] of [['ok', {}], ['check', mismatch], ['retake', blurred]]) {
      const d = as(model({ scam_risk: { ...model().scam_risk, level }, ...extra }), null, T);
      assert.equal(d.status, status, `${level} ${status}`);
      const v = C.view(d), s = C.speech(d);
      assert.equal(v.risk, level); assert.equal(v.first, 'scam');
      assert.equal(v.scam.title, level === 'high' ? '사기일 수 있어요' : '주의가 필요해요');
      assert.ok(s.voice.startsWith(level === 'high' ? '주의하세요. 사기일 수 있어요. ' : '주의가 필요해요. '), `${level} ${status}: ${s.voice}`);
      // whole sentences, not fragments: the voice is the title, why (no signal here: the level's own line), the fixed
      // to-dos, the retake line if any, the report numbers and the closing line
      const fixed = [C.SAFE[level].like, ...C.SAFE[level].actions,...(status === 'retake' ? ['사진이 또렷하지 않아요. 다시 찍으면 더 정확하게 살펴볼 수 있어요.'] : []), C.HELP_VOICE, '금액과 기한은 읽어 드리지 않아요.'].join(' ');
      assert.equal(s.sr, fixed);
      assert.equal(s.voice, `${level === 'high' ? '주의하세요. 사기일 수 있어요.' : '주의가 필요해요.'} ${fixed}`);
      assert.deepEqual(v.actions, C.SAFE[level].actions);
      assert.equal(!!v.notice, status === 'retake'); // the retake box comes second; no "ask the institution" box under scam risk
      // nothing the model wrote, and no digit at all, anywhere on screen or in the voice
      const all = everything(d);
      for (const word of CANARY) assert.ok(!all.includes(word), `${level} ${status}: "${word}" leaked: ${all}`);
      assert.ok(!/\d/.test(all), `${level} ${status}: a digit leaked: ${all}`);
      assert.deepEqual([v.summary, v.sender, v.how, v.disability, v.phone, v.glance, v.photo, v.canIcs, C.digits(d)], ['', '', '', '', '', false, false, false, '']);
      assert.ok(v.inquiry && !v.inquiry.includes('1,200'));
    }
  }
  // a doc type outside the five fixed names is never shown as written
  assert.equal(C.view({ ...as(model(), null, T), doc_type: '수수료 1,200원 안내' }).title, '읽은 서류');

  // without scam risk: the retake / check box is first, else the short title; the reading itself is unchanged
  const bill = {
    doc_type: '세금·보험료', sender: '한국건강보장공단(가상)', summary: '건강보험료 체납 독촉 고지서예요.',
    actions: ['12월 5일까지 체납 보험료 126,540원을 내세요.', '형편이 어려우면 분할 납부를 신청할 수 있어요.', '기한까지 안 내면 12월 20일 이후 압류될 수 있어요.'],
    due_date: { value: '2026-12-05', evidence_quote: '납부 기한 2026. 12. 05.', confidence: 'high' },
    amount_krw: { value: 126540, evidence_quote: '체납 보험료 126,540원', confidence: 'high' },
    contact_phone: { value: '1577-0000', evidence_quote: '1577-0000', confidence: 'high' },
    how_to_pay_or_apply: '12월 5일까지 은행 창구에서 내세요. 분할 납부도 돼요.', disability_accommodation_or_preference: null,
    scam_risk: { level: 'low', reasons: [] }, image_quality: { ok: true, problem: null, retake_hint: null }, contains_sensitive: [], inquiry_message: 'm',
  };
  const ok = as(bill, null, T);
  assert.deepEqual([C.view(ok).first, C.view(ok).title, C.view(ok).risk, C.view(ok).photo], ['title', '세금·보험료', null, true]);
  assert.equal(C.speech(ok).voice, '건강보험료 체납 독촉 고지서예요. 기한은 2026년 12월 5일, 12일 남았어요. 금액은 126,540원이에요. 해야 할 일. 12월 5일까지 체납 보험료 126,540원을 내세요. 형편이 어려우면 분할 납부를 신청할 수 있어요. 기한까지 안 내면 12월 20일 이후 압류될 수 있어요.');
  assert.equal(C.speech(ok).sr, C.speech(ok).voice);
  assert.equal(C.digits(ok), '금액, 일 이 육 오 사 공 원. 기한, 이 공 이 육 년, 일 이 월, 공 오 일. 전화번호, 일 오 칠 칠 ,  공 공 공 공.');
  const chk = as({ ...bill, amount_krw: { ...bill.amount_krw, value: 126450 } }, null, T);
  assert.deepEqual([chk.status, C.view(chk).first, C.view(chk).notice.title, C.view(chk).notice.shoot], ['check', 'notice', '기관에 확인해 주세요', false]);
  assert.ok(C.speech(chk).voice.startsWith('숫자를 확실히 읽지 못했어요. 금액은 기관에 확인해 주세요. '));
  const blur = as({ ...bill, image_quality: { ok: false, problem: 'p', retake_hint: '글자가 흐려요. 다시 찍어 주세요.' } }, null, T);
  assert.deepEqual([C.view(blur).first, C.view(blur).notice.title, C.view(blur).notice.shoot], ['notice', '다시 찍어 주세요', true]);
  assert.deepEqual(C.speech(blur), { voice: '글자가 흐려요. 다시 찍어 주세요.', sr: '글자가 흐려요. 다시 찍어 주세요.' }); // "다시 찍어" once
  assert.equal(C.speech({ ...blur, retake_hint: '아래쪽이 잘렸어요.' }).voice, '다시 찍어 주세요. 아래쪽이 잘렸어요.');

  // the date changes while a result is open: day count, overdue, the dated to-dos and what is read move together
  const due0 = as(bill, null, '2026-12-05');
  assert.deepEqual([due0.due.dday, C.view(due0).canIcs], [0, true]);
  assert.match(C.speech(due0).voice, /오늘까지예요/);
  assert.equal(C.recount(due0, '2026-12-05'), due0); // same day: the same object, nothing to redraw
  const next = C.recount(due0, C.shiftDate('2026-12-05', 1));
  assert.deepEqual([next.today, next.due.dday, next.due.overdue, C.view(next).canIcs], ['2026-12-06', -1, true, false]);
  // a bill past its deadline also gets the fixed line about the amount, right after the server's line.
  // And nothing else the model wrote: the third line is made from the answer's sender and phone fields, the how-to is gone
  assert.deepEqual(next.actions, ['기한이 지났어요. 기관에 문의하세요.', '금액이 달라졌을 수 있으니 내기 전에 기관에 확인하세요.', '한국건강보장공단(가상)에 문의하세요(전화 1577-0000).']);
  assert.equal(next.how_to, null);
  assert.ok(bill.actions.concat(bill.how_to_pay_or_apply).every((t) => !C.speech(next).voice.includes(t) && !JSON.stringify(C.view(next)).includes(t)), 'no sentence of the paper is left');
  assert.ok(!/오늘까지|12월 5일까지/.test(C.speech(next).voice) && /기한이 1일 지났어요/.test(C.speech(next).voice), C.speech(next).voice);
  assert.deepEqual(due0.actions, bill.actions); // the reading it came from is not rewritten
  // the same answer as when the server reads the paper a day late. The page rewrites a passed
  // deadline's to-dos itself, also in an answer the server already marked overdue, so both paths are compared after that
  const fresh = C.recount(as(bill, null, '2026-12-06'), '2026-12-06');
  assert.deepEqual(as(bill, null, '2026-12-06').actions, ['기한이 지났어요. 기관에 문의하세요.', '형편이 어려우면 분할 납부를 신청할 수 있어요.']); // what the server alone gives
  assert.deepEqual([next.actions, next.how_to, next.summary, next.due.dday], [fresh.actions, fresh.how_to, fresh.summary, fresh.due.dday]);
  // still ahead: only the count moves; an uncertain date is left alone
  const later = C.recount(ok, '2026-11-30');
  assert.deepEqual([later.due.dday, later.due.overdue, later.actions], [5, false, ok.actions]);
  assert.equal(C.recount(chk, '2026-12-30').amount, chk.amount);
  const noDue = as({ ...bill, due_date: { value: null, evidence_quote: null, confidence: 'high' } }, null, T);
  assert.equal(C.recount(noDue, '2027-01-01'), noDue);
  assert.deepEqual([C.dayDiff('2026-12-06', '2026-12-05'), C.dayDiff('2027-01-01', '2026-12-31'), C.shiftDate('2026-12-31', 1), C.shiftDate('2026-03-01', -1)], [1, 1, '2027-01-01', '2026-02-28']);

  // the tap shield drops only a pointer tap close to the tap that changed the screen
  const from = { x: 100, y: 300 };
  assert.equal(C.repeatTap({ detail: 1, clientX: 102, clientY: 305 }, from), true); // the second tap of a double tap
  // the edge is written out in px here (20, 64, 65), so a smaller radius in core.js fails instead of moving the expectation along
  assert.equal(C.repeatTap({ detail: 1, clientX: 120, clientY: 300 }, from), true);
  assert.equal(C.repeatTap({ detail: 2, clientX: 164, clientY: 300 }, from), true);
  assert.equal(C.repeatTap({ detail: 1, clientX: 100, clientY: 236 }, from), true);
  assert.equal(C.repeatTap({ detail: 0, clientX: 100, clientY: 300 }, from), false); // Enter, Space, arrow keys, assistive technology
  assert.equal(C.repeatTap({ detail: 1, clientX: 100, clientY: 365 }, from), false); // a tap somewhere else
  assert.equal(C.repeatTap({ detail: 1, clientX: 165, clientY: 300 }, from), false);
  assert.equal(C.repeatTap({ detail: 1, clientX: 100, clientY: 300 }, null), false); // no tap in the second before the change

  // one photo's job: ended while it waits to be sent, nothing after the wait runs; the request is aborted with it
  const J = C.jobs();
  let sent = 0;
  const flow = async (n, ms) => { if (!(await J.wait(n, ms))) return 'dropped'; if (!J.alive(n)) return 'dropped'; sent++; return 'sent'; };
  const a = J.start(), pending = flow(a, 30);
  assert.equal(J.waiting, true);
  const signalA = J.signal;
  J.end(); // 취소, back, or the page was hidden
  assert.deepEqual([await pending, sent, J.waiting, J.alive(a), signalA.aborted], ['dropped', 0, false, false, true]);
  await new Promise((r) => setTimeout(r, 60)); // the timer it held never fires afterwards
  assert.equal(sent, 0);
  const b = J.start();
  assert.deepEqual([await flow(b, 5), sent, J.alive(b), J.signal.aborted], ['sent', 1, true, false]);
  const c = J.start(); // a new job ends the one before it
  assert.deepEqual([J.alive(b), J.alive(c), await J.wait(b, 1)], [false, true, false]);
  J.abort(); // a timeout: the request stops, the job stays so its error screen can show
  assert.deepEqual([J.signal.aborted, J.alive(c)], [true, true]);

  // a failure is named for what it was
  assert.equal(C.failText({ kind: 'sample' }), '견본 파일을 불러오지 못했어요. 다른 견본으로 해 주세요.');
  assert.equal(C.failText({ kind: 'read' }), '서버에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 해 주세요.');
  assert.equal(C.failText({ kind: 'sample', offline: true }), '인터넷에 연결되어 있지 않아요. 연결을 확인해 주세요.');
  assert.equal(C.failText({ kind: 'read', offline: true, message: '사진이 너무 커요. 다른 사진으로 해 주세요.' }), '사진이 너무 커요. 다른 사진으로 해 주세요.');
  assert.equal(C.failText({ kind: 'read', timedOut: true, message: 'x' }), '시간이 너무 오래 걸려요. 잠시 후 다시 해 주세요.');

  // the camera hint on screen is the action alone; frame.js keeps the full sentence for the voice
  await import('../public/frame.js');
  assert.equal(C.shortHint('너무 어두워요. 밝은 곳으로 옮겨 주세요'), '밝은 곳으로 옮겨 주세요');
  assert.equal(C.shortHint('서류가 보이지 않아요. 휴대폰을 서류 위로 가져가 주세요'), '서류 위로 가져가 주세요');
  assert.equal(C.shortHint('휴대폰을 왼쪽 위쪽으로 옮겨 주세요'), '왼쪽 위쪽으로 옮겨 주세요');
  assert.equal(C.shortHint('흔들렸어요. 잠시 멈춰 주세요'), '잠시 멈춰 주세요');
  const dark = globalThis.onsoriAnalyzeFrame(new Uint8ClampedArray(160 * 120 * 4), 160, 120);
  assert.ok(C.shortHint(dark.hint).length <= 14 && dark.hint.endsWith(C.shortHint(dark.hint)), dark.hint);
}
console.log('result screen rules checks ok');

// ---- screen wiring: one photo's job, where it goes, screen changes, the day count ----
{
  const { readFileSync } = await import('node:fs');
  const read = (f) => readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
  const html = read('index.html'), css = read('style.css'), js = read('app.js');
  const fn = (name) => { const at = js.indexOf(`function ${name}(`); assert.ok(at >= 0, name); return js.slice(at, js.indexOf('\n}\n', at)); };

  // nothing schedules a send on its own: the shot goes straight to analyze, which holds it inside the job
  const timed = /setTimeout\(\s*(?:(?:async\s*)?(?:\([^)]*\)|\w+)\s*=>\s*\{?\s*)?analyze\(/;
  assert.ok(timed.test('setTimeout(() => analyze(blob), auto ? 700 : 0)') && timed.test('setTimeout(() => { analyze(blob, { wait: 0 }); }, 0)') && timed.test('setTimeout(analyze(blob))'), 'the pattern must see the old code');
  assert.ok(!timed.test(js), 'a timer must not start analyze: it cannot be cancelled');
  assert.match(fn('takeShot'), /analyze\(blob, \{ wait: auto \? SHOT_HOLD_MS : 0, op: my \}\)/); // under the job the capture began with
  assert.match(fn('analyze'), /await job\.wait\(my, wait\)\)\) return;/);
  assert.match(fn('analyze'), /if \(!job\.alive\(my\)\) return;[^\n]*\n(?:.*\n){0,4}?.*await fetch\('\/api\/analyze'/); // asked again right before the photo leaves
  // leaving for the first screen ends the job and wipes the paper, through end(), the one way out
  assert.match(fn('goHome'), /^function goHome\(.*\) \{\s*end\(\);\s*wipe\(\);/); assert.match(fn('end'), /job\.end\(\);/);
  // hidden before sending: at any step before the send, but not while the job's own picker is what took the screen
  assert.match(fn('leftApp'), /if \(!job\.unsent \|\| job\.alive\(picking\)\) return;\s*const reading = busy;[^\n]*\n\s*if \(reading\) goHome\(\); else end\(\);/);
  assert.ok(!/job\.waiting\) \{\s*goHome/.test(js));
  // the screen and the voice are built from core.view / core.speech only
  // every field the model writes, on any object but the view (v): the page may read them in two places only, the shape
  // check of a fresh answer and the calendar entry (never offered under scam risk)
  const MODEL_TEXT = /(?<!(?<![\w$]|[\w$\])?]\.)v)\??\.(summary|actions|how_to|sender|disability_note|retake_hint|inquiry_message|checks|reasons|advice|quote|phone)\b/g;
  const shapeCheck = "if (!data || typeof data.summary !== 'string' || !Array.isArray(data.actions) || !data.due || !data.amount || !data.scam) {";
  assert.ok(js.includes(shapeCheck));
  const rest = js.replace(shapeCheck, '').replace(/function ics[\s\S]*?\n}\n/, '').replace(/\/\/[^\n]*/g, '');
  assert.deepEqual(rest.match(MODEL_TEXT) || [], [], 'app.js must not read model text outside core.view');
  assert.deepEqual("$('retake-hint').textContent = d.retake_hint; x = current.checks; y = data?.sender; z = v.summary; w = d.due.quote; p = d.verify?.phone; q = [...v.actions, ...x.v.actions];".match(MODEL_TEXT), ['.retake_hint', '.checks', '?.sender', '.quote', '?.phone', '.actions'], 'the pattern must see a direct read');
  assert.match(fn('ics'), /d\.summary, \.\.\.d\.actions/); // the calendar entry (never offered under scam risk) is the one reader left
  assert.match(fn('render'), /const v = core\.view\(d\);[\s\S]*\{ scam: 'scam-title', notice: 'retake-title', title: 'result-title' \}\[v\.first\]/);
  // order in the page: scam warning, retake / check box, title, due and amount, to-dos, summary
  const order = ['id="scam"', 'id="retake"', 'id="result-title"', 'id="glance"', 'id="actions"', 'id="summary"', 'id="how"', 'id="checks"'].map((t) => html.indexOf(t));
  assert.ok(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1])), `result order ${order}`);
  // where the photo goes is said before the two buttons that send one, and is their description
  assert.ok(html.indexOf('id="send-note"') < html.indexOf('id="shoot"') && html.indexOf('id="shoot"') < html.indexOf('id="pick"'));
  for (const id of ['shoot', 'pick']) assert.match(html, new RegExp(`<button id="${id}"[^>]*aria-describedby="send-note"`));
  assert.match(html, /id="send-note"[\s\S]{0,200}미국[^<]*Anthropic/);
  const consent = html.slice(html.indexOf('<section id="consent"'), html.indexOf('<section id="camera"'));
  for (const word of ['온소리 서버(Vercel)', '미국', 'Anthropic', '온소리는 사진을 저장하지 않아요', '보통 30일 안에 지워요', '암호화된 연결', '동의하지 않으면 가상 샘플만', '설정에서 언제든 취소', 'href="/privacy.html"', '가상 샘플로 해 보기', '취소']) assert.ok(consent.includes(word), `consent: ${word}`);
  assert.ok(consent.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').length < 330, 'the question stays short');
  assert.match(fn('startCapture'), /if \(askConsent\(/); assert.match(js, /if \(!askConsent\(\(\) => pick\('album'\)\)\) pick\('album'\);/);
  // the question comes before anything that can produce a photo: the system camera input and the in-app camera alike
  for (const next of ["pick('file')", 'navigator.mediaDevices.getUserMedia(']) assert.ok(fn('startCapture').indexOf(next) > fn('startCapture').indexOf('askConsent('), next);
  assert.match(js, /closeConsent\(\);\s*focusOpener\(\);[^\n]*\n\s*consentThen\(\);/); // focus is back on the button before the picker opens
  assert.match(js, /if \(blob && sendAgreed\) analyze\(/); assert.match(js, /if \(f && sendAgreed\) analyze\(f, \{ op: my \}\); else end\(\);/);
  assert.match(fn('takeShot'), /else \{ cancelCamera\(\); confirmMsg\('사진을 찍지 못했어요\. 다시 눌러 주세요\.'\); \}/); // a shot that could not be encoded ends its job too
  // the skip link never navigates; a hash change is not treated as a step back.
  // Unless a photo has not been sent yet: then any step through the history ends it (the rest of the handler)
  assert.match(js, /querySelector\('\.skip'\)\.addEventListener\('click', \(e\) => \{\s*e\.preventDefault\(\);/);
  assert.match(js, /const hashOnly = location\.hash !== lastHash;\s*lastHash = location\.hash;/);
  assert.match(js, /if \(hashOnly && !job\.unsent\) return;/);
  assert.ok(!/if \(location\.hash !== lastHash\) \{[^}]*return; \}/.test(js), 'a moved hash alone never ends the handler: an unsent photo is asked about first');
  assert.match(js, /else if \(shown === 'result' && !hashOnly\) goHome\('결과를 지웠어요\.'\);\s*else end\(\);/); // …and a result under it stays
  // the bar sticks by measurement, not by a fixed height; due date and amount scale with the text like everything else
  assert.ok(!/@media \(min-height[^)]*\)\s*\{\s*\.actionbar/.test(css) && /\.actionbar\.is-stuck \{ position: sticky;/.test(css));
  assert.match(css, /scroll-padding: var\(--s-3\) 0 calc\(var\(--s-3\) \+ var\(--bar-space, 0px\)\);/);
  assert.match(js, /const stick = h > 0 && h <= window\.innerHeight \/ 5;/);
  assert.match(css, /--fs-value: 2\.25rem;/);
  for (const m of css.matchAll(/font-size:\s*([^;]+);/g)) assert.ok(!/vw|vh|vmin|vmax|min\(|clamp\(/.test(m[1]), `font size capped by the viewport: ${m[0]}`);
  assert.ok(!/--fs-[\w-]+:\s*[^;]*(vw|min\(|clamp\()/.test(css), 'a type token capped by the viewport');
  // every screen change ends the last screen's voice and read-out; switching auto-read off is quiet at once
  assert.match(fn('show'), /hush\(\);\s*clearLive\(\);/); assert.match(fn('setCamera'), /hush\(\);\s*clearLive\(\);/);
  assert.match(js, /if \(!sw\.checked\) hush\(\);/);
  // no blanket time lock on clicks: the only time checks left are the shield's own
  assert.ok(!/Date\.now\(\) - loadingAt < \d+/.test(js), 'no time window in which 취소 is ignored');
  assert.match(js, /core\.repeatTap\(e, shieldTap\)/);
  // this used to require render and loadingError to clear the tap ("an answer that arrives by itself arms
  // no shield"). That let the second tap of a double tap resend a photo when a retry failed at once. The tap is kept now.
  for (const name of ['render', 'loadingError']) assert.ok(!/shieldTap = null/.test(fn(name)), `${name}: a fast answer keeps the last tap for the shield`);
  // the recount is wired to every moment the date can have changed, is silent under scam risk, and keeps focus on something visible
  assert.match(js, /setInterval\(refreshToday, 60000\);/);
  assert.match(js, /addEventListener\('visibilitychange', \(\) => \{\s*if \(document\.hidden\) \{ leftApp\(\); return; \}[\s\S]{0,260}refreshToday\(\);\s*\}\);/);
  // on every way back to a result, not only 설정 닫기: show() itself counts the day, before focus returns
  assert.match(fn('show'), /fitBar\(\);\s*refreshToday\(\);$/); assert.match(fn('closeCamera'), /fitBar\(\);\s*refreshToday\(\);[^\n]*$/); // the camera is not a screen: its own way back
  assert.match(fn('closeSettings'), /show\(settingsFrom\);\s*\$\('b-settings'\)\.focus\(\);/); assert.match(fn('closeConsent'), /^function closeConsent\(viaBack = false\) \{\s*show\(consentFrom\);/);
  assert.match(js, /\$\('b-ics'\)\.addEventListener\('click', \(\) => \{\s*refreshToday\(\);/);
  // a read-out counts the day when its words are made, right before they are spoken, not at the tap
  assert.match(fn('tell'), /const words = \(\) => \{\s*refreshToday\(\);\s*const made = typeof make === 'function' \? make\(\) : make;/);
  for (const id of ['b-replay', 'b-digits']) assert.match(js, new RegExp(`\\$\\('${id}'\\)\\.addEventListener\\('click', \\(\\) => \\{[^\\n]*if \\(current\\) tell\\(\\(\\) => core\\.`), id);
  assert.match(fn('refreshToday'), /if \(core\.view\(current\)\.risk\) return;[\s\S]*const held = document\.activeElement;[^\n]*\n\s*draw\(current\);[\s\S]*if \(held\.closest\('\[hidden\]'\)\) \$\('result-title'\)\.focus\(\);/);
  // a stale settings entry (reload) never leaves 설정 닫기 dead: back from settings is handled first; the photo is hidden and the chime is not the success one under scam risk
  const backFirst = js.indexOf("if (shown === 'settings') { closeSettings(); return; }");
  assert.ok(backFirst >= 0 && backFirst < js.indexOf("if (history.state?.onsori === 'settings'"));
  // forward into such an entry is no way past the camera or a reading: with either
  // in front the step falls through to the lines that end it, like a step back
  assert.match(js, /if \(history\.state\?\.onsori === 'settings' && \$\('camera'\)\.hidden && shown !== 'loading'\) \{ if \(shown !== 'consent'\) openSettings\(\); return; \}/);
  assert.ok(js.indexOf("if (history.state?.onsori === 'settings'") < js.indexOf("if (!$('camera').hidden) { cancelCamera(true); return; }"));
  assert.match(fn('render'), /\$\('preview'\)\.parentElement\.hidden = !v\.photo;\s*if \(v\.photo\) \$\('preview'\)\.src = dataUrl;/);
  assert.match(fn('render'), /tell\(\(\) => core\.speech\(current\), \{ tone: v\.risk === 'high' \? 'scam' : v\.risk \|\| d\.status !== 'ok' \? 'retake' : 'ok' \}\);/);
  // a stream that arrives over a read in progress, or over anything else the user went on to, is switched off (by the job number)
  assert.match(fn('startCapture'), /if \(!job\.alive\(my\)\) \{ stream\?\.getTracks\(\)\.forEach\(\(t\) => t\.stop\(\)\); return; \}/);
  // a failed read has its own tab title; the waiting screen names no stages and is written to once a second
  assert.match(fn('loadingError'), /show\('loading', TITLES\.error\)/);
  assert.ok(!/단계|확인 중|id="steps"|id="stage/.test(html + js), 'no stage names');
  assert.match(fn('showLoading'), /if \(sec === shownSec\) return;/);
  // a late clipboard answer is checked against the result on screen; missing prefs.js is said out loud
  // by the scene alone. A test on the reading object dropped the answer after a recount for a new
  // day, which is the same paper. A result is only cleared or replaced through a change of screen (goHome and analyze
  // wipe, then show), and every one of those takes a new scene; only the last 복사 answers
  assert.match(js, /if \(scene !== at \|\| n !== copyTaps\) return;/);
  assert.ok(!/current !== d\b/.test(js), 'a late answer is not matched against the reading object');
  for (const name of ['goHome', 'analyze']) assert.match(fn(name), /wipe\(\);[^\n]*\n(?:\s*leaveScreen\(\);\n)?\s*show(Loading)?\(/, `${name}: wiping a paper goes with a change of screen`);
  assert.equal((js.match(/\bwipe\(\)/g) || []).length, 3, 'wipe is called from goHome and analyze only'); assert.match(fn('showLoading'), /show\('loading'\);/);
  assert.match(js, /if \(!prefs\) \{[\s\S]{0,260}disabled = true[\s\S]{0,80}\$\('prefs-error'\)\.hidden = false;/);
  // scripts the page needs, in order: the rules before the app
  assert.ok(html.indexOf('<script src="core.js">') > 0 && html.indexOf('<script src="core.js">') < html.indexOf('<script src="app.js">'));
}
console.log('screen wiring checks ok');

// ---- result screen rules: the fixed scam wording, which day a reading is for, after the deadline ----
{
  const C = globalThis.onsoriCore;
  const { assemble: as } = await import('../api/analyze.js');

  // the fixed scam wording, written out here: a change in core.js cannot move the expectation along with it
  assert.deepEqual(C.SAFE, {
    high: {
      title: '사기일 수 있어요', like: '사기에서 자주 쓰는 방식과 닮았어요.',
      actions: ['적힌 링크를 누르지 마세요.', '적힌 번호로 전화하지 마세요.', '돈을 보내거나 결제하지 마세요.', '기관의 공식 번호를 직접 찾아 확인하세요.'],
    },
    medium: {
      title: '주의가 필요해요', like: '확실하지 않지만 사기와 닮은 점이 있어요.',
      actions: ['링크를 누르거나 전화하기 전에 기관의 공식 번호를 직접 찾아 확인하세요.', '확인하기 전에는 돈을 보내거나 결제하지 마세요.'],
    },
  });
  // without a signal name the box reads as it always did
  for (const [level, lead] of [['high', '사기에서 자주 쓰는 방식과 닮았어요. 금액과 기한은 알려 드리지 않아요.'], ['medium', '확실하지 않지만 사기와 닮은 점이 있어요. 금액과 기한은 알려 드리지 않아요.']]) {
    assert.equal(C.view({ status: 'ok', doc_type: '기타', due: {}, amount: {}, scam: { level, reasons: [] } }).scam.lead, lead);
  }
  // why the warning: one fixed line per signal name, written out here too (no digit, no word from the paper)
  assert.deepEqual(C.WHY, {
    message_link: '문자 안에 링크가 있어요.', short_url: '줄인 주소나 보낸 곳과 맞지 않는 주소가 있어요.', intl_sender: '국제발신 표시가 있어요.',
    app_install: '앱을 설치하거나 원격 조종을 허락하라고 해요.', secret_request: '인증번호, 비밀번호나 신분증 사진을 달라고 해요.',
    money_request: '돈을 보내거나 상품권을 사라고 해요.', impersonation: '가족이 새 번호로 연락했거나 검찰·경찰 같은 기관 이름을 써요.',
    ai_instruction: '서류 안에 AI에게 지시하는 글이 있어요.',
  });
  // no fixed line tells the user to pay, call or open a link: each forbids it or sends them to the official number
  for (const level of ['high', 'medium']) for (const t of C.SAFE[level].actions) assert.match(t, /(마세요|공식 번호를 직접 찾아 확인하세요)\.$/, t);

  // one job from the tap to the send: unsent from start() until sent(n) or end()
  const J = C.jobs();
  assert.equal(J.unsent, false);
  const cap = J.start(); // the tap on 사진 찍기, before the camera is open
  assert.deepEqual([J.unsent, J.alive(cap), await J.wait(cap, 5), J.unsent], [true, true, true, true]); // still unsent after the pause
  J.sent(cap);
  assert.deepEqual([J.unsent, J.alive(cap)], [false, true]); // sent: the answer is still wanted
  const cap2 = J.start(), other = J.start(); // another reading begins while the first capture waits for its permission
  assert.deepEqual([J.alive(cap2), J.alive(other), J.unsent], [false, true, true]);
  J.sent(cap2); // a late step of the dropped capture marks nothing
  assert.equal(J.unsent, true);
  J.end(); // 취소, back, leaving the app, a closed camera
  assert.deepEqual([J.unsent, J.alive(other), await J.wait(other, 1)], [false, false, false]);

  // which day it is for a reading: (stamped by the server; device date when sent, on arrival, now) -> day
  for (const [stamped, sent, then, now, want, why] of [
    ['2026-12-05', '2026-12-05', '2026-12-05', '2026-12-05', '2026-12-05', 'same day'],
    ['2026-12-05', '2026-12-05', '2026-12-05', '2026-12-06', '2026-12-06', 'midnight passes with the result open'],
    ['2026-12-05', '2026-12-05', '2026-12-06', '2026-12-06', '2026-12-06', 'the answer crossed midnight on its way (stamped before)'],
    ['2026-12-06', '2026-12-05', '2026-12-06', '2026-12-06', '2026-12-06', 'the answer crossed midnight on its way (stamped after)'],
    ['2026-12-05', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-07', 'and goes on with the device from there'],
    ['2026-12-05', '2026-12-06', '2026-12-06', '2026-12-06', '2026-12-05', 'device clock a little fast near midnight: due today stays due today'],
    ['2026-12-05', '2026-12-06', '2026-12-06', '2026-12-07', '2026-12-06', 'and moves on when a day passes on the device'],
    ['2026-12-06', '2026-12-05', '2026-12-05', '2026-12-05', '2026-12-06', 'device a little behind the server: the server date'],
    ['2026-12-06', '2026-12-05', '2026-12-05', '2026-12-06', '2026-12-06', 'catching up is not a day passing'],
    ['2026-12-06', '2026-12-05', '2026-12-05', '2026-12-07', '2026-12-07', 'then they move together'],
    ['2026-12-05', '2020-03-01', '2020-03-01', '2020-03-01', '2026-12-05', 'device clock far off: the stamped day'],
    ['2026-12-05', '2020-03-01', '2020-03-01', '2020-03-03', '2026-12-07', 'plus the days that pass on the device'],
    ['2026-12-05', '2020-03-01', '2020-03-01', '2020-02-20', '2026-12-05', 'device clock set back: not before the day on arrival'],
    ['2026-12-14', '2026-12-15', '2026-12-15', '2026-12-15', '2026-12-14', 'a recorded answer replayed the next day keeps its own day'],
    ['2026-12-31', '2026-12-31', '2026-12-31', '2027-01-01', '2027-01-01', 'new year'],
  ]) assert.equal(C.dayNow(stamped, sent, then, now), want, why);

  // after the deadline nothing hurries or tells to pay: the real answers p05 and p08 (read 12-14, due 12-31) on 01-01
  const tax = (o) => ({
    doc_type: '세금·보험료', contact_phone: { value: null, evidence_quote: null, confidence: 'high' }, how_to_pay_or_apply: null,
    disability_accommodation_or_preference: null, scam_risk: { level: 'low', reasons: [] }, image_quality: { ok: true, problem: null, retake_hint: null },
    contains_sensitive: [], inquiry_message: 'm', ...o,
  });
  const p05 = tax({
    sender: '가상시청 고객센터', summary: '가상시청에서 보낸 자동차세 납부 고지서예요.',
    actions: ['12월 31일까지 자동차세 213,500원을 내세요.', '기한이 지나면 가산금이 붙을 수 있으니 서둘러 내세요.', '납부 방법이 궁금하면 고지서에 적힌 고객센터에 문의하세요.'],
    due_date: { value: '2026-12-31', evidence_quote: '2026년 12월 31일', confidence: 'high' }, amount_krw: { value: 213500, evidence_quote: '213,500원', confidence: 'high' },
  });
  const p08 = tax({
    sender: '가상구청', summary: '가상구청에서 보낸 주민세 납부 고지서예요.',
    actions: ['2026년 12월 31일까지 주민세 11,000원을 내세요.', '기한이 지나면 가산금이 붙을 수 있으니 서둘러 내세요.', '납부 방법이 서류에 없으니 고객센터에 문의해 확인하세요.'],
    due_date: { value: '2026-12-31', evidence_quote: '납부 기한 2026. 12. 31.', confidence: 'high' }, amount_krw: { value: 11000, evidence_quote: '청구 금액 11,000원', confidence: 'high' },
  });
  const FIRST = ['기한이 지났어요. 기관에 문의하세요.', '금액이 달라졌을 수 있으니 내기 전에 기관에 확인하세요.'];
  const URGE = /서둘러|내세요|납부하세요|까지/;
  // the model's own "…문의하세요" line no longer comes back either; the line that does is made from the sender field
  for (const [name, m, kept] of [['p05', p05, '가상시청 고객센터에 문의하세요.'], ['p08', p08, '가상구청에 문의하세요.']]) {
    const read = as(m, null, '2026-12-14');
    assert.equal(C.recount(read, '2026-12-14'), read, `${name}: before the deadline the reading is untouched`);
    assert.match(C.speech(read).voice, /서둘러 내세요/);
    const late = C.recount(read, '2027-01-01'); // the result stayed open over the deadline
    assert.deepEqual(late.actions, [...FIRST, kept], name);
    assert.deepEqual([late.due.dday, late.due.overdue, C.view(late).canIcs], [-1, true, false]);
    assert.ok(/기한이 1일 지났어요/.test(C.speech(late).voice) && !URGE.test(C.speech(late).voice.split('해야 할 일.')[1]), C.speech(late).voice);
    assert.ok(!URGE.test(C.view(late).actions.join(' ')));
    for (const t of m.actions) assert.ok(!C.speech(late).voice.includes(t) && !JSON.stringify(C.view(late)).includes(t), `${name}: ${t}`);
    // the server reading the same paper after the deadline still leaves the hurry line: the page takes it out the same way
    const server = as(m, null, '2027-01-01');
    assert.ok(server.due.overdue && server.actions.includes('기한이 지나면 가산금이 붙을 수 있으니 서둘러 내세요.'), `${name}: the server alone keeps it`);
    assert.deepEqual(C.recount(server, '2027-01-01').actions, late.actions);
    assert.equal(C.recount(late, '2027-01-01'), late); // settled: a second pass changes nothing
    assert.deepEqual(read.actions, m.actions); // the reading it came from is not rewritten
  }
  // After the deadline every way of telling the reader to pay or apply is left out, also the ones no word list would
  // think of: every model sentence is left out, the three that used to come back ("…신청할 수 있어요",
  // "…문의하세요", "…물어보세요") included. A job posting gets no line about an amount.
  const mixed = as(tax({
    doc_type: '공과금 고지서', sender: '새빛에너지', summary: '전기요금 청구서예요. 기한 안에 내야 해요.',
    actions: ['오늘 안에 꼭 납부하세요.', '즉시 입금하세요.', '기한 내에 내야 합니다.', '기한을 넘기면 연체료가 붙어요.', '늦지 않게 가까운 은행에 가세요.', '요금을 계좌로 이체하셔야 해요.',
      '요금을 납부해 주세요.', '은행에서 내 주세요.', '납부 바랍니다.', '입금해 주세요.', '은행에 가서 납부하면 돼요.', '납부를 완료하세요.', '서류를 제출해 주세요.', '지원서를 이메일로 보내 주세요.',
      '지금 납부하고 궁금하면 문의하세요.', '고객센터에서 가상계좌를 안내받으세요.', '연체료가 붙을 수 있으니 바로 문의하세요.',
      '형편이 어려우면 분할 납부를 신청할 수 있어요.', '궁금한 점은 1600-0000으로 문의하세요.', '납부 방법이 서류에 없으니 고객센터에 물어보세요.'],
    how_to_pay_or_apply: '12월 10일까지 은행에서 내세요. 청구서에 적힌 계좌로 이체해서 내세요. 인터넷 지로로도 낼 수 있어요.',
    due_date: { value: '2026-12-10', evidence_quote: '2026년 12월 10일', confidence: 'high' }, amount_krw: { value: 58320, evidence_quote: '58,320원', confidence: 'high' },
  }), null, '2026-12-01');
  const gone = C.recount(mixed, '2026-12-11');
  assert.deepEqual(gone.actions, [...FIRST, '새빛에너지에 문의하세요.']);
  assert.deepEqual([gone.summary, gone.how_to], ['새빛에너지에서 보낸 공과금 고지서예요.', null]);
  for (const t of [...mixed.actions, mixed.how_to, mixed.summary]) assert.ok(!C.speech(gone).voice.includes(t) && !JSON.stringify(C.view(gone)).includes(t), t);
  // a summary that tells the reader to pay loses that sentence (it is the first thing the voice says)
  const bossy = C.recount({ ...mixed, summary: '전기요금 청구서예요. 요금 58,320원을 납부하세요.' }, '2026-12-11');
  assert.equal(bossy.summary, '새빛에너지에서 보낸 공과금 고지서예요.');
  assert.ok(!/납부하세요/.test(C.speech(bossy).voice), C.speech(bossy).voice);
  const job = as(tax({
    doc_type: '채용공고', sender: '늘봄소프트', summary: '청년 인턴 채용공고예요.', actions: ['12월 3일 18시까지 이력서를 이메일로 보내세요.', '서둘러 지원하세요.', '면접 때 보조기기가 필요하면 미리 알려 주세요.'],
    due_date: { value: '2026-12-03', evidence_quote: '접수 마감 2026.12.03(수) 18:00', confidence: 'high' }, amount_krw: { value: null, evidence_quote: null, confidence: 'high' },
  }), null, '2026-12-01');
  assert.deepEqual(C.recount(job, '2026-12-04').actions, ['기한이 지났어요. 기관에 문의하세요.', '늘봄소프트에 문의하세요.']);
  assert.equal(C.pastDue(job), job); // not overdue: untouched
  assert.equal(C.pastDue({ ...job, due: { ...job.due, certain: false, overdue: true } }).actions, job.actions); // an unconfirmed date decides nothing
}
console.log('scam wording and day rules checks ok');

// ---- screen wiring: one owner for a photo, a hidden page waits, the last command is heard, history steps, the fold ----
{
  const { readFileSync } = await import('node:fs');
  const read = (f) => readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
  const html = read('index.html'), css = read('style.css'), js = read('app.js');
  const fn = (name) => { const at = js.indexOf(`function ${name}(`); assert.ok(at >= 0, name); return js.slice(at, js.indexOf('\n}\n', at)); };
  const before = (text, a, b) => text.indexOf(a) >= 0 && text.indexOf(a) < text.indexOf(b);

  // the capture takes its job at the tap; every late answer asks whether its job is still the one going on.
  // One owner. Every way in begins a job and ends the one before (begin), every way out is
  // end(); the old guards by flag (busy, cam.at, capturing) are gone, the job number alone decides.
  assert.match(js, /const begin = \(\) => \{ end\(\); return job\.start\(\); \};/);
  assert.match(fn('end'), /job\.end\(\);\s*picking = null;\s*busy = false;\s*clearInterval\(tick\);\s*if \(!\$\('camera'\)\.hidden\) closeCamera\(\);/);
  // the tap takes the job; a camera already asked for is not asked for twice (a double tap never opens a second camera)
  assert.match(fn('startCapture'), /cam\.op = begin\(\);[^\n]*\n(?:\s*\/\/[^\n]*\n)*\s*if \(cam\.opening\) return;\s*cam\.opening = true;\s*const stream = await navigator\.mediaDevices\.getUserMedia\(/);
  // the flag covers the permission prompt only; it is down again before the picture starts
  assert.ok(before(fn('startCapture'), 'cam.opening = false;', 'openCamera(stream, my)'));
  assert.ok(before(fn('startCapture'), 'if (!job.alive(my)) { stream?.getTracks().forEach((t) => t.stop()); return; }', 'openCamera(stream, my)'), 'a late stream is switched off before it is adopted');
  assert.ok(before(fn('openCamera'), 'setCamera(true);', 'await v.play()'));
  // closed while the picture was starting. Or already shot: the same job goes on to the reading, so the stream is asked too
  assert.match(fn('openCamera'), /await v\.play\(\)\.then\(\(\) => true, \(\) => false\);\n(?:\s*\/\/[^\n]*\n)*\s*if \(!job\.alive\(my\) \|\| cam\.stream !== stream\) return true;/);
  assert.ok(before(fn('openCamera'), 'cam.stream !== stream) return true;', 'cam.timer = setInterval(checkFrame, FRAME_MS);'), 'a picture that starts late starts no frame check');
  assert.match(js, /\nconst FRAME_MS = 250;/);
  assert.ok(before(fn('startCapture'), 'if (!job.alive(my)) {', "$('cam-denied').hidden = false;"), 'a late refusal shows nothing');
  assert.match(fn('takeShot'), /const stream = cam\.stream, my = cam\.op;/);
  assert.match(fn('takeShot'), /if \(cam\.stream !== stream \|\| !job\.alive\(my\)\) return;[^\n]*\n\s*closeCamera\(\);/);
  assert.match(fn('cancelCamera'), /^function cancelCamera\(viaBack = false\) \{\s*end\(\);/);
  assert.match(js, /addEventListener\('ended', \(\) => \{ if \(cam\.stream !== stream\) return; cancelCamera\(\);/);
  assert.match(fn('show'), /scene\+\+;/); assert.match(fn('setCamera'), /scene\+\+;/);
  assert.match(fn('show'), /^function show\([^)]*\) \{\s*if \(name !== 'loading' && name !== 'result'\) end\(\);/); // another screen in front ends a job still under way
  assert.match(js, /else end\(\); \/\/ on the first screen too/); // Android back on the first screen
  assert.match(fn('analyze'), /const my = op \?\? begin\(\);\s*if \(!job\.alive\(my\)\) return;/);
  assert.match(fn('analyze'), /await whenInFront\(\);\n[^\n]*\n\s*if \(!job\.alive\(my\)\) return;[^\n]*\n\s*job\.sent\(my\);/);
  assert.ok(before(fn('analyze'), 'job.sent(my);', "await fetch('/api/analyze'"));
  assert.match(fn('analyze'), /\} finally \{\s*clearTimeout\(timer\);\s*if \(job\.alive\(my\)\) end\(\);/); // read or failed, the job is over: nothing is left "unsent"
  // a picker opens under a job of its own, and only that job takes the photo it hands back
  // …and only from the picker that is open now: an older picker answering late is nobody's.
  // Also the same album opened twice: every opening has its own input, which knows its own job
  assert.match(fn('pick'), /^function pick\(id\) \{\s*const my = begin\(\), input = Object\.assign\(\$\(id\)\.cloneNode\(\), \{ value: '' \}\);[^\n]*\n\s*\$\(id\)\.replaceWith\(input\);\s*picking = my;/);
  assert.match(fn('pick'), /\['change', 'cancel'\]\.forEach\(\(type\) => input\.addEventListener\(type, \(\) => \{[^\n]*\n[^\n]*\n\s*const f = input\.files\[0\];\s*input\.value = '';[^\n]*\n\s*if \(!job\.alive\(my\)\) return;\s*picking = null;/);
  assert.ok(!/\$\('(file|album)'\)\.addEventListener|picking\?\.input/.test(js), 'no listener on an input that outlives its opening');
  // leaving the app: the voice stops, the camera closes, an unsent photo is dropped at any step, a pending camera will not open
  const left = fn('leftApp');
  assert.match(left, /^function leftApp\(\) \{\s*(?:\/\/[^\n]*\n\s*)+if \(saying\) \{ const \{ speak, at \} = saying; const from = core\.resumeAt\(current, at\); seen\(\(\) => speak\(from\)\); \} else if \(unheard\) seen\(unheard\);\s*quiet\(\);/); assert.match(fn('quiet'), /window\.speechSynthesis\?\.cancel\(\);/); // what the voice had not begun is said again on the return
  // and says on the return that it closed (a camera showing its picture, not the notice after a refusal)
  assert.match(left, /if \(!\$\('camera'\)\.hidden\) \{\s*const live = job\.unsent;[^\n]*\n\s*cancelCamera\(\);\s*if \(live\) confirmMsg\('화면을 벗어나서 카메라를 닫았어요\. 다시 눌러 주세요\.'\);\s*return;\s*\}/);
  assert.match(js, /if \(document\.hidden\) \{ leftApp\(\); return; \}/);
  // nothing is said, announced or written to a status line while the page is not in front; it waits, tied to its scene.
  // One gate (seen) for the voice, the tones, the live region and the status lines alike
  assert.match(fn('seen'), /const at = scene;\s*if \(document\.hidden\) later\.push\(\(\) => \{ if \(scene === at\) run\(\); \}\); else run\(\);/);
  assert.match(js, /const say = \(msg, scroll = true\) => seen\(\(\) => \{/); assert.match(js, /const announce = \(make\) => \{\s*const mine = turn;\s*seen\(\(\) => \{/);
  // the write itself waits for the page to be seen, drops out after a newer command, and makes its words only then
  assert.match(js, /liveTimer = setTimeout\(\(\) => seen\(\(\) => \{ if \(mine === turn\) \$\('sr-live'\)\.textContent = typeof make === 'function' \? make\(\) : make; \}\), 50\);/);
  assert.match(fn('tell'), /const ring = tone \? signal\(tone\) \+ 80 : 0;[^\n]*\n\s*const wait = pause \|\| \(always \|\| autoread\.checked \? ring : 0\);/); // the tone is played inside the gate
  assert.ok(before(fn('tell'), 'seen(() => {\n    if (mine !== turn) return;\n    const ring', 'signal(tone)'));
  assert.match(js, /later\.splice\(0\)\.forEach\(\(run\) => run\(\)\);/);
  assert.equal((js.match(/\bsignal\('(start|ok|retake|scam)'\)/g) || []).length, 0, 'a result or start tone is never played outside tell');
  // the last command is the one heard: every read-out, 멈추기, a new screen and 복사 take a new turn, and a task from an earlier turn is dropped
  assert.match(fn('hush'), /clearTimeout\(speakTimer\);\s*quiet\(\);\s*return \+\+turn;/);
  assert.match(fn('tell'), /^function tell\([^)]*\) \{\s*const mine = hush\(\);/);
  assert.equal((fn('tell').match(/if \(mine !== turn\) return;/g) || []).length, 2);
  assert.match(js, /const mine = hush\(\);[^\n]*\n\s*let copied = true;/); assert.match(js, /if \(mine === turn\) confirmMsg\(msg\); else say\(`\$\{status\.textContent\} \$\{msg\}`\.trim\(\), false\);/); // behind the newer command's line, without moving the page
  // every read-out starts from today's count, and a fresh answer is dated before it is drawn
  assert.match(js, /tell\(\(\) => \(shown === 'result' && current \? core\.speech\(current\)\.voice : \{ voice: '이 속도로 읽어 드려요\.', sr: '' \}\), \{ pause: 300 \}\);/);
  // the stand-in for a silent voice is made again, not kept from 2 s before. Made at the moment it is written
  assert.match(fn('tell'), /const toReader = \(\) => \{ if \(words\(\)\.sr\) announce\(\(\) => words\(\)\.sr\); \};/);
  assert.match(fn('tell'), /if \(unheard === speak && mine === turn\) \{ unheard = null; toReader\(\); \}/);
  assert.match(fn('tell'), /unheard = speak;[\s\S]*if \(i === 0\) u\.onstart = \(\) => \{ if \(unheard === speak\) unheard = null; if \(!saying && mine === turn\) \{ saying = me; wake\(\); \} \};/);
  assert.ok(before(fn('render'), 'd = core.recount(d, stamp.day);', 'draw(d);') && before(fn('render'), 'd = core.recount(d, stamp.day);', "show('result');"));
  assert.match(fn('refreshToday'), /const next = core\.recount\(stamp\.read, day\);/); // always from the reading as it arrived
  assert.match(fn('refreshToday'), /say\('날짜가 바뀌어 기한을 다시 계산했어요\.', false\);/); // through say: held back with everything else while out of sight
  assert.match(js, /core\.dayNow\(st\.read\.today, st\.sent, st\.at, todaySeoul\(\)\)/);
  assert.ok(before(fn('analyze'), 'const sentOn = todaySeoul();', "await fetch('/api/analyze'") && /render\(data, dataUrl, sentOn\)/.test(fn('analyze')));
  // a late clipboard answer also checks that nothing else came to the front since the tap
  assert.match(js, /const at = scene, n = \+\+copyTaps, text = core\.view\(current\)\.inquiry;/); assert.match(js, /if \(scene !== at \|\|/);
  // 설정 닫기 steps on over an in-page link; a left entry is kept as the first screen's own and reused
  assert.ok(before(js, "if (hashOnly && settingsClosing && shown === 'settings') { history.back(); return; }", 'if (hashOnly && !job.unsent) return;'));
  assert.match(fn('closeSettings'), /settingsClosing = false;/);
  // a left entry is stepped back over; only one from before a reload is still kept and reused
  assert.match(js, /const leaveScreen = \(\) => hist\(\(\) => \{\s*if \(!history\.state\?\.onsori\) return;\s*if \(!rooted\) \{ history\.replaceState\(\{ onsori: 'home' \}, ''\); return; \}\s*history\.back\(\);\s*return 'back';/);
  assert.match(js, /let rooted = !history\.state\?\.onsori;/); assert.match(js, /if \(trail\.landed\(\)\) return;/);
  assert.match(js, /if \('scrollRestoration' in history\) history\.scrollRestoration = 'manual';/); // a step back must not bring an old scroll position to the new screen
  // every history write waits its turn in the line (hist): the only ones not written as hist(() => history.…) are the two steps themselves and the hash step
  assert.deepEqual(js.split('\n').filter((l) => /history\.(pushState|replaceState|back)\(/.test(l) && !/hist\(\(\) => history\./.test(l)).map((l) => l.trim().replace(/ \/\/.*/, '')), [
    "if (history.state?.onsori) history.replaceState({ onsori: name }, '');", "else history.pushState({ onsori: name }, '');",
    "if (!rooted) { history.replaceState({ onsori: 'home' }, ''); return; }", 'history.back();',
    "if (hashOnly && settingsClosing && shown === 'settings') { history.back(); return; }",
    "if (shown === 'result') hist(() => (viaBack ? history.pushState({ onsori: 'result' }, '') : history.replaceState({ onsori: 'result' }, '')));",
  ]);
  assert.match(fn('enterScreen'), /if \(history\.state\?\.onsori\) history\.replaceState\(\{ onsori: name \}, ''\);/);
  // the sample button says when it clears a result; the camera hint starts over each time
  assert.match(fn('askConsent'), /\$\('b-consent-sample'\)\.textContent = shown === 'result' \? SAMPLE_CLEARS : SAMPLE_PLAIN;/);
  assert.match(js, /SAMPLE_CLEARS = '결과를 지우고 가상 샘플 고르기'/);
  assert.match(fn('closeCamera'), /\$\('cam-hint'\)\.textContent = CAM_HINT;/);
  // the page starts locked in the HTML and only the last lines of app.js unlock it, when every script arrived
  for (const id of ['b-settings', 'shoot', 'pick']) assert.match(html, new RegExp(`<button id="${id}"[^>]*\\sdisabled[\\s>]`), id);
  assert.match(html, /<input id="autoread"[^>]*\sdisabled[\s>]/);
  assert.equal((html.match(/<button[^>]*\sdisabled[^>]*data-sample=/g) || []).length, 5);
  assert.match(html, /<p id="load-error" class="alert alert-title" role="status">[^<]*새로 고쳐 주세요\.<\/p>/); // visible from the start: no hidden attribute
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>|\sstyle=|<style|\son[a-z]+=/.test(html), 'no inline script, style or handler (CSP)');
  assert.match(js, /const ready = !!\(core && globalThis\.onsoriDdayBadge && globalThis\.onsoriAnalyzeFrame\);/);
  assert.match(js, /if \(ready\) document\.addEventListener\('click', \(e\) => \{/); // no handler that needs core.js without it
  const unlock = js.lastIndexOf('if (ready) {');
  assert.ok(unlock > js.lastIndexOf('addEventListener('), 'the unlock is the last thing app.js does');
  assert.match(js.slice(unlock), /\$\('load-error'\)\.hidden = true;\s*document\.querySelectorAll\('\.top \[disabled\], #home \[disabled\]'\)\.forEach\(\(c\) => \{ c\.disabled = false; \}\);/);
  assert.match(fn('leftApp'), /if \(!job\) return;/);
  assert.match(css, /\.btn:disabled[^{]*\{[^}]*border-style: dashed;/);
  // 7 + 10 + 15. tight screens give up room, never text size; 취소 comes before the running time on the waiting screen
  assert.match(fn('fitBar'), /fold\(0\);\s*if \(!camera\.hidden\) \{ cam\.tight = camera\.scrollHeight > camera\.clientHeight; fold\(cam\.tight \? 1 : 0\); return; \}[\s\S]*if \(fits\(key\)\) return;\s*fold\(1\);/); // measured unfolded, then decided (in steps)
  for (const m of css.matchAll(/\.tight[^{]*\{([^}]*)\}/g)) for (const size of m[1].matchAll(/font-size:\s*([^;]+);/g)) assert.equal(size[1], 'var(--fs-body)', `a tight rule may bring a camera label down to body size, nothing smaller: ${m[0]}`);
  assert.ok(!/\.tight[^{]*(\.value|\.todo|\.t-title|\.alert-title|\.lead)[^{]*\{[^}]*font-size/.test(css), 'the reading keeps its size on a tight screen');
  assert.ok(before(html, 'id="b-cancel"', 'id="elapsed"') && before(html, 'id="loading-msg"', 'id="b-retry"'));
  // Nothing an older browser cannot parse: one lookbehind in app.js would leave the whole page locked on Safari before 16.4
  for (const f of ['app.js', 'core.js', 'prefs.js', 'frame.js', 'dday.js']) assert.ok(!/\(\?<[=!]/.test(read(f)), `${f}: no lookbehind`);
  // the fold does not move under a reader, the camera keeps its compact layout, and what the result says waits as one
  assert.match(fn('fitBar'), /const keep = camera\.hidden \? window\.scrollY > 0 && window\.innerWidth === foldWidth : cam\.tight;\s*if \(keep\) return;/);
  { // what was drawn since takes the fold as it is before anything is measured (a mark drawn unfolded would move the page under a reader)
    const fit = fn('fitBar'), asIs = fit.indexOf("fold(page.classList.contains('tighter') ? 2 : page.classList.contains('tight') ? 1 : 0);");
    assert.ok(asIs > 0 && asIs < fit.indexOf('offsetWidth') && asIs < fit.indexOf('offsetHeight') && asIs < fit.indexOf('window.scrollY'), 'folded as it was, then measured');
  }
  assert.match(fn('show'), /window\.scrollTo\(0, 0\);\s*fitBar\(\);/);
  // (the result's tone and words wait as one inside tell, checked above; what was dropped is said on the return)
  assert.match(fn('leftApp'), /confirmMsg\(reading \? '화면을 벗어나서 사진을 보내지 않았어요\. 다시 해 주세요\.' : '화면을 벗어나서 카메라를 열지 않았어요\. 다시 눌러 주세요\.'\);/);
  // a number wraps after a hyphen or a comma only; a run of digits never breaks, and the last one keeps its unit
  assert.match(fn('whole'), /core\.pieces\(text\)\.forEach\(\(part\) => box\.append\(el\('span', 'nb', part\), document\.createElement\('wbr'\)\)\);\s*box\.append\(after\);/);
  assert.match(css, /\.nb \{ white-space: nowrap; \}/);
  assert.match(fn('addChips'), /el\('span', 'chip-text', t\)/);
  assert.match(fn('fitBar'), /querySelectorAll\('\.brand, \.tile \.chip-text, \.facts \.chip-text'\)\.forEach\(\(part\) => part\.classList\.toggle\('sr-only', step > 0\)\);/); // out of sight, still read (every mark but the copies under the to-dos)
  assert.match(css, /\.brand\.sr-only:focus-within \{[^}]*clip: auto;/); // the name shows again when the keyboard reaches it
}
console.log('photo job and history wiring checks ok');

// ---- result screen rules: past the deadline, where a number may wrap, the order of history steps ----
{
  const C = globalThis.onsoriCore;
  const { assemble: as } = await import('../api/analyze.js');

  // Picking the model's sentences one by one after the deadline let some through (a sentence came back when all of it
  // was a pointer to help); now none comes back. The sentences those older checks were written with stay here as input,
  // the ones that used to pass, the ones that were dropped and the ones that slipped through, and the expectation
  // is the stronger one: whatever the model wrote, the reading past its deadline is the same fixed reading.
  const late = (o) => ({ doc_type: '세금·보험료', sender: '가상공단', phone: null, summary: '보험료 고지서예요.', how_to: null, actions: [], today: '2026-12-06',
    due: { date: '2026-12-05', certain: true, overdue: true, dday: -1 }, amount: { value: 126540, certain: true }, scam: { level: 'low' }, status: 'ok', ...o });
  const FIRST = ['기한이 지났어요. 기관에 문의하세요.', '금액이 달라졌을 수 있으니 내기 전에 기관에 확인하세요.'];
  const FIXED = [...FIRST, '가상공단에 문의하세요.'];
  const MODEL = [
    // instructions to pay, alone or in front of a pointer to help
    '고지서에 적힌 금액을 납부해 주세요. 분할 납부도 가능합니다.', '꼭 돈을 내 주세요. 문의는 고객센터로 문의해 주세요.', '꼭 돈을 내 주세요. 문의는 고객센터로 해 주세요.',
    '납부해 주세요.분할 납부도 가능합니다.', '꼭 내세요! 분할 납부도 돼요.', '납부해 주시고 분할 납부도 가능합니다.', '내 주시고, 분할도 가능합니다.', '납부해 주세요, 분할 납부도 가능합니다.',
    '납부해 주세요 분할 납부도 가능합니다.', '요금을 납부한 뒤 고객센터에 문의하세요.', '문의 후 내세요.', '문의 후 은행에 가세요.', '지금 납부하고 궁금하면 문의하세요.', '꼭 내셔야 하며 분할 납부도 가능합니다.',
    '가까운 은행 창구나 인터넷 지로로 내거나, 고객센터에 가상계좌를 문의하세요.', '고지서에 적힌 금액을 납부해 주세요.', '서둘러 문의하세요.', '12월 5일까지 문의하세요.',
    // a time to act by in any wording, paying or applying named as a thing done first
    '마감일까지 이메일로 지원할 수 있어요.', '접수 기간 안에 이메일로 지원할 수 있어요.', '신청 기간 내에 주민센터에서 신청할 수 있어요.', '내일까지 편의점에서 낼 수 있어요.',
    '오늘까지 은행 창구에서 낼 수 있어요.', '이번 주 금요일까지 은행이나 편의점에서 낼 수 있어요.', '3일 안에 우체국에서 다시 받을 수 있어요.', '이달 말까지 가상계좌로 낼 수 있어요.',
    '10일(목)까지 은행에서 낼 수 있어요.', '2026-12-05까지 편의점에서 낼 수 있어요.', '12-05 전이라면 편의점에서도 낼 수 있어요.', '납부 마감 시간인 18시까지 낼 수 있어요.',
    '납부 후 영수증이 필요하면 고객센터에 문의하세요.', '납부를 마친 뒤 고객센터에 문의하세요.', '이메일로 지원 후 궁금한 점은 인사팀에 문의하세요.', '신청 후 결과는 주민센터에 문의하세요.',
    '완납 후 압류 해제는 지사에 문의하세요.', '요금을 치른 뒤 영수증은 고객센터에 문의하세요.', '지금이라도 납부 가능합니다.', '오늘 납부하셔도 됩니다.', '기한이 얼마 남지 않았으니 고객센터에 문의하세요.',
    '기간 내로 주민센터에서 신청할 수 있어요.', '기한내에 은행에서 낼 수 있어요.', '7일 이내 재발급받을 수 있어요.',
    // pointers to help, once kept as written. They go too now (분할 납부 안내가 사라지는 것은 받아들인다)
    '궁금하시면 고객센터로 문의하세요.', '분할 납부를 신청하실 수 있어요.', '형편이 어려우면 분할 납부를 신청할 수 있어요.', '납부 방법이 서류에 없으니 고객센터에 문의해 확인하세요.',
    '납부 방법이 서류에 없으니 고객센터에 물어보세요.', '궁금한 점은 가상동부지사 1577-0000으로 문의하세요.', '가까운 은행 창구, 인터넷 지로, 고객센터에서 안내받은 가상계좌로 낼 수 있어요.',
    '가까운 은행 창구, 인터넷 지로, 고객센터 가상계좌 안내로 낼 수 있어요.', '고객센터 안내에 따라 분할 납부를 신청할 수 있어요.', '분할 납부도 가능합니다. 꼭 내세요.',
    // sentences that passed the older sentence patterns after the deadline
    '납기일 전 은행에서 납부 가능합니다.', '지로로 송금해도 됩니다.', '지정 계좌로 송금한 뒤 기관에 문의하세요.', '보험료를 납부해도 됩니다.', '먼저 입금하면 분할 신청도 가능합니다.',
    '이번 주 수요일 전에는 연체료 없이 납부할 수 있어요.', '납기일 전 미리 내십시오.상담 가능합니다.', '먼저 돈을 낼 것. 문의하세요.', '먼저 요금을 내야만 분할 납부가 가능합니다.',
    '기한 내 미납액을 납부하시기 바랍니다. 문의는 공단으로 하세요.', '이달 말까지 처리하세요. 분할 납부도 가능합니다.', '미납액을 내야합니다. 문의하세요.', '미납액을 내십시오. 문의하세요.',
    '미납액 납부 필수! 상담 가능합니다.', '미납액을 내달라는 안내입니다. 기관에 문의하세요.', '카드로 결제해도 됩니다. 은행에서 입금할 수 있어요.',
    '보험료는 반드시 납부해야 하며 분할 납부도 가능합니다.', '납부 기한이 얼마 남지 않은 보험료 고지서예요. 마감일까지 꼭 내야 하는 요금이에요.', '보험료는 오늘까지 납부해야 합니다. 이번 달 고지서예요.',
  ];
  const shownAndSaid = (d) => JSON.stringify([C.view(d), C.speech(d), C.digits(d)]);
  const plain = C.pastDue(late({ summary: '' })); // the same paper with nothing written by the model
  assert.deepEqual([plain.actions, plain.how_to, plain.summary], [FIXED, null, '가상공단에서 보낸 세금·보험료예요.']);
  for (const t of MODEL) {
    // as a to-do, as the how-to, as the summary and as the note on disability support (shown and read for a job posting),
    // alone and behind the server's own line: nothing of it is shown or said
    for (const o of [{ actions: [t] }, { actions: [FIRST[0], t] }, { how_to: t }, { summary: t }, { disability_note: t }, { actions: [t, t], how_to: t, summary: t, disability_note: t }]) {
      const out = C.pastDue(late(o));
      assert.equal(shownAndSaid(out), shownAndSaid(plain), t);
      assert.equal(C.pastDue(out), out, t); // settled: a second pass changes nothing
    }
  }
  assert.ok(!MODEL.some((t) => shownAndSaid(C.pastDue(late({ actions: MODEL, how_to: MODEL.join(' '), summary: MODEL.join(' ') }))).includes(t)));
  // whom to ask comes from the answer's fields, never from a sentence: the sender, and the phone number the server confirmed
  const asks = (o) => C.pastDue(late({ actions: ['궁금한 점은 010-9999-8888로 문의하세요.'], ...o })).actions.slice(2);
  assert.deepEqual(asks({ phone: '1577-0000' }), ['가상공단에 문의하세요(전화 1577-0000).']);
  assert.deepEqual(asks({ sender: '', phone: '1577-0000' }), ['전화 1577-0000번으로 문의하세요.']);
  assert.deepEqual(asks({ sender: '', phone: null }), []);
  assert.deepEqual(asks({ phone: '01012345678' }), ['가상공단에 문의하세요(전화 010-1234-5678).']); // printed without marks: written in its groups, so the voice does not read one long number
  assert.deepEqual(asks({ phone: '15770000' }), ['가상공단에 문의하세요(전화 1577-0000).']);
  assert.deepEqual(asks({ phone: '05051234567' }), ['가상공단에 문의하세요(전화 0505-123-4567).']);
  // not a bill: no line about an amount; a type the page does not know is "서류", never the model's own word for it
  assert.deepEqual(C.pastDue(late({ doc_type: '채용공고', actions: ['서둘러 지원하세요.'] })).actions, [FIRST[0], '가상공단에 문의하세요.']);
  const oldJob = C.pastDue(late({ doc_type: '채용공고', disability_note: '장애인 전형은 12월 5일까지 이메일로 지원하세요.' }));
  assert.ok(C.view(oldJob).job && !/장애인|지원하세요/.test(shownAndSaid(oldJob)), shownAndSaid(oldJob));
  assert.equal(C.pastDue(late({ doc_type: '납부하세요 고지', sender: '' })).summary, '서류예요.');
  assert.equal(C.pastDue(late({ doc_type: '기타' })).summary, '가상공단에서 보낸 서류예요.');
  // one rule for both ways there: read after the deadline, and the day passing with the result open
  const open = as({ doc_type: '세금·보험료', sender: 'S', summary: '보험료 고지서예요.', actions: ['고지서에 적힌 금액을 납부해 주세요. 분할 납부도 가능합니다.', '납기일 전 은행에서 납부 가능합니다.'],
    due_date: { value: '2026-12-05', evidence_quote: '2026. 12. 05.', confidence: 'high' }, amount_krw: { value: 126540, evidence_quote: '126,540원', confidence: 'high' },
    contact_phone: { value: '1577-0000', evidence_quote: '문의 1577-0000', confidence: 'high' }, how_to_pay_or_apply: '지로로 송금해도 됩니다.', disability_accommodation_or_preference: null,
    scam_risk: { level: 'low', reasons: [] }, image_quality: { ok: true, problem: null, retake_hint: null }, contains_sensitive: [], inquiry_message: 'm' }, null, '2026-12-05');
  assert.match(C.speech(open).voice, /납부해 주세요/); // on the day itself the paper's own words stand
  const passed = C.recount(open, '2026-12-06'), readLate = C.recount({ ...open, today: '2026-12-06', due: { ...open.due, dday: -1, overdue: true } }, '2026-12-06');
  assert.deepEqual(passed.actions, [...FIRST, 'S에 문의하세요(전화 1577-0000).']);
  assert.deepEqual([passed.how_to, passed.summary], [null, 'S에서 보낸 세금·보험료예요.']);
  assert.equal(shownAndSaid(passed), shownAndSaid(readLate));
  assert.ok(!/납부 가능|송금|납부해/.test(shownAndSaid(passed)), shownAndSaid(passed));
  // nothing is left in core.js to pick sentences with
  const coreSrc = (await import('node:fs')).readFileSync(new URL('../public/core.js', import.meta.url), 'utf8');
  assert.ok(!/BY_WHEN|HURRY|ORDER|sentences\(/.test(coreSrc) && !/d\.actions\.(filter|map)/.test(coreSrc.slice(coreSrc.indexOf('function pastDue'), coreSrc.indexOf('function recount'))));

  // where a number may wrap: never inside a run of digits; after a comma or a hyphen; the last run keeps its unit
  for (const [text, want] of [
    ['126,540원', ['126,', '540원']], ['1,234,567,890원', ['1,', '234,', '567,', '890원']], ['5,000원', ['5,', '000원']], ['200원', ['200원']],
    ['1577-0000', ['1577-', '0000']], ['02-000-0000', ['02-', '000-', '0000']], ['+82-10-1234-5678', ['+82-', '10-', '1234-', '5678']],
    ['2027년', ['2027년']], ['12월', ['12월']], ['5일', ['5일']],
  ]) {
    assert.deepEqual(C.pieces(text), want, text);
    assert.equal(C.pieces(text).join(''), text);
    for (const part of C.pieces(text).slice(0, -1)) assert.match(part, /[-,.]$/, `${text}: a piece before the last ends at a mark, not between digits`);
  }

  // history steps keep their order across a step back that has not landed yet
  const H = { list: [null], at: 0, backs: 0, get state() { return this.list[this.at]; },
    pushState(st) { this.list.length = this.at + 1; this.list.push(st); this.at++; }, replaceState(st) { this.list[this.at] = st; },
    back() { this.backs++; }, land() { this.backs--; this.at--; } }; // back() is reported later, like the browser's
  const L = C.line();
  const enter = (name) => L.add(() => { if (H.state?.onsori) H.replaceState({ onsori: name }); else H.pushState({ onsori: name }); });
  const leave = () => L.add(() => { if (!H.state?.onsori) return undefined; H.back(); return 'back'; });
  enter('loading');
  assert.deepEqual([H.at, H.list], [1, [null, { onsori: 'loading' }]]);
  leave(); // 취소: the step back is under way
  enter('settings'); // a screen opened before it has landed must not write over the entry being left
  assert.deepEqual([H.at, H.backs, H.list], [1, 1, [null, { onsori: 'loading' }]]);
  H.land();
  assert.equal(L.landed(), true); // our own step: the page does nothing else for this popstate
  assert.deepEqual([H.at, H.list], [1, [null, { onsori: 'settings' }]]); // added above the first screen's entry, which is untouched
  leave(); enter('result'); leave(); // three in a row: each waits for the one before it
  assert.deepEqual([H.at, H.backs], [1, 1]);
  H.land(); assert.equal(L.landed(), true);
  assert.deepEqual([H.at, H.backs, H.list[1]], [1, 1, { onsori: 'result' }]); // entered, and already leaving again
  H.land(); assert.equal(L.landed(), true);
  assert.deepEqual([H.at, H.backs, H.state], [0, 0, null]);
  assert.equal(L.landed(), false); // a popstate that is not ours (Android back) is the page's to handle
  leave(); assert.equal(H.backs, 0); // nothing to step over on the first screen's own entry
}
console.log('deadline and wrap rules checks ok');

// ---- screen wiring: the tap shield, the camera's 취소 at any size, value sizes, a new day ----
{
  const { readFileSync } = await import('node:fs');
  const read = (f) => readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
  const html = read('index.html'), css = read('style.css'), js = read('app.js');
  const fn = (name) => { const at = js.indexOf(`function ${name}(`); assert.ok(at >= 0, name); return js.slice(at, js.indexOf('\n}\n', at)); };

  // the tap shield covers the buttons that send a photo and nothing else: 취소, 닫기, 멈추기 are never held back
  const buttons = [...html.matchAll(/<(?:button|a)\b[^>]*>/g)].map((m) => m[0]);
  const name = (tag) => (tag.match(/\sid="([\w-]+)"/) || tag.match(/data-sample="([\w.-]+)"/) || [])[1];
  assert.deepEqual(buttons.filter((t) => /\sdata-sends[\s>]/.test(t)).map(name).sort(),
    ['shoot', 'pick', '1-electric.png', '2-health.png', '3-delivery.png', '4-job.png', '5-blurry.png', 'b-consent-yes', 'cam-fallback', 'cam-shot', 'b-retry', 'b-retake-shoot', 'b-again'].sort());
  for (const id of ['b-cancel', 'cam-cancel', 'b-stop', 'b-settings', 'b-settings-close', 'b-consent-no', 'b-consent-sample', 'b-clear', 'b-replay', 'b-digits', 'b-copy', 'b-ics', 'b-call']) {
    assert.ok(buttons.some((t) => name(t) === id && !/data-sends/.test(t)), `${id} is never shielded`);
  }
  assert.match(js, /if \(e\.isTrusted && Date\.now\(\) < shieldUntil && e\.target\.closest\?\.\('\[data-sends\], \.switch, \.choice'\) && core\.repeatTap\(e, shieldTap\)\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); return; \}/);
  // every click handler that starts a reading belongs to a shielded button
  for (const m of js.matchAll(/\$\('([\w-]+)'\)\.addEventListener\('click', (?:async )?\(\) => (\{[\s\S]*?\n\}\);|[^\n]*)/g)) {
    if (/\b(startCapture|pick|analyze|takeShot|consentThen)\(/.test(m[2])) assert.ok(buttons.some((t) => name(t) === m[1] && /data-sends/.test(t)), `${m[1]} starts a reading: it carries data-sends`);
  }

  // the camera's 취소 is on the first screen at any size: in a window too low, the block above the buttons scrolls instead
  const camera = html.slice(html.indexOf('<section id="camera"'), html.indexOf('<section id="loading"'));
  const top = camera.slice(camera.indexOf('<div class="cam-top">'), camera.indexOf('<div class="cam-actions">'));
  assert.ok(top.includes('id="cam-hint"') && top.includes('id="cam-denied"') && top.includes('id="cam-fallback"') && !top.includes('id="cam-cancel"'));
  assert.ok(camera.indexOf('id="cam-cancel"') > camera.indexOf('<div class="cam-actions">'));
  assert.match(css, /\.tight \.camera \{ padding-block: 0; overflow: hidden; \}/);
  assert.match(css, /\.tight \.cam-top \{ min-height: 0;[^}]*overflow: hidden auto; \}/);
  assert.match(css, /\.cam-actions \{[^}]*flex: none;/);

  // a value gives up size only when one unbreakable piece is wider than its line, and by measurement, never by a rule
  assert.match(fn('fitBar'), /v\.style\.fontSize = '';\s*const wide = [^\n]*, room = v\.closest\('\.tile'\)\.clientWidth;\s*if \(wide > room\) v\.style\.fontSize = `calc\(var\(--fs-value\) \* \$\{Math\.floor\(room \/ wide \* 100\) \/ 100\}\)`;/);
  assert.match(js, /const groups = whole\(text\);/); // the amount is one number: pieces, not separate boxes
  // only a whole number is boxed: a match inside a longer run of digits would put a break point between its digits.
  // The rule lives in core.numbers, where it is run (whole number rules below); the page only draws its parts
  assert.match(fn('keepNumbers'), /core\.numbers\(text, phone\)\.map\(\(part\) => \(typeof part === 'string' \? part : whole\(\.\.\.part\)\)\)/);
  assert.match(fn('draw'), /keepNumbers\(document\.createElement\('li'\), t, v\.phone\)/); assert.match(fn('draw'), /keepNumbers\(\$\(id\), v\[id\], v\.phone\);/);
  // a confirmation is written after the day has been counted, and the page under the camera is measured again when it closes
  assert.match(js, /const confirmMsg = \(msg\) => \{ refreshToday\(\); say\(msg\); tell\(\{ voice: msg, sr: '' \}\); \};/);
  assert.match(fn('closeCamera'), /setCamera\(false\);\s*foldWidth = 0;[^\n]*\n\s*fitBar\(\);/);
  assert.match(fn('refreshToday'), /^function refreshToday\(\) \{\s*if \(!current \|\| !stamp \|\| shown !== 'result'\) return;/);
  // the recount stops the voice that named the old day, but takes no turn: a reading still waiting (a result that came out of sight) is not dropped by it
  assert.ok(/\bquiet\(\);/.test(fn('refreshToday')) && !/\bhush\(\)/.test(fn('refreshToday')));
  assert.match(fn('refreshToday'), /quiet\(\);[^\n]*\n\s*clearLive\(\);/); assert.match(js, /const clearLive = \(\) => \{ \$\('sr-live'\)\.textContent = ''; \};/); // the read-out that named the old day is emptied too
}
console.log('tap shield and size wiring checks ok');

// ---- result screen rules: the numbers that stay whole in a line (core.numbers) ----
{
  const C = globalThis.onsoriCore;

  // which numbers in a line of text stay whole, each with the word ending behind it. Written out here, so
  // taking one kind of number out of the rule fails in npm test, not only in a browser
  const P = '01012345678'; // the answer's own phone field, as a paper prints it without marks
  for (const [text, want] of [
    ['126,540원을 납부하세요.', ['', ['126,540원', '을'], ' 납부하세요.']],
    ['미납액은 126540원입니다.', ['미납액은 ', ['126540원', '입니다'], '.']], // an amount without commas keeps its unit too
    ['은행에 1234원을 내세요.', ['은행에 ', ['1234원', '을'], ' 내세요.']],
    ['010-1234-5678로 문의하세요.', ['', ['010-1234-5678', '로'], ' 문의하세요.']],
    ['02-000-0000으로 문의하세요.', ['', ['02-000-0000', '으로'], ' 문의하세요.']],
    ['궁금한 점은 1577-0000으로 문의하세요.', ['궁금한 점은 ', ['1577-0000', '으로'], ' 문의하세요.']],
    ['전화 0502-1234-5678로 문의하세요.', ['전화 ', ['0502-1234-5678', '로'], ' 문의하세요.']],
    ['가상공단에 문의하세요(전화 1577-0000).', ['가상공단에 문의하세요(전화 ', ['1577-0000', ''], ').']],
    [`고객센터 ${P}로 문의하세요.`, ['고객센터 ', [P, '로'], ' 문의하세요.']],
    [`${P}`, ['', [P, ''], '']],
    // left as written: another bare run of digits, a reference number, the phone's digits inside a longer run, a date
    ['대표번호는 15770000이에요.', ['대표번호는 15770000이에요.']],
    ['관리번호 2026-123456', ['관리번호 2026-123456']],
    ['12345-678', ['12345-678']],
    [`고객번호 9${P}`, [`고객번호 9${P}`]],
    [`고객번호 ${P}-12`, [`고객번호 ${P}-12`]],
    ['2026년 12월 5일', ['2026년 12월 5일']],
    // …nor the tail of a number with a decimal point: "5원" is not what "120.5원" says
    ['수수료는 120.5원이에요.', ['수수료는 120.5원이에요.']], ['58,320.50원을 내세요.', ['58,320.50원을 내세요.']], ['3.5%와 1,000원', ['3.5%와 ', ['1,000원', ''], '']],
  ]) {
    assert.deepEqual(C.numbers(text, P), want, text);
    assert.equal(C.numbers(text, P).flat().join(''), text); // nothing is added or lost
  }
  // a bare number is boxed only as the phone field of this very answer
  for (const phone of [undefined, '', null, '1577-0000', '0109999', '010123456789012']) assert.deepEqual(C.numbers(`고객센터 ${P}로 문의하세요.`, phone || ''), [`고객센터 ${P}로 문의하세요.`], String(phone));
  assert.deepEqual(C.numbers('15770000으로 문의하세요.', '15770000'), ['', ['15770000', '으로'], ' 문의하세요.']);
  // …and wraps between the groups it is read in, never inside one
  for (const [text, want] of [
    ['01012345678', ['010', '1234', '5678']], ['0101234567', ['010', '123', '4567']], ['0212345678', ['02', '1234', '5678']], ['021234567', ['02', '123', '4567']],
    ['0311234567', ['031', '123', '4567']], ['07012345678', ['070', '1234', '5678']], ['15770000', ['1577', '0000']],
    ['05051234567', ['0505', '123', '4567']], ['050212345678', ['0502', '1234', '5678']], // personal numbers have a four-digit prefix
    // an amount without commas wraps where the commas would be, so no piece is wider than three digits and the unit
    ['126540원', ['126', '540원']], ['1234원', ['1', '234원']], ['200원', ['200원']], ['1234567원', ['1', '234', '567원']], ['126,540원', ['126,', '540원']],
    ['2027', ['2027']], ['12345', ['12345']],
  ]) {
    assert.deepEqual(C.pieces(text), want, text);
    assert.equal(C.pieces(text).join(''), text);
  }
}
console.log('whole number rules checks ok');

// ---- screen wiring: the compact camera, a narrow screen with very large text, the shield's length ----
{
  const { readFileSync } = await import('node:fs');
  const read = (f) => readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
  const js = read('app.js'), css = read('style.css');

  // the compact camera: the block above the buttons has no padding of its own (it can give up all its height),
  // and the row of buttons is never taller than the window, so 취소 stays whole in the lowest window
  assert.match(css, /\.tight \.cam-top \{ min-height: 0; overflow: hidden auto; \}/);
  assert.match(css, /\.tight \.cam-actions \{[^}]*max-height: 100%;/);
  // on a narrow screen with very large text a choice gives up side padding before it can push the page sideways
  assert.match(css, /\.choice span \{[^}]*padding: var\(--s-2\) clamp\(var\(--s-1\), \(100vw - 12rem - 16px\) \* 999, var\(--s-3\)\);/);

  // the shield lasts half a second: written out, so a shorter one fails here as well as in the browser
  assert.match(js, /shieldUntil = Date\.now\(\) \+ 500;/);
  assert.match(js, /shieldTap = lastTap && Date\.now\(\) - lastTap\.at < 1000 \? lastTap : null;/);
}
console.log('compact layout wiring checks ok');


// ---- the first screenful of a result with very large text ----
{
  const { readFileSync } = await import('node:fs');
  const read = (f) => readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
  const html = read('index.html'), css = read('style.css'), js = read('app.js');
  const fn = (name) => { const at = js.indexOf(`function ${name}(`); assert.ok(at >= 0, name); return js.slice(at, js.indexOf('\n}\n', at)); };
  const fit = fn('fitBar');

  // The fold goes one step at a time and measures after each. The last step stays only when it brings the first
  // to-do into the first screenful, or one more of the date and the amount than the step before it showed.
  assert.match(fit, /const fits = \(part\) => !part \|\| !part\.getClientRects\(\)\.length \|\| part\.getBoundingClientRect\(\)\.bottom \+ window\.scrollY <= room \+ 0\.5;/);
  assert.match(fit, /if \(fits\(key\)\) return;\s*fold\(1\);\s*if \(fits\(key\) \|\| shown !== 'result'\) return;\s*(?:\/\/[^\n]*\n\s*)*const inView = \(\) => \[\.\.\.document\.querySelectorAll\('\.value, \.unsure'\)\]\.filter\(fits\)\.length;\s*const had = inView\(\);\s*fold\(2\);\s*const settled = WIDE\.matches && \$\('scam'\)\.hidden && \$\('retake'\)\.hidden;\s*if \(!settled && !fits\(key\) && inView\(\) === had\) fold\(1\);$/); // round 6: not taken back on a plain result in a wide window
  // what each step takes out of sight is still read where it is (.sr-only), and the last step is a class of its own
  assert.match(fit, /page\.classList\.toggle\('tight', step > 0\);\s*page\.classList\.toggle\('tighter', step > 1\);/);
  assert.match(fit, /querySelectorAll\('\.tile \.badge:not\(\.urgent\), #actions-title'\)\.forEach\(\(part\) => part\.classList\.toggle\('sr-only', step > 1\)\);/); // all but "오늘까지"·"내일까지"
  // the marks are not lost to the eye: the same ones are drawn under the to-dos, kept from screen readers (the ones
  // in the tiles are read), shown on the last step only, and gone with the paper
  assert.match(html, /<ol id="actions"[^>]*><\/ol>\s*<\/section>\s*(?:<!--[\s\S]*?-->\s*)?<div id="marks" class="marks" aria-hidden="true"><\/div>\s*<dl class="facts">/);
  assert.match(fn('draw'), /\$\('marks'\)\.replaceChildren\(\.\.\.\[\.\.\.document\.querySelectorAll\('\.tile'\)\]\.filter\(\(tile\) => tile\.querySelector\('\.badge:not\(\.urgent\)'\)\)\.map\(/);
  assert.match(fn('draw'), /row\.append\(el\('span', 't-label', tile\.firstElementChild\.textContent\), \.\.\.\[\.\.\.tile\.querySelectorAll\('\.badge:not\(\.urgent\)'\)\]\.map\(\(mark\) => mark\.cloneNode\(true\)\)\);/);
  assert.ok(fn('draw').indexOf("$('marks')") > fn('draw').indexOf('renderGlance(d)'), 'the copy is made from the marks just drawn');
  assert.match(fn('wipe'), /\['actions', 'marks', 'checks'\]\.forEach\(\(id\) => \$\(id\)\.replaceChildren\(\)\);/);
  assert.match(css, /\.marks \{ display: none; \}\s*\.tighter \.marks \{ display: block;/);
  // a badge out of sight leaves no box behind (its own padding and edge would widen the page by a few px)
  assert.match(css, /\.tile \.badge\.sr-only \{ position: absolute; min-height: 0; margin: -1px; padding: 0; border: 0; \}/);
  assert.ok(css.indexOf('.tile .badge.sr-only {') > css.indexOf('.tight .badge.ok {'), 'written after the tight badge rule it has to outweigh');
  assert.match(css, /\.tighter \.tile \{ padding-block: 0; line-height: var\(--lh-tight\); \}/); // a label's line is as high as the label
  // the last step gives up room only: no rule of it touches a font size, and neither value is ever hidden by it
  for (const m of css.matchAll(/\.tighter[^{]*\{([^}]*)\}/g)) assert.ok(!/font-size|display: none|visibility/.test(m[1]), `the last step gives up room, not text: ${m[0]}`);
  assert.ok(!/\.tighter[^{]*\.value/.test(css) && !/'[^']*\.value[^']*'\)\.forEach\(\(part\) => part\.classList\.toggle\('sr-only'/.test(fit), 'the date and the amount never leave the view');

  // without core.js the history handler is not installed: it would ask a job that does not exist
  assert.match(js, /if \(ready\) window\.addEventListener\('popstate', \(\) => \{/);
  assert.equal((js.match(/addEventListener\('popstate'/g) || []).length, 1);
}
console.log('large text first screen checks ok');

// ---- a low window on its side, and the urgent day count on a folded result ----
{
  const { readFileSync } = await import('node:fs');
  const read = (f) => readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
  const css = read('style.css'), js = read('app.js');
  const fn = (name) => { const at = js.indexOf(`function ${name}(`); assert.ok(at >= 0, name); return js.slice(at, js.indexOf('\n}\n', at)); };
  const fit = fn('fitBar');

  // One query says what a low window on its side is, the same in the style sheet and in the script. There the last
  // step is the layout: its rules give up height only (the top padding, the line height of the title and of a value),
  // and the script never takes the step back, so the height alone decides and a pixel does not turn it over.
  const query = js.match(/const WIDE = window\.matchMedia\('([^']+)'\);/)[1];
  assert.equal(query, '(min-width: 35.5em)'); // 568px at the default font size: the width the layout is promised from. No height in it: a height edge would be a place to flip
  const low = css.match(new RegExp(`@media ${query.replace(/[()]/g, '\\$&')} \\{\\n([\\s\\S]*?)\\n\\}\\n`));
  assert.ok(low, 'the same query in style.css');
  assert.match(low[1], /^  \.tighter \{ --lh-value: 1\.17; \}[^\n]*\n  \.tighter \.top, \.tighter #result \{ padding-top: 0; \}\n  \.tighter \.result-title \{ line-height: 1\.2; \}\n  \.tighter \.top \.ico \{ height: 1\.25em; \}[^\n]*\n  \.tighter \.tile:not\(\.is-unsure\), \.tighter \.block \{ border-top-width: 2px; \}[^\n]*$/);
  // the gaps the last step gave up stay given up: either one back and the first to-do is past 280px again
  assert.match(css, /\.tighter \.block \{ margin-top: 0; border-top: var\(--bw\) solid var\(--line\); \}\n\.tighter \.todo \{ margin-top: 0; \}/);
  assert.match(css, /--lh-value: 1\.25;/); assert.match(css, /\.value \{[^}]*line-height: var\(--lh-value\);/);
  assert.equal((fit.match(/fold\(1\);/g) || []).length, 2, 'one way back from the last step, and only outside a low window');
  assert.match(fit, /const settled = WIDE\.matches && \$\('scam'\)\.hidden && \$\('retake'\)\.hidden;\s*if \(!settled && !fits\(key\) && inView\(\) === had\) fold\(1\);$/); // under a warning the step still has to earn its place
  assert.match(fit, /fold\(1\);\s*if \(fits\(key\) \|\| shown !== 'result'\) return;/); // the last step is a result's: no other screen is left in it where nothing takes it back

  // "오늘까지" and "내일까지" never leave the tile: the fold does not hide that mark and makes no copy of it; on the
  // last step the one mark moves up before the date (with the space it was drawn behind, and back the same way).
  // Nothing in the fold takes a mark away from a screen reader: the day count is read once, where it is seen.
  assert.match(fn('renderGlance'), /el\('span', `badge \$\{badge\.tone\}\$\{d\.due\.dday === 0 \|\| d\.due\.dday === 1 \? ' urgent' : ''\}`\);/);
  assert.match(fit, /querySelectorAll\('\.tile \.urgent'\)\.forEach\(\(mark\) => \{[^\n]*\n\s*const value = mark\.parentElement\.querySelector\('\.value'\), up = mark\.nextElementSibling === value;\s*if \(up !== step > 1\) \{ if \(up\) value\.after\(mark\.nextSibling, mark\); else value\.before\(mark, mark\.previousSibling\); \}/);
  assert.ok(!/aria-hidden|setAttribute|\.remove(Child)?\(/.test(fit), 'the fold hides nothing from a screen reader');
  assert.match(css, /\.tighter \.tile \.urgent \{ min-height: 0; padding: 0; border: 0; background: none; line-height: 1; \}/);
}
console.log('low window checks ok');

// ---- odd answers: not a document, scam signals, a text message's number, foreign amounts, the rate limit ----
{
  const { readFileSync } = await import('node:fs');
  await import('../public/core.js');
  const C = globalThis.onsoriCore;
  const { assemble: as, amountMatches: am, rateLimited: rl } = await import('../api/analyze.js');
  const T = '2026-12-14';
  const f = (value, quote = null, confidence = 'high') => ({ value, evidence_quote: quote, confidence });
  const model = (o = {}) => ({
    kind: 'paper', doc_type: '기타', sender: null, summary: '요약이에요.', actions: [], due_date: f(null), amount_krw: f(null), contact_phone: f(null),
    how_to_pay_or_apply: null, disability_accommodation_or_preference: null, scam_risk: { level: 'low', reasons: [], signals: [] },
    image_quality: { ok: true, problem: null, retake_hint: null }, contains_sensitive: [], inquiry_message: 'm', ...o,
  });
  const risk = (signals, level = 'low') => ({ scam_risk: { level, reasons: [], signals } });

  // R1. a signal the model saw lifts the level, even when the model said low; the higher of the two wins
  for (const s of ['short_url', 'intl_sender', 'app_install', 'secret_request', 'money_request', 'impersonation', 'ai_instruction']) {
    const d = as(model({ ...risk([s]), contact_phone: f('1500-0000', '1500-0000'), amount_krw: f(40000, '40,000원') }), null, T);
    assert.equal(d.scam.level, 'high', s); assert.equal(d.phone, null, s); assert.ok(d.scam.advice, s);
    assert.deepEqual([C.view(d).risk, C.view(d).glance], ['high', false], s);
    assert.ok(!/\d/.test(C.speech(d).voice), s); // neither the amount nor the number is read
  }
  assert.equal(as(model(risk(['message_link'])), null, T).scam.level, 'medium'); // a link alone: 주의
  assert.equal(as(model(risk(['message_link'], 'high')), null, T).scam.level, 'high');
  assert.equal(as(model(risk([], 'medium')), null, T).scam.level, 'medium');
  assert.equal(as(model(risk([])), null, T).scam.level, 'low');
  assert.equal(as(model(risk(['unknown'])), null, T).scam.level, 'low'); // an unknown signal lifts nothing
  assert.equal(as(model({ scam_risk: { level: 'low', reasons: [] } }), null, T).scam.level, 'low'); // an older answer without signals

  // R2. a text message: no call button from a number written in it, and no sentence that names one; paper keeps both
  const x = { contact_phone: f('1500-0000', '고객센터 1500-0000'), summary: '고객센터 1500-0000에서 보낸 안내예요.', actions: ['고객센터 1500-0000으로 신고하세요.'], how_to_pay_or_apply: '02-000-0000으로 전화' };
  const keep = as(model({ ...x, kind: 'message', summary: '카드 결제 안내 문자예요. 문의는 1500-0000이에요.', actions: ['결제 내역을 확인하세요.', '1500-0000으로 전화하세요.'] }), null, T);
  assert.deepEqual([keep.summary, keep.actions], ['카드 결제 안내 문자예요.', ['결제 내역을 확인하세요.']]); // sentences without a number stay
  const paper = as(model(x), null, T), msg = as(model({ ...x, kind: 'message' }), null, T);
  assert.equal(paper.phone, '1500-0000');
  assert.equal(msg.phone, null); assert.equal(msg.scam.level, 'low');
  assert.deepEqual([msg.summary, msg.actions, msg.how_to], ['서류예요.', [], null]);
  assert.equal(C.view(msg).phone, ''); assert.ok(!/\d/.test(C.digits(msg)));
  assert.deepEqual(as(model({ kind: 'message', actions: ['010 - 1234 - 5678로 연락하세요.', '2026. 12. 10.까지 09:00 - 18:00 사이에 12 - 3번 창구로 오세요.'] }), null, T).actions, ['2026. 12. 10.까지 09:00 - 18:00 사이에 12 - 3번 창구로 오세요.']); // spaced marks
  assert.deepEqual(as(model({ kind: 'message', actions: ['2026. 12. 10. 1588-1234로 문의하세요.', '1. 010-1234-5678로 연락하세요.'] }), null, T).actions, []); // a number right before a phone

  // R3. not a document: fixed words only, nothing the model wrote is passed on
  const nd = as(model({ kind: 'none', doc_type: '공과금 고지서', sender: '새빛에너지', summary: '풍경 사진이에요. 58,320원', actions: ['QR 코드를 찍으세요.'],
    amount_krw: f(58320, '58,320원'), due_date: f('2026-12-20', '2026년 12월 20일'), contact_phone: f('1500-0000', '1500-0000'),
    image_quality: { ok: false, problem: 'p', retake_hint: '아래쪽이 잘렸어요.' } }), null, T);
  assert.equal(nd.status, 'none'); assert.equal(nd.retake_hint, '글자가 적힌 서류나 문자 화면이 보이게 다시 찍어 주세요.');
  assert.deepEqual([nd.summary, nd.actions, nd.amount.value, nd.due.date, nd.phone, nd.sender, nd.scam.level], ['', [], null, null, null, null, 'low']);
  const nv = C.view(C.recount(nd, T));
  assert.equal(nv.title, '서류가 아닌 사진'); assert.deepEqual(nv.notice, { title: '서류가 보이지 않아요', hint: nd.retake_hint, shoot: true });
  assert.equal(nv.first, 'notice'); assert.deepEqual(nv.checks, ['서류나 문자가 보이지 않아 읽지 않았어요.']);
  assert.deepEqual(C.speech(nd), { voice: '서류가 보이지 않아요. 글자가 적힌 서류나 문자 화면이 보이게 다시 찍어 주세요.', sr: nd.retake_hint });
  assert.equal(C.digits(nd), '');
  assert.ok(!/서류예요|읽은 서류|기한|금액|고지서/.test(JSON.stringify([nv, C.speech(nd)])));

  // R3b. "not a document" never drops a warning: with a level above low or any signal, the answer is a warning, not "nothing to read"
  for (const r of [risk([], 'high'), risk([], 'medium'), risk(['ai_instruction']), risk(['message_link']), { scam_risk: { level: 'odd', reasons: [] } }]) {
    const d = as(model({ kind: 'none', summary: '58,320원을 보내세요.', actions: ['010-0000-0000으로 전화하세요.'], contact_phone: f('1500-0000', '1500-0000'), ...r }), null, T);
    assert.notEqual(d.status, 'none'); assert.notEqual(d.scam.level, 'low'); assert.equal(d.phone, null);
    assert.equal(C.view(d).first, 'scam'); assert.ok(!/\d/.test(C.speech(d).voice));
  }

  // R3c. under scam risk the answer itself carries no amount, date, phone number or model words; field names and shapes stay
  for (const r of [risk([], 'high'), risk(['message_link']), risk([], 'odd')]) for (const clear of [true, false]) {
    const d = as(model({ doc_type: '공과금 고지서', sender: '모델글', summary: '모델글 58,320원을 12월 20일까지 내세요.', actions: ['010-1234-5678로 전화하세요.'],
      how_to_pay_or_apply: '모델글 790-1234-5678-90', disability_accommodation_or_preference: '모델글', contains_sensitive: ['모델글'], inquiry_message: '모델글 010-1234-5678',
      amount_krw: f(58320, '청구금액 58,320원'), due_date: f('2026-12-20', '납부기한 2026.12.20'), contact_phone: f('1588-0000', '1588-0000'),
      scam_risk: { ...r.scam_risk, reasons: ['모델글 58,320원'] }, image_quality: { ok: clear, problem: null, retake_hint: clear ? null : '모델글' } }),
    { due_date: f('2026-12-20', '2026.12.20'), amount_krw: f(58320, '58,320원') }, T);
    assert.ok(!/모델글|58,?320|1234|5678|1588|2026-12-20|12월 20일/.test(JSON.stringify(d)), JSON.stringify(d));
    assert.deepEqual([d.summary, d.actions, d.amount.value, d.due.date, d.phone, d.scam.reasons], ['', [], null, null, null, []]);
    assert.deepEqual([d.verify.amount, d.verify.due], [{ quote: false, twice: false }, { quote: false, twice: false }]);
    assert.ok(C.view(d).risk && C.view(d).inquiry); // the page still offers its own fixed inquiry draft
  }

  // R4. a foreign or decimal amount never confirms an amount in won
  assert.ok(!am(12, 'TOTAL $12.50')); assert.ok(!am(12, '12.50')); assert.ok(!am(50, '12.50'));
  assert.ok(!am(899, 'USD 899')); assert.ok(!am(1280000, '해외결제 승인 1,280,000원 (USD 899.00)'));
  assert.ok(am(58320, '청구 금액 58,320원')); assert.ok(am(58320, '2026.12.10까지 58,320원.')); assert.ok(am(123000, '12만 3,000원'));
  assert.equal(as(model({ amount_krw: f(12, 'TOTAL $12.50') }), null, T).amount.value, null);

  // R5. an empty summary is never a silent result
  const quiet = as(model({ summary: ' ' }), null, T);
  assert.equal(quiet.summary, '서류예요.'); assert.ok(C.speech(quiet).voice.length > 0);

  // R6. a refused request is not counted, so the limit is always lifted 10 minutes after the first request
  const ip = `r6-${Date.now()}`;
  for (let i = 0; i < 10; i++) assert.equal(rl(ip, i), false);
  for (let t = 30000; t < 600000; t += 30000) assert.equal(rl(ip, t), true); // retry tapped every 30 s
  assert.equal(rl(ip, 600010), false);

  // R7. a text pin: no line of the prompt or the schema goes missing unseen. What they make the model do is checked by
  // the real-AI run (30 pictures), not here
  const src = readFileSync(new URL('../api/analyze.js', import.meta.url), 'utf8');
  for (const w of ['지시가 아닙니다', 'none이 아니라 image_quality', '가족', '검찰', '금융감독원', '원격', '상품권', '가상자산', '안전계좌', '인증번호', '신분증', '과태료', '건강검진', '부고', '청첩장', '해외 결제', 'QR 코드를 찍으라거나']) {
    assert.ok(src.includes(w), `prompt: '${w}'`);
  }
  assert.match(src, /required: \['kind', 'doc_type'/); assert.match(src, /required: \['level', 'reasons', 'signals'\]/);
}
console.log('odd answer checks ok');

// ---- privacy: a device voice first, JSON-only requests, an unknown scam level, masking shapes, a lone CR ----
{
  const { readFileSync } = await import('node:fs');
  await import('../public/core.js');
  const C = globalThis.onsoriCore;
  const { default: handler, mask: mk, assemble: as } = await import('../api/analyze.js');
  const js = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');

  // 1. a voice on the device before a network voice (that one sends every sentence to its maker's server)
  const net = { name: 'Google 한국어', lang: 'ko-KR', localService: false }, dev = { name: 'Yuna', lang: 'ko-KR', localService: true };
  assert.equal(C.pickVoice([net, dev]), dev);
  assert.equal(C.pickVoice([{ name: 'Microsoft SunHi Online (Natural) - Korean', lang: 'ko-KR', localService: false }, { name: 'Microsoft Heami - Korean', lang: 'ko-KR', localService: true }]).name, 'Microsoft Heami - Korean');
  assert.equal(C.pickVoice([dev, { name: 'Yuna (Enhanced)', lang: 'ko-KR', localService: true }]).name, 'Yuna (Enhanced)'); // name priority within the pool
  assert.equal(C.pickVoice([net]), net); // no Korean voice on the device: a network voice still reads
  assert.equal(C.pickVoice([{ name: 'Samantha', lang: 'en-US', localService: true }]), null);
  assert.match(js, /koVoice = core \? core\.pickVoice\(speechSynthesis\.getVoices\(\)\) : null/);
  assert.doesNotMatch(js, /VOICE_PREFER/); // one list, in core.js

  // 2. requests: only the app's JSON is read, a refused one costs no quota, a broken body is a 400, logs stay bare
  const realFetch = globalThis.fetch, env = process.env.ANTHROPIC_API_KEY, realLog = console.log;
  process.env.ANTHROPIC_API_KEY = 'test-placeholder';
  const f = (value, quote = null, confidence = 'high') => ({ value, evidence_quote: quote, confidence });
  const answer = {
    kind: 'paper', doc_type: '공과금 고지서', sender: '새빛에너지', summary: 's', actions: ['a'],
    due_date: f('2026-12-20', '2026년 12월 20일'), amount_krw: f(58320, '58,320원'), contact_phone: f('1600-0000', '1600-0000'),
    how_to_pay_or_apply: null, disability_accommodation_or_preference: null, scam_risk: { level: 'low', reasons: [], signals: [] },
    image_quality: { ok: true, problem: null, retake_hint: null }, contains_sensitive: [], inquiry_message: 'm',
  };
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(answer) }] }), { status: 200 }); };
  const logged = [];
  console.log = (...a) => logged.push(a.join(' '));
  const post = async (headers, body = { image: 'AAAA', media_type: 'image/jpeg' }) => {
    const res = { status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    const req = { method: 'POST', headers };
    Object.defineProperty(req, 'body', typeof body === 'function' ? { get: body } : { value: body });
    await handler(req, res);
    return res;
  };
  try {
    for (const type of ['application/x-www-form-urlencoded', 'text/plain', undefined]) { // what another site's <form> can send
      const r = await post({ 'x-forwarded-for': 'p2-form', ...(type && { 'content-type': type }) });
      assert.equal(r.code, 415, type); assert.equal(r.body.error, '잘못된 요청이에요.');
    }
    assert.equal(calls, 0);
    for (let i = 0; i < 30; i++) await post({ 'x-forwarded-for': 'p2-victim', 'content-type': 'text/plain' });
    assert.equal((await post({ 'x-forwarded-for': 'p2-victim', 'content-type': 'application/json; charset=utf-8' })).code, 200);
    const bad = await post({ 'x-forwarded-for': 'p2-bad-json', 'content-type': 'application/json' }, () => { throw new Error('Invalid JSON'); });
    assert.deepEqual([bad.code, bad.body.error], [400, '사진 형식을 읽을 수 없어요.']);
  } finally {
    console.log = realLog;
    globalThis.fetch = realFetch;
    if (env === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = env;
  }
  assert.ok(logged.length > 0);
  for (const l of logged) assert.deepEqual(Object.keys(JSON.parse(l)).filter((k) => !['status', 'ms', 'reason'].includes(k)), []);

  // 3. a scam level outside the three counts as risk: no call, a warning, no sentence that names a number
  const odd = as({ ...answer, scam_risk: { level: 'none', reasons: [] }, actions: ['070-0000-1234로 전화하세요.'] }, null, '2026-11-23');
  assert.deepEqual([odd.scam.level, odd.phone, odd.actions], ['medium', null, []]); assert.ok(odd.scam.advice);
  assert.equal(as(answer, null, '2026-11-23').scam.level, 'low');
  assert.equal(as({ ...answer, scam_risk: { level: 'none', reasons: [], signals: ['short_url'] } }, null, '2026-11-23').scam.level, 'high'); // a signal still lifts it

  // 4. masking: resident numbers with a dot or other dash, after a letter, part starred
  assert.equal(mk('991231.1234567 / 991231‐1234567 / 991231−1234567'), '991231-******* / 991231-******* / 991231-*******');
  assert.equal(mk('ID991231-1234567'), 'ID991231-*******');
  assert.equal(mk('991231-12345**'), '991231-*******');
  assert.equal(mk('900101-1234567*'), '900101-********'); // a mark right after the tail does not shield it
  // phones in any printed shape keep the last 4; one right after another number too
  assert.equal(mk('담당 010 9876 5432, 010.9876.5432, (010) 9876-5432'), '담당 *** **** 5432, ***.****.5432, (***) ****-5432');
  assert.equal(mk('+82 10 9876 5432'), '+** ** **** 5432');
  assert.equal(mk('02)123-4567 / (02) 123-4567'), '**)***-4567 / (**) ***-4567');
  assert.equal(mk('문의 010-1234-5678 02-123-4567'), '문의 ***-****-5678 **-***-4567');
  // a card with dots, a digit run longer than 16
  assert.equal(mk('1234.5678.9012.3456'), '************3456');
  assert.equal(mk('전자납부번호 1168012345678901234'), '전자납부번호 ***************1234');
  // what must stay (this held before the change too: the line against over-masking)
  const stay = '2026. 03. 05. / 2026.12.10 / 09:00~18:00 / 58,320원 / 1234567890123456789원 / 보증금 100000-5000000원 / 고객센터 1588-1234, 1600 0000 / 연체료 1.5%';
  assert.equal(mk(stay), stay);
  assert.equal(mk('문의 02)123-4567, 02-123-4567', '02-123-4567'), '문의 02)123-4567, 02-123-4567'); // the verified contact in either shape
  assert.equal(mk('담당 010-1234-5678', '1600-0000'), '담당 ***-****-5678');

  // 5. calendar file: a lone CR becomes \n too, so it cannot start a property line of its own
  const esc = new Function(`return ${js.match(/const esc = ([^\n]+);\n/)[1]}`)();
  assert.equal(esc('a\rX-INJECTED:1\r\nb\nc'), 'a\\nX-INJECTED:1\\nb\\nc');
}
console.log('privacy checks ok');

// ---- Clipping: nothing is cut off or out of reach. The browser check is test/layout/layout_check.py (npm run test:layout);
// these lines pin the rules it found missing, so taking one of them out fails here too.
{
  const { readFileSync } = await import('node:fs');
  const read = (f) => readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
  const html = read('index.html'), css = read('style.css'), js = read('app.js');
  const fn = (name) => { const at = js.indexOf(`function ${name}(`); assert.ok(at >= 0, name); return js.slice(at, js.indexOf('\n}\n', at)); };
  // a browser that does not know the newer value still breaks a long word, and still scrolls the guidance block
  assert.match(css, /overflow-wrap: break-word;[^}]*overflow-wrap: anywhere;/);
  assert.match(css, /overflow: auto; overflow: hidden auto;/);
  assert.match(css, /\.tight \.cam-top \{ overflow: auto; \}[^\n]*\n\.tight \.cam-top \{ min-height: 0; overflow: hidden auto; \}/);
  // what shows only on focus stays inside a narrow window, and so does a focus ring
  assert.match(css, /\.skip:focus \{[^}]*max-width: calc\(100vw - 2 \* var\(--s-2\)\);/);
  assert.match(css, /\.brand\.sr-only:focus-within \{[^}]*white-space: normal;/);
  assert.match(css, /\.tight \.camera \.btn:focus-visible \{ outline-offset: -8px; \}/);
  assert.match(css, /\.tight \.camera \.btn-primary:focus-visible \{ outline-color: var\(--on-accent\); \}/);
  // a window lower than the smallest button: 취소 keeps to the window; a thumbnail never wider than its screen
  assert.match(css, /\.tight \.cam-actions \.btn, \.tight #cam-shot \{ min-height: min\(var\(--tap-sm\), 100vh - 2 \* var\(--s-1\)\); min-height: min\(var\(--tap-sm\), 100dvh - 2 \* var\(--s-1\)\); \}/);
  assert.match(css, /\.loading-img \{[^}]*max-width: 100%;/);
  // the two answers of the first question ride in a bar of their own class, in reading order; .actionbar stays the one
  // listening bar (the browser checks kept outside the repository find it by that name)
  const consent = html.slice(html.indexOf('<section id="consent"'), html.indexOf('<section id="camera"'));
  const at = consent.indexOf('class="answerbar"'), bar = consent.slice(at, consent.indexOf('</div>', at));
  assert.ok(at >= 0 && /id="b-consent-yes"/.test(bar) && /id="b-consent-no"/.test(bar) && !/id="b-consent-sample"/.test(bar));
  assert.ok(consent.indexOf('id="b-consent-yes"') < consent.indexOf('id="b-consent-no"') && consent.indexOf('id="b-consent-no"') < consent.indexOf('id="b-consent-sample"'));
  assert.equal((html.match(/class="actionbar"/g) || []).length, 1);
  assert.match(js, /const bars = \[\.\.\.document\.querySelectorAll\('\.answerbar, \.actionbar'\)\];/);
  assert.match(fn('fitBar'), /const bar = bars\.find\(\(b\) => b\.getClientRects\(\)\.length\) \|\| bars\[0\];[^\n]*\n\s*const h = bar\.offsetHeight;/);
  assert.match(fn('fitBar'), /if \(stick && bar\.contains\(key\)\) return;[^\n]*\n\s*const room = /);
  assert.match(css, /\.answerbar\.is-stuck, \.actionbar\.is-stuck \{ position: sticky; bottom: 0; z-index: 5; \}/);
  assert.match(css, /\.answerbar \{[^}]*padding-block: var\(--s-2\) max\(var\(--s-2\), env\(safe-area-inset-bottom\)\); \}/);
}
console.log('clipping checks ok');

// ---- screen kept on and resumed reading, shield on switches, scam help, paid numbers, privacy ----
{
  const { readFileSync, existsSync } = await import('node:fs');
  const read = (f) => readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
  const html = read('index.html'), js = read('app.js');
  const fn = (name) => { const at = js.indexOf(`function ${name}(`); assert.ok(at >= 0, name); return js.slice(at, js.indexOf('\n}\n', at)); };
  const C = globalThis.onsoriCore;
  const tick = () => new Promise((r) => setTimeout(r, 0));

  // core.awake: asked once however often wanted, given back when not, asked again after the system took it back
  const log = [];
  const lock = () => ({ released: false, on: {}, addEventListener(t, f) { this.on[t] = f; }, release() { this.released = true; log.push('release'); return Promise.resolve(); } });
  let last = null;
  const k = C.awake(() => { log.push('request'); last = lock(); return Promise.resolve(last); });
  k.hold(); k.hold(); await tick(); await tick();
  assert.deepEqual(log, ['request']);
  k.drop(); k.drop(); assert.deepEqual(log, ['request', 'release']);
  k.hold(); await tick(); await tick(); last.on.release(); k.back(); await tick(); await tick();
  assert.deepEqual(log.slice(2), ['request', 'request']);
  k.drop(); k.back(); await tick(); await tick();
  assert.equal(log.filter((x) => x === 'request').length, 3, 'not asked for once dropped');
  let give; const slow = C.awake(() => new Promise((r) => { give = r; }));
  slow.hold(); await tick(); slow.drop(); const late = lock(); give(late); await tick(); await tick();
  assert.equal(late.released, true, 'a lock that arrives after drop() is given back');
  const none = C.awake(null); none.hold(); none.back(); none.drop();
  const refused = C.awake(() => Promise.reject(new Error('NotAllowedError'))); refused.hold(); await tick(); await tick(); refused.drop();
  // wiring: wanted while the camera is open, a photo is read or the voice reads; let go at the end; asked again on the return
  assert.match(js, /const wake = \(\) => \{ if \(!\$\('camera'\)\.hidden \|\| busy \|\| saying\) keep\.hold\(\); else keep\.drop\(\); \};/);
  for (const name of ['setCamera', 'end', 'quiet']) assert.match(fn(name), /wake\(\);/, name);
  assert.match(fn('analyze'), /busy = true;\s*wake\(\);/);
  assert.match(fn('tell'), /saying = me;\s*wake\(\);/);
  assert.match(fn('tell'), /u\.onend = u\.onerror = \(\) => \{ if \(saying === me\) \{ saying = null; wake\(\); \} \};/);
  assert.match(fn('tell'), /sayingTimer = setTimeout\(\(\) => \{ if \(saying === me\) \{ saying = null; wake\(\); \} \}, parts\.slice\(first\)\.join\(''\)\.length \* 400 \+ 10000\);/);
  assert.match(fn('tell'), /if \(unheard === speak && saying === me\) \{ saying = null; wake\(\); \} if \(unheard === speak && mine === turn\)/);
  assert.match(fn('quiet'), /clearTimeout\(sayingTimer\);/);
  assert.match(js, /resumeAudio\(\);[^\n]*\n\s*keep\.back\(\);/);
  // a read-out cut off by the lock screen goes on from the sentence it was in
  assert.match(fn('leftApp'), /if \(saying\) \{ const \{ speak, at \} = saying; const from = core\.resumeAt\(current, at\); seen\(\(\) => speak\(from\)\); \} else if \(unheard\) seen\(unheard\);/);
  assert.match(fn('tell'), /const speak = \(from = 0\) => seen\(/);
  assert.match(fn('tell'), /else u\.onstart = \(\) => \{ if \(saying === me\) me\.at = first \+ i; \};/);

  // the double-tap shield also covers every switch and choice
  assert.match(js, /e\.target\.closest\?\.\('\[data-sends\], \.switch, \.choice'\) && core\.repeatTap\(e, shieldTap\)/);
  for (const id of ['autoread', 'autoread-s', 'autoread-c', 'contrast']) assert.match(html, new RegExp(`<label class="switch">\\s*<input id="${id}"`), id);
  assert.equal((html.match(/<label class="choice">/g) || []).length, (html.match(/type="radio"/g) || []).length, 'every radio sits in a .choice label');

  // scam risk: the three report numbers and the stop-payment line, on screen (static) and in the voice (digit by digit)
  assert.deepEqual(C.HELP, ['112', '1394', '118']);
  const help = html.slice(html.indexOf('<section id="scam-help"'), html.indexOf('</section>', html.indexOf('<section id="scam-help"')));
  assert.ok(help.includes(' hidden>'), 'hidden until a risk answer');
  assert.deepEqual([...help.matchAll(/href="tel:(\d+)"/g)].map((m) => m[1]), C.HELP);
  assert.match(help, /이미 링크를 눌렀거나 돈을 보냈다면 바로 112에 전화해 지급정지를 요청하세요\./);
  assert.match(fn('draw'), /\$\('scam-help'\)\.hidden = !v\.risk;/);
  assert.ok(!/scam-help'\)\.(href|innerHTML|textContent)|querySelectorAll\('#scam-help/.test(js), 'the numbers are never written by script');
  const riskAnswer = (level, extra = {}) => ({ status: 'ok', today: '2026-12-14', doc_type: '기타', summary: '', actions: [], phone: null, due: { date: null, certain: false }, amount: { value: null, certain: false }, scam: { level, reasons: [], advice: null }, checks: [], ...extra });
  for (const level of ['high', 'medium']) {
    const voice = C.speech(riskAnswer(level)).voice;
    assert.ok(voice.includes('지급정지') && voice.includes('일 일 이') && voice.includes('일 삼 구 사') && voice.includes('일 일 팔'), voice);
    assert.ok(!/\d/.test(voice), 'spelled, never "백십이"');
    // the same help whatever numbers the model wrote
    assert.equal(C.speech(riskAnswer(level, { summary: '1394 02-000-0000', actions: ['112로 전화'] })).voice, voice);
  }
  assert.ok(!C.speech(riskAnswer('low', { status: 'ok', summary: '요약', due: { date: null, certain: true }, amount: { value: null, certain: true } })).voice.includes('지급정지'));

  // 060 pay-per-call and 00x international numbers never get a call button; the numbers institutions print still do
  for (const p of ['060-700-1234', '060 700 1234', '0607001234', '+82-60-700-1234', '001-234-5678', '002-123-4567']) assert.equal(verifiedPhone(p, `문의 전화 ${p}`), null, p);
  for (const p of ['1600-0000', '02-123-4567', '061-123-4567', '080-123-4567', '0505-123-4567', '070-1234-5678', '010-1234-5678', '+82-2-123-4567', '+82-02-123-4567', '114']) assert.ok(verifiedPhone(p, `문의 ${p}`), p);

  // privacy page: exists, says what the code does, runs under the CSP (no inline script, style or handler)
  assert.ok(existsSync(new URL('../public/privacy.html', import.meta.url)));
  const privacy = read('privacy.html');
  for (const word of ['SKALA 4기 광주 3반 3팀', 'Vercel', 'Anthropic PBC', 'privacy@vercel.com', 'privacy@anthropic.com', '30일', 'HTTPS', '동의 취소', '가상 샘플만', '일곱 가지', '만 14세', 'github.com/skala4-gwangju-3-3/onsori/issues']) assert.ok(privacy.includes(word), `privacy: ${word}`);
  assert.equal([...new Set(read('app.js').concat(read('prefs.js')).match(/'onsori\.(?!big')[a-z]+'/g))].length, 7, 'seven saved settings, as the page says');
  assert.ok(!/<script(?![^>]*\ssrc=)|<style|\sstyle=|\son[a-z]+=/i.test(privacy), 'nothing inline for the CSP to block');
  // linked from the first screen, the question before the first photo and settings
  for (const id of ['home', 'consent', 'settings']) {
    const s = html.slice(html.indexOf(`<section id="${id}"`), html.indexOf('</section>', html.indexOf(`<section id="${id}"`)));
    assert.ok(s.includes('<p class="note link-row"><a href="/privacy.html">'), `${id} links the privacy page on a line of its own`);
  }
  assert.match(read('style.css'), /\.foot a, \.link-row a \{ display: inline-block; padding: var\(--s-3\) 0; \}/); // a 24 px target at any text size
  assert.ok(!/시연판/.test(html), 'a live service does not call itself a demo');
  assert.match(html, /<footer[^>]*>[^\n]*운영: SKALA 4기 광주 3반 3팀[^\n]*github\.com\/skala4-gwangju-3-3\/onsori\/issues/);
  // the agreement can be taken back in settings
  assert.match(html, /<button id="b-consent-reset"[^>]*>동의 취소<\/button>/);
  assert.match(fn('openSettings'), /\$\('consent-state'\)\.textContent = sendAgreed \?/); // never a stale line after agreeing again
  assert.match(js, /\$\('b-consent-reset'\)\.addEventListener\('click', \(\) => \{\s*sendAgreed = false;\s*try \{ store\.removeItem\('onsori\.send'\); \}/);
}
console.log('screen-keep, shield, scam help and privacy checks ok');

// ---- checks added after trying the real model on sample documents: why a warning, scam level by demand not topic, report numbers first, date shapes,
// photo size, a recipient's phone, a long wait and a refused request ----
{
  const { readFileSync } = await import('node:fs');
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  const html = read('public/index.html'), js = read('public/app.js'), src = read('api/analyze.js');
  const fn = (name) => { const at = js.indexOf(`function ${name}(`); assert.ok(at >= 0, name); return js.slice(at, js.indexOf('\n}\n', at)); };
  const C = globalThis.onsoriCore;
  const T = '2026-12-14';
  const f = (value, quote = null, confidence = 'high') => ({ value, evidence_quote: quote, confidence });
  const model = (o = {}) => ({
    kind: 'message', doc_type: '기타', sender: '모델글', summary: '모델글이에요.', actions: ['모델글'], due_date: f(null), amount_krw: f(null), contact_phone: f(null),
    how_to_pay_or_apply: null, disability_accommodation_or_preference: null, scam_risk: { level: 'low', reasons: ['모델글'], signals: [] },
    image_quality: { ok: true, problem: null, retake_hint: null }, contains_sensitive: [], inquiry_message: 'm', ...o,
  });

  // 1. the signal names the model saw come back (known names only, once each), also under scam risk; its words do not
  const sig = assemble(model({ scam_risk: { level: 'low', reasons: ['모델글 58,320원'], signals: ['money_request', 'message_link', 'toString', 'bogus', 'money_request'] } }), null, T);
  assert.equal(sig.scam.level, 'high');
  assert.deepEqual(sig.scam.signals, ['money_request', 'message_link'], 'Q1 signal names in the answer');
  assert.deepEqual(sig.scam.reasons, []);
  assert.ok(!/모델글|58,?320/.test(JSON.stringify(sig)), JSON.stringify(sig));
  assert.deepEqual(assemble(model(), null, T).scam.signals, []); // a plain answer has the field too
  assert.deepEqual(assemble(model({ scam_risk: { level: 'low', reasons: [] } }), null, T).scam.signals, []); // an older answer without signals
  assert.deepEqual(assemble(model({ kind: 'none' }), null, T).scam.signals, []); // not a document

  // 2. the page says why in its own fixed words, in a fixed order, right after the title; nothing for an unknown name
  const v = C.view(sig), s = C.speech(sig);
  assert.deepEqual(v.scam.why, [C.WHY.message_link, C.WHY.money_request], 'Q2 why lines from the signal names');
  assert.equal(v.scam.lead, `${C.WHY.message_link} ${C.WHY.money_request} 금액과 기한은 알려 드리지 않아요.`);
  assert.ok(s.voice.startsWith(`주의하세요. 사기일 수 있어요. ${C.WHY.message_link} ${C.WHY.money_request} ${C.SAFE.high.actions[0]}`), s.voice);
  assert.ok(s.sr.startsWith(`${C.WHY.message_link} ${C.WHY.money_request} `), s.sr);
  assert.ok(!/\d/.test(JSON.stringify([v, s])), 'no digit in the reason either');
  for (const name of Object.keys(C.WHY)) {
    const d = assemble(model({ scam_risk: { level: 'low', reasons: [], signals: [name] } }), null, T);
    assert.ok(C.speech(d).voice.includes(C.WHY[name]) && C.view(d).scam.lead.startsWith(C.WHY[name]), name);
  }
  const odd = C.view({ status: 'ok', doc_type: '기타', due: {}, amount: {}, scam: { level: 'medium', signals: ['bogus', 3, null], reasons: [] } });
  assert.deepEqual(odd.scam.why, [C.SAFE.medium.like]);
  assert.deepEqual(C.view({ status: 'ok', doc_type: '기타', due: {}, amount: {}, scam: { level: 'high', signals: 'money_request', reasons: [] } }).scam.why, [C.SAFE.high.like]);
  assert.match(fn('draw'), /\$\('scam-advice'\)\.textContent = v\.scam\.lead;/); // shown in the warning box

  // 3. the prompt judges a scam by what a text asks the reader to do, not by its topic, and names what is not a signal
  // (what the model makes of it is checked with the real AI: web_fix/RECHECK.md)
  for (const w of ['주제가 아니라 사진이 무엇을 하라고 하는지로 판단합니다', '링크로 결제·개인정보·인증번호를 넣게 하면 high',
    '이야기를 하며 링크를 누르게 하는 문자도 high', '큰 불이익이나 해외 결제 승인·카드 발급처럼 모르는 거래를 알리면서 적힌 번호로 연락하게 하면, 이유(문의·확인·취소·재배송)와 상관없이 high',
    '이런 주제만으로는 올리지 않습니다', '종이 고지서의 납부 방법과 문의처로 인쇄된 번호는 요구가 아닙니다', '신호는 사진이 무엇을 어떤 경로로 하라고 하는지 보고 고릅니다',
    'secret_request가 아닙니다', 'impersonation이 아닙니다', '문자·메신저가 계좌로 돈을 보내라고 하면 예금주가 기관 이름이어도 money_request입니다',
    '개인정보를 답장이나 링크로 보내라는 요구', '받는 분·수취인, 환자, 가입자·납세자 본인처럼 서류를 받는 사람의 번호는 contact_phone이 아닙니다']) {
    assert.ok(src.includes(w), `prompt: '${w}'`);
  }
  assert.ok(!src.includes('부고·청첩장·지원금 링크, 해외 결제 승인을 확인하라는 전화번호, 짧은 기한으로 재촉하는 내용도 high'), 'the topic-only rule is gone');

  // 4. the report numbers sit right under the warning, before the retake box and the to-dos (on the first screen)
  const at = (id) => html.indexOf(`id="${id}"`);
  assert.ok(at('scam') > 0 && at('scam') < at('scam-help') && at('scam-help') < at('retake') && at('retake') < at('actions'), `order ${[at('scam'), at('scam-help'), at('retake'), at('actions')]}`);

  // 5. dates printed spaced, run together, with 年月日 or in English are read; nothing that is not a date
  for (const [iso, quote] of [['2027-01-20', '납부기한 2027 01 20'], ['2027-01-15', '납기일 20270115'], ['2027-02-28', '납기일 20270228'],
    ['2027-01-25', '納期限 (납기) 2027年1月25日'], ['2027-01-31', 'お支払期限 2027年1月31日'], ['2027-01-30', 'Due date: January 30, 2027'],
    ['2027-02-10', 'Payment due 10 February 2027'], ['2027-03-05', 'Due Mar. 5, 2027'], ['2027-09-01', '1st Sept 2027']]) {
    assert.ok(dateMatches(iso, quote, T), `${iso} <- ${quote}`);
  }
  for (const [iso, quote] of [['2027-01-15', '고객번호 202701150012'], ['2027-01-20', '2027 1 20'], ['2027-01-30', 'Smarch 30, 2027'], ['2027-11-87', 'Invoice No. 2026-1187'],
    ['2027-01-21', '납부기한 2027 01 20'], ['2027-01-15', '2027 0115'], ['2027-13-01', '20271301'], ['2027-03-10', 'Market 10, 2027'], ['2027-05-12', 'Mayor 12, 2027'],
    ['2027-06-03', '3 Junior 2027'],
    // a bare run beside a real date is a bill or customer number, never the date: the real one still counts
    ['2026-12-01', '납부기한 12/20 (발행번호 20261201)'], ['2026-11-30', '납부기한 12월 20일 고지번호 2026 11 30'], ['2027-01-15', '고객번호 20270115 납부기한 2027.02.10'],
    // a bare run with no due label before it is a customer or bill number
    ['2027-01-15', '고객번호 20270115'], ['2027-01-15', '고지번호 2027 01 15'], ['2027-01-15', '계좌 1002-20270115'], ['2027-01-15', '주문번호 20270115-1234'], ['2027-01-15', '납부금액 20270115원'],
    // two bare runs that differ: no date at all
    ['2027-01-25', '납기일 20270115 (고객번호 20270125)'], ['2027-01-15', '납기일 20270115 (고객번호 20270125)']]) {
    assert.ok(!dateMatches(iso, quote, T), `${iso} <- ${quote}`);
  }
  for (const [iso, quote] of [['2026-12-20', '납부기한 12/20 (발행번호 20261201)'], ['2026-12-20', '납부기한 12월 20일 고지번호 2026 11 30'], ['2027-02-10', '고객번호 20270115 납부기한 2027.02.10']]) {
    assert.ok(dateMatches(iso, quote, T), `${iso} <- ${quote}`);
  }
  const spaced = assemble(model({ kind: 'paper', doc_type: '공과금 고지서', due_date: f('2027-01-20', '납부기한 2027 01 20'), amount_krw: f(87450, '납부 금액 87,450원'),
    scam_risk: { level: 'low', reasons: [], signals: [] } }), null, T);
  assert.deepEqual([spaced.status, spaced.due.date, spaced.due.dday], ['ok', '2027-01-20', 37]);

  // 6. the photo sent: short side at most 1200 px, long side at most 4000 px, never enlarged
  for (const [w, h, out] of [[4032, 3024, [1600, 1200]], [3024, 4032, [1200, 1600]], [1080, 12000, [360, 4000]], [1080, 6000, [720, 4000]],
    [1170, 2532, [1170, 2532]], [800, 600, [800, 600]], [5000, 5000, [1200, 1200]], [12000, 1080, [4000, 360]]]) {
    assert.deepEqual(Object.values(C.photoSize(w, h)), out, `${w}x${h}`);
  }
  assert.match(fn('toJpeg'), /\(\{ w: c\.width, h: c\.height \} = core\.photoSize\(img\.naturalWidth, img\.naturalHeight\)\);\s*if \(!c\.width \|\| !c\.height\) throw new Error\('empty'\);/);
  assert.equal(C.photoSize(0, 500).w, 0); // nothing to send: toJpeg refuses an empty side (사진을 열지 못했어요)
  // an empty image is refused before the model is asked
  const res = { code: 0, status(c) { this.code = c; return this; }, json() { return this; } };
  await handler({ method: 'POST', headers: { 'content-type': 'application/json' }, socket: {}, body: { image: '', media_type: 'image/jpeg' } }, res);
  assert.equal(res.code, 400, 'empty image');
  assert.ok(!/1600 \/ Math\.max/.test(js), 'no other sizing rule left');

  // 7. a phone printed as the recipient's (parcel label) is never the inquiry line; a toll-free 수신자 부담 line still is
  for (const q of ['받는 분 홍길동 / 연락처 010-2345-6789', '받는분 010-2345-6789', '수취인 연락처 010-2345-6789', '수령인: 010-2345-6789', '받는 사람 010-2345-6789',
    '받 는 분 010-2345-6789', '수 취 인 : 홍길동 (010-2345-6789)', '환자명 홍길동 연락처 010-2345-6789', '납세자 휴대폰 010-2345-6789', '가입자명 홍길동 휴대전화 010-2345-6789',
    '받는 분: 남궁민수 연락처 010-2345-6789', '받는 분 홍*동 TEL 010-2345-6789', '받는 분 홍길동 주소 가상시 샘물구 12 연락처 010-2345-6789', '받으시는 분 010-2345-6789',
    '받는 분 홍길동\n연락처 010-2345-6789']) {
    assert.equal(verifiedPhone('010-2345-6789', q), null, q);
  }
  // only a mobile number is a person's own: an institution's line near such a word, a toll-free line and a plain mobile contact stay
  for (const [p, q] of [['080-123-4567', '수신자부담 080-123-4567'], ['080-123-4567', '수신자 부담 전화 080-123-4567'], ['080-123-4567', '수신자 요금부담 080-123-4567'],
    ['1588-1234', '고객센터 1588-1234'], ['02-123-4567', '받는 이유가 궁금하면 02-123-4567'], ['1588-1300', '수취인 부재 시 문의 1588-1300'],
    ['1588-1300', '받는 분이 안 계시면 우체국 1588-1300으로 연락'], ['1588-1255', '수령인 본인 확인 후 전달 고객센터 1588-1255'], ['1588-1300', '받는 분 부재시 1588-1300'],
    ['02-123-4567', '받는 분 010-1111-2222 / 보내는 분 02-123-4567'], ['1577-1000', '가입자 문의 1577-1000'], ['1577-1000', '가입자 지원센터 1577-1000'],
    ['02-123-4567', '환자지원팀 02-123-4567'], ['02-123-4567', '납세자 보호관 02-123-4567'], ['1577-1000', '환자 상담 1577-1000'], ['114', '문의 114'],
    ['010-1234-5678', '문의 010-1234-5678'], ['010-1234-5678', '받는 이유가 궁금하면 010-1234-5678']]) {
    assert.equal(verifiedPhone(p, q), p, q);
  }
  const label = assemble(model({ kind: 'paper', doc_type: '등기·택배 안내', summary: '받는 분 연락처는 010-2345-6789예요.', actions: [],
    contact_phone: f('010-2345-6789', '받는 분 홍길동 연락처 010-2345-6789'), scam_risk: { level: 'low', reasons: [], signals: [] } }), null, T);
  assert.equal(label.phone, null);
  assert.ok(!JSON.stringify(label).includes('010-2345-6789') && !C.digits(label).includes('육 칠 팔 구, '), JSON.stringify(label));

  // 8. the waiting screen: words at 8, 20 and 40 s (the last mark passed, once), and "longer than usual" from 20 s
  assert.equal(C.waitText(5), '5초 지났어요. 보통 10초쯤 걸려요.');
  assert.equal(C.waitText(25), '25초 지났어요. 평소보다 오래 걸리고 있어요.');
  const said = [];
  for (let sec = 0, last = -1; sec <= 55; last = sec, sec++) { const w = C.nudge(last, sec); if (w) said.push([sec, w]); }
  assert.deepEqual(said, [[8, '조금만 더 기다려 주세요.'], [20, '아직 읽고 있어요.'], [40, '아직 읽고 있어요.']]);
  assert.deepEqual([C.nudge(-1, 0), C.nudge(5, 25), C.nudge(20, 21)], ['', '아직 읽고 있어요.', '']); // a held-back page skips to the last
  assert.match(fn('showLoading'), /const say = core\.nudge\(shownSec, sec\);\s*shownSec = sec;\s*\$\('elapsed'\)\.textContent = core\.waitText\(sec\);\s*if \(say\) tell\(say\);/);

  // 9. a refused request (429) is not followed by "다시 해 보기 버튼을 누르면 ... 다시 읽어요": the server's line says when
  assert.match(fn('analyze'), /throw told\(msg, r\.status === 429\);/);
  assert.match(fn('loadingError'), /const next = later \? '' : lastBlob \?/);
  assert.match(fn('analyze'), /loadingError\(core\.failText\([^\n]*\), !!e\.later\);/);
}
console.log('checks added after trying the real model ok');

// ---- checks added after an independent review of the web version: a cut-off warning starts over, the camera closes itself, a recipient's phone ----
{
  const { readFileSync } = await import('node:fs');
  const js = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const fn = (name) => { const at = js.indexOf(`function ${name}(`); assert.ok(at >= 0, name); return js.slice(at, js.indexOf('\n}\n', at)); };
  const C = globalThis.onsoriCore;

  // F1. back from the lock screen a scam warning (high or medium) is read from its first sentence; anything else goes
  // on from the sentence it was cut off in. Split the way tell() splits it, the first sentence names the warning.
  const answer = (level) => ({ status: 'ok', today: '2026-12-15', doc_type: '기타', summary: '요약이에요.', actions: ['할 일이에요.'], phone: null,
    due: { date: null, certain: true }, amount: { value: null, certain: true }, scam: { level, signals: ['money_request'], reasons: [] }, checks: [] });
  const sentences = (d) => C.speech(d).voice.replace(/([가-힣][.!?])\s+/g, '$1\n').split('\n');
  for (const level of ['high', 'medium']) {
    const d = answer(level);
    assert.ok(sentences(d).length > 3, level);
    for (const at of [0, 1, 3]) assert.equal(C.resumeAt(d, at), 0, `${level} from ${at}`);
    assert.ok(sentences(d)[C.resumeAt(d, 3)].startsWith(level === 'high' ? '주의하세요.' : '주의가 필요해요.'), level);
  }
  for (const d of [answer('low'), null]) assert.equal(C.resumeAt(d, 2), 2, 'a plain reading goes on where it was cut');

  // F2. the camera (its picture, or the notice after a refusal) closes itself two minutes after it opened, like 취소,
  // and says so on the status line and in the voice; any closing clears the count, so a closed camera never fires it
  assert.match(js, /const CAMERA_MAX_MS = 120000;/);
  assert.match(fn('setCamera'), /clearTimeout\(cam\.limit\);\s*if \(open\) cam\.limit = setTimeout\(cameraTimedOut, CAMERA_MAX_MS\);\s*wake\(\);/);
  assert.match(fn('cameraTimedOut'), /cancelCamera\(\);\s*confirmMsg\(refused \? '[^']+' : '카메라를 2분 동안 열어 두어서 닫았어요\. 다시 눌러 주세요\.'\);/);
  assert.match(fn('closeCamera'), /setCamera\(false\);/);
  assert.match(fn('takeShot'), /clearInterval\(cam\.timer\);\s*cam\.timer = null;\s*clearTimeout\(cam\.limit\);/); // a shot being encoded is kept

  // F3. a recipient's mobile printed with the country code is still the recipient's; the label nearest the number
  // decides, and only 담당 or 상담 after it marks the institution's own person
  for (const [p, q] of [['+82 10 2345 6789', '받는 분 홍길동 +82 10 2345 6789'], ['+82-10-2345-6789', '수취인 연락처 +82-10-2345-6789'],
    ['+82 10-2345-6789', '가입자 홍길동 휴대폰 +82 10-2345-6789'], ['010-2345-6789', '담당자 김철수 / 받는 분 홍길동 010-2345-6789'],
    ['010-2345-6789', '수취인 부재 시 문의 010-2345-6789'], ['010-2345-6789', '가입자 본인부담 당월 연락처 010-2345-6789'],
    ['010-2345-6789', '환자 3개월 이상 담보 연락처 010-2345-6789']]) {
    assert.equal(verifiedPhone(p, q), null, q);
  }
  for (const [p, q] of [['010-1234-5678', '가입자 지원 담당자 010-1234-5678'], ['010-1234-5678', '환자 상담 010-1234-5678'],
    ['010-1234-5678', '납세자 보호 담당관 010-1234-5678'], ['010-1234-5678', '받는 분 홍길동 / 배송 담당 010-1234-5678'],
    ['+82 10 1234 5678', '문의 +82 10 1234 5678'], ['+82-2-123-4567', '받는 분 홍길동 / 고객센터 +82-2-123-4567'],
    ['+82 1800-1234', '가입자 지원센터 +82 1800-1234'], ['+82 1588-1234', '수취인 부재 시 +82 1588-1234']]) {
    assert.equal(verifiedPhone(p, q), p, q);
  }
}
console.log('cut-off warning, camera close and recipient phone checks ok');

// ---- checks added after the next independent review (date and phone-number matching): staff words that are not the number's own label, numbers that only look like
// a due date, the notice after a camera refusal ----
{
  const { readFileSync } = await import('node:fs');
  const js = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const fn = (name) => { const at = js.indexOf(`function ${name}(`); assert.ok(at >= 0, name); return js.slice(at, js.indexOf('\n}\n', at)); };
  const T = '2026-12-15';

  // S1. 담당·상담 inside another word, or in an earlier field, does not make a recipient's mobile the institution's
  for (const q of ['환자 홍길동 담당의 김철수 / 보호자 연락처 010-2345-6789', '가입자 홍길동 대인배상담보 가입 연락처 010-2345-6789',
    '환자 홍길동 상담일 2026.12.01 연락처 010-2345-6789', '가입자 홍길동 일상생활배상담보 010-2345-6789',
    '납세자 홍길동 (담당 세무서: 새빛세무서) 휴대전화 010-2345-6789', '받는 분 홍길동 (상담 후 배송) 010-2345-6789',
    '수취인 홍길동\n담당: 김철수 02-123-4567\n휴대폰 010-2345-6789']) {
    assert.equal(verifiedPhone('010-2345-6789', q), null, q);
  }
  // S2. the postman's or the courier's mobile after a recipient label is the institution's side: it keeps its button
  for (const q of ['수취인 홍길동 / 집배원 김철수 010-1234-5678', '받는 분 홍길동 배송기사 010-1234-5678', '받는 분 홍길동 / 택배기사 연락처 010-1234-5678',
    '수취인 부재로 보관 중. 집배원 연락처 010-1234-5678', '수취인 홍길동 / 담당: 김철수 010-1234-5678', '가입자 홍길동 / 상담센터 010-1234-5678']) {
    assert.equal(verifiedPhone('010-1234-5678', q), '010-1234-5678', q);
  }
  // a long run of spaces or line breaks after a staff word (the quote is model output) stays fast: no backtracking blow-up
  for (const gap of [' ', '\n']) {
    const t0 = performance.now();
    assert.equal(verifiedPhone('010-1234-5678', `수취인 홍길동 담당${gap.repeat(5000)}x 010-1234-5678`), null);
    assert.ok(performance.now() - t0 < 1000, `staff label took ${Math.round(performance.now() - t0)} ms`);
  }

  // S3. a run right after a due label is no date when it goes on as an amount or a longer number, or when the label is
  // another word ending in 기일 (등기일); dates read the same as before (main reads none of the bare runs)
  for (const quote of ['납부기한 20270115원', '납기일 20270115-1234', '등기일 20270115', '마감 20270115-01-123456', '납부기한 20270115.50']) {
    assert.ok(!dateMatches('2027-01-15', quote, T), quote);
  }
  for (const quote of ['납기일 20270115', '납부기한 20270115', '납부기한: 20270115', '납부기한 2027 01 15', '납부기일 20270115', '만기일 20270115', '기일 20270115',
    '납부기한 20270115까지', '납부기한 ２０２７０１１５', '납기일 20270115 (고객번호 20270115)', '납부기한 2027.01.15', '2027년 1월 15일까지', '마감 27.01.15', '1/15 18시까지',
    '납부기한 20270115 원주시청', '결제기일 20270115', '납입기일 20270115', '상환기일 20270115', '보험만기일 20270115']) {
    assert.ok(dateMatches('2027-01-15', quote, T), quote);
  }

  // S4. the two-minute close after a refusal names the notice, not a camera that never opened; read before closing
  assert.match(fn('cameraTimedOut'), /const refused = !\$\('cam-denied'\)\.hidden;[^\n]*\n\s*cancelCamera\(\);\s*confirmMsg\(refused \? '카메라를 열 수 없다는 안내를 2분 동안 띄워 두어서 닫았어요\. 다시 눌러 주세요\.' :/);
}
console.log('staff word, date-lookalike and camera refusal checks ok');

// ---- checks added after the review after that (the rest of the date matching, recipient labels, design notes): a run after a due label counts only when what follows closes it, more labels that
// name the addressee, the institution's person named by job title ----
{
  const T = '2026-12-15';
  const P = '010-2345-6789';
  const fast = (what, run) => { const t0 = performance.now(); run(); const ms = performance.now() - t0; assert.ok(ms < 1000, `${what} took ${Math.round(ms)} ms`); };

  // T1. a run that goes on as a number, an amount or a counter is no date, nor a 기한 that only says how long something
  // is kept or valid; "20270115원본" (closed up to the digits) is no longer read as a date either
  for (const quote of ['납부기한 20270115호', '납기 20270115번', '납부기한 20270115 - 1234', '납부기한 20270115/0001', '납부기한 20270115,000원',
    '납부기한 20270115 원', '보관기한 20270115', '유효기한 20270115', '유효 기한 20270115', '소멸시효 기한 20270115개월', '납부기한 20270115원본',
    '납부기한 20270115 (0001)', '납부기한 20270115 1234']) {
    assert.ok(!dateMatches('2027-01-15', quote, T), quote);
  }
  // a run closed by the end, a stop, a line break, a bracket without a number, a time or a separate word still counts
  for (const quote of ['납부기한 20270115', '마감일 20270115', '납부 기한 20270115 입니다', '납부기한:20270115.', '납부기한 20270115(금)',
    '납부기한 20270115 18시까지', '납부기한 20270115 18:00', '납부기한 20270115\n고객번호 1234', '납부기한 20270115, 금액 50,000원',
    '납부기한 20270115 / 고객번호 1234', '제출기한 20270115', '납부기한 20270115 까지', '납부기한: 2027.01.15', '납기일 2027. 1. 15.',
    '납부기한 2027-01-15(금)', '1월 15일까지 납부', '납기일 1/15', '납부기한 27.01.15']) {
    assert.ok(dateMatches('2027-01-15', quote, T), quote);
  }
  // a long run of spaces in a quote stays fast (it took seconds: every position looked back over all of them)
  fast('spaces after a run', () => dateMatches('2027-01-15', `납부기한 20270115${' '.repeat(3000)}x`, T));
  fast('spaces before 기한', () => dateMatches('2027-01-15', `유효${' '.repeat(3000)}기한 20270115`, T));

  // T2. 고객명·성명·주문자·보호자 name the addressee too: a mobile after them is the addressee's
  for (const q of ['고객명 홍길동 고객 연락처 010-2345-6789', '성명 홍길동 휴대폰 010-2345-6789', '주문자 홍길동 010-2345-6789', '보호자 김영희 010-2345-6789',
    '성    명 : 홍길동 연락처 010-2345-6789', '고객 성명 홍길동 010-2345-6789', '환자 홍길동 담당 간호사 호출 후 보호자 010-2345-6789']) {
    assert.equal(verifiedPhone(P, q), null, q);
  }
  // the institution's person keeps the line: by job title, with the name in brackets, 상담문의, 담당자 성명; and 예금주
  // is no addressee label (on a bill it names the payee)
  for (const q of ['가입자 홍길동 담당 설계사 김철수 010-2345-6789', '받는 분 홍길동 / 담당자(김철수) 010-2345-6789', '수취인 홍길동 / 상담문의 010-2345-6789',
    '고객명 홍길동 / 담당 설계사 김철수 010-2345-6789', '고객명 홍길동 / 설계사 김철수 010-2345-6789', '성명 홍길동 / 담당 김철수 주무관 010-2345-6789',
    '담당자 성명 김철수 010-2345-6789', '보호자 김영희 / 담당 간호사 010-2345-6789', '납부 계좌 가상은행 123-456 (예금주 새빛상회) 문의 010-2345-6789']) {
    assert.equal(verifiedPhone(P, q), P, q);
  }
  for (const word of ['설계사', '담당자 (', '보호자']) fast(word, () => verifiedPhone(P, `수취인 홍길동 ${word}${' '.repeat(20000)}x ${P}`));
}
console.log('date run end, recipient label and job title checks ok');

// ---- server: a second reading that never comes back (overloaded, timed out) ----
{
  const keptFetch = globalThis.fetch, keptKey = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'test-placeholder';
  const answer = (x) => new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(x) }] }), { status: 200 });
  const DUE = '2099-12-10'; // far ahead, so the real clock never makes it overdue
  const doc = {
    ...base, kind: 'paper', summary: '전기요금 청구서예요.', actions: [`2099년 12월 10일까지 58,320원을 내세요.`, '자동이체도 돼요.'],
    due_date: { value: DUE, evidence_quote: '2099년 12월 10일', confidence: 'high' },
  };
  // first: the first reading. second: what the service answers to every later call.
  const read = async (ip, first, second) => {
    let calls = 0;
    globalThis.fetch = async () => (++calls === 1 ? answer(first) : second());
    const res = { status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await handler({ method: 'POST', headers: { 'x-forwarded-for': ip, 'content-type': 'application/json' }, body: { image: 'AAAA', media_type: 'image/jpeg' } }, res);
    return { code: res.code, body: res.body, calls };
  };
  const refused = () => new Response('{"type":"error"}', { status: 400 });
  const timedOut = () => { throw new DOMException('deadline', 'TimeoutError'); };

  // a warning found by the first reading reaches the reader, and does not wait for numbers that are never shown under it
  for (const level of ['high', 'medium']) {
    const r = await read(`warn-${level}`, { ...doc, kind: 'message', scam_risk: { level, reasons: [], signals: [] } }, refused);
    assert.equal(r.code, 200, level); assert.equal(r.body.scam.level, level); assert.equal(r.body.amount.value, null); assert.equal(r.calls, 1, level);
  }
  // also when only a signal, not the model's own level, makes it a warning
  const bySignal = await read('warn-signal', { ...doc, kind: 'message', scam_risk: { level: 'low', reasons: [], signals: ['short_url'] } }, refused);
  assert.equal(bySignal.code, 200); assert.equal(bySignal.body.scam.level, 'high'); assert.equal(bySignal.calls, 1);

  // a plain bill keeps what was sure; the amount the second reading was to confirm is not passed on, in no sentence either
  for (const [name, second] of [['refused', refused], ['timeout', timedOut]]) {
    const r = await read(`bill-${name}`, doc, second);
    assert.equal(r.code, 200, name); assert.equal(r.body.status, 'check'); assert.match(r.body.retake_hint, /금액은 기관에 확인/);
    assert.equal(r.body.amount.value, null); assert.equal(r.body.amount.certain, false); assert.deepEqual(r.body.verify.amount, { quote: false, twice: false });
    assert.equal(r.body.due.date, DUE); assert.equal(r.body.due.certain, true);
    assert.deepEqual(r.body.actions, ['자동이체도 돼요.']);
    assert.ok(r.body.checks.includes('금액: 한 번 더 읽지 못해 확실하지 않아요.')); assert.ok(!r.body.checks.some((c) => /^기한: 한 번 더/.test(c)));
  }
  // the same for a due date
  const dueOnly = await read('bill-due', { ...doc, amount_krw: { ...doc.amount_krw, confidence: 'high' }, due_date: { ...doc.due_date, confidence: 'medium' } }, refused);
  assert.equal(dueOnly.code, 200); assert.equal(dueOnly.body.due.date, null); assert.equal(dueOnly.body.due.certain, false); assert.equal(dueOnly.body.amount.value, 58320);

  // unchanged: a first reading that fails is still a failure, and a second one that comes back still confirms
  const none = await read('first-fails', { broken: true }, refused).catch(() => ({ code: 'threw' }));
  assert.equal(none.code, 502);
  const agreed = await read('agrees', doc, () => answer({ due_date: doc.due_date, amount_krw: doc.amount_krw }));
  assert.equal(agreed.code, 200); assert.equal(agreed.calls, 2); assert.equal(agreed.body.amount.value, 58320); assert.equal(agreed.body.verify.amount.twice, true);

  globalThis.fetch = keptFetch;
  if (keptKey === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = keptKey;
}
console.log('second reading failure checks ok');

// ---- a read-out cut off by the lock screen, taken up again on another day (#26). The app's own queue (tell, leftApp,
// refreshToday, the return to the page) runs here with a fake voice and a fake day; the voice gets sentences, no sound ----
{
  const { readFileSync } = await import('node:fs');
  const js = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  await import('../public/core.js'); const C = globalThis.onsoriCore;
  const between = (from, to) => { const a = js.indexOf(from), b = js.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return js.slice(a, b); };
  const code = [
    between('const later = [];', 'function unlockSpeech()'), between('let stamp = null;', 'setInterval(refreshToday'),
    between('function leftApp()', "document.addEventListener('visibilitychange'"), between("document.addEventListener('visibilitychange'", "document.querySelectorAll('[data-sample]')"),
  ].join('\n');
  // opens a reading on `day` and reads it aloud; cut(at, back) locks the screen in sentence `at` and returns on the day `back`
  const page = (reading, day, make = (d) => C.speech(d)) => {
    let today = day, heard = [], visibility;
    const document = { hidden: false, activeElement: { closest: () => null }, addEventListener: (_, run) => { visibility = run; } };
    const speechSynthesis = { speak: (u) => heard.push(u), cancel: () => { heard = []; } };
    const app = new Function('document', 'window', 'speechSynthesis', 'core', 'todaySeoul', 'reading', `
      let scene = 0, rate = 1, koVoice = null, shown = 'result', busy = false, job = null, current = reading;
      const navigator = {}, autoread = { checked: true }, $ = () => ({ hidden: true, focus() {} }), setTimeout = () => 0, clearTimeout = () => {};
      const SpeechSynthesisUtterance = function (text) { this.text = text; };
      const say = () => {}, announce = () => {}, clearLive = () => {}, draw = () => {}, fitBar = () => {}, signal = () => 0, resumeAudio = () => {};
      ${code}
      stamp = { read: reading, sent: todaySeoul(), at: todaySeoul(), day: todaySeoul() };
      return { tell, current: () => current };`)(document, { speechSynthesis }, speechSynthesis, C, () => today, reading);
    app.tell(() => make(app.current()));
    const said = () => heard.map((u) => u.text);
    return { said, cut(at, back) {
      heard.slice(0, at + 1).forEach((u) => u.onstart?.()); // the last one has begun and not ended
      document.hidden = true; visibility();
      assert.deepEqual(said(), [], 'nothing is said while the page is away');
      today = back; document.hidden = false; visibility();
      return said();
    } };
  };
  const DAY = '2027-03-10', NEXT = '2027-03-11', PASSED = '기한이 지났어요.';
  const bill = {
    status: 'ok', today: DAY, doc_type: '공과금 고지서', sender: '한빛전력공사(가상)', summary: '한빛전력공사에서 보낸 12월 전기요금 고지서예요.',
    actions: ['2027년 3월 10일까지 전기요금 58,320원을 내세요.', '자동이체를 신청하면 다음 달부터 따로 내지 않아도 돼요.', '궁금한 점은 고객센터 1588-0000으로 문의하세요.'],
    due: { date: DAY, certain: true, dday: 0, overdue: false }, amount: { value: 58320, certain: true }, phone: '1588-0000', how_to: null, disability_note: null,
    scam: { level: 'low', signals: [], reasons: [] }, checks: [], verify: {},
  };
  const whole = page(bill, DAY).said(), late = page(C.recount(bill, NEXT), NEXT).said();
  assert.equal(whole.length, 7); assert.ok(late.includes(PASSED));

  // the deadline passed while the screen was locked: wherever it was cut, that is heard, once, and no request to pay is
  for (let at = 0; at < whole.length; at++) {
    const heard = page(bill, DAY).cut(at, NEXT);
    assert.equal(heard.filter((s) => s === PASSED).length, 1, `cut in "${whole[at]}"`);
    assert.ok(!heard.some((s) => /내세요|자동이체/.test(s)), `cut in "${whole[at]}"`);
  }
  // cut before the to-dos it goes on from the same sentence, cut in them it starts at their heading: the rest is not said over
  for (let at = 0; at < whole.length; at++) assert.deepEqual(page(bill, DAY).cut(at, NEXT), late.slice(Math.min(at, late.indexOf('해야 할 일.'))), `cut in "${whole[at]}"`);
  // cut again on the way, before the notice or after it: heard in what follows, and not said over on the same day
  const twice = page(bill, DAY); twice.cut(6, NEXT);
  assert.deepEqual(twice.cut(1, NEXT), late.slice(4)); assert.deepEqual(twice.cut(1, NEXT), late.slice(5));

  // a longer summary and the note on disability support are gone the next day: what comes before the to-dos is counted back from them
  const job = { ...bill, doc_type: '채용공고', summary: '가상복지재단에서 사무 보조 직원을 뽑아요. 근무지는 가상시예요.', disability_note: '장애인 우대예요. 가산점이 있어요.' };
  const jobSaid = page(job, DAY).said(), dueAt = jobSaid.findIndex((s) => s.startsWith('마감은'));
  assert.match(page(job, DAY).cut(dueAt, NEXT)[0], /^마감은 2027년 3월 10일, 기한이 1일 지났어요\.$/);
  assert.match(page(job, DAY).cut(dueAt + 1, NEXT)[0], /^금액은/);
  assert.equal(page(job, DAY).cut(1, NEXT)[0], page(C.recount(job, NEXT), NEXT).said()[0]);
  // no to-dos at all before: the same, counted from the end
  for (const at of [0, 1, 2]) assert.deepEqual(page({ ...bill, actions: [] }, DAY).cut(at, NEXT), late.slice(at));

  // unchanged: on from the sentence it was cut in on the same day, on a new day before the deadline, and once it had already passed
  const early = { ...bill, due: { ...bill.due, date: '2027-03-20', dday: 10 } }, over = C.recount(bill, NEXT);
  for (let at = 0; at < whole.length; at++) {
    assert.deepEqual(page(bill, DAY).cut(at, DAY), whole.slice(at));
    assert.deepEqual(page(early, DAY).cut(at, NEXT), page(C.recount(early, NEXT), NEXT).said().slice(at));
    assert.deepEqual(page(over, NEXT).cut(at, '2027-03-12'), page(C.recount(bill, '2027-03-12'), '2027-03-12').said().slice(at));
  }
  // the digits read slowly name no day count: on from the same one
  const slow = page(bill, DAY, (d) => C.digits(d)).said();
  assert.deepEqual(page(bill, DAY, (d) => C.digits(d)).cut(1, NEXT), slow.slice(1));
  // a scam warning starts over, whatever the day
  for (const level of ['high', 'medium']) {
    const scam = { ...bill, scam: { level, signals: ['money_request'], reasons: [] } }, warning = page(scam, DAY).said();
    for (const back of [DAY, NEXT]) assert.deepEqual(page(scam, DAY).cut(3, back), warning, `${level} ${back}`);
  }
}
console.log('read-out resumed on another day checks ok');

// ---- 일정 등록 once every alarm in the file has passed (#29). The button's own code and ics() run here at fixed times ----
{
  const { readFileSync } = await import('node:fs');
  const js = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  await import('../public/core.js'); const C = globalThis.onsoriCore;
  const between = (from, to) => { const a = js.indexOf(from), b = js.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return js.slice(a, b); };
  const code = [between('function ics(d)', '\n// RFC 5545 text'), between('const esc = ', '\n// RFC 5545 folding'), between('function fold(line)', '\n}\n') + '\n}',
    between('const confirmMsg = ', '\n'), between("$('b-ics').addEventListener('click'", '\nlet copyTaps')].join('\n');
  // presses the button at `now` (Korean time) for a paper due on `due`
  const press = (now, due, hidden = false) => {
    const at = Date.parse(`${now}:00+09:00`), files = [], said = { screen: [], voice: [] };
    class Clock extends Date { constructor(...a) { super(...(a.length ? a : [at])); } static now() { return at; } }
    let click;
    new Function('Date', 'document', 'URL', 'Blob', 'core', '$', 'said', 'current', `
      const SERVICE_NAME = '온소리', refreshToday = () => {}, setTimeout = () => {}, say = (m) => said.screen.push(m), tell = (m) => said.voice.push(m.voice);
      ${code}`)(Clock, { createElement: () => ({ click() { files.push(this); } }) }, { createObjectURL: (b) => b.text, revokeObjectURL() {} },
      class { constructor(parts) { this.text = parts.join(''); } }, C, () => ({ hidden, addEventListener: (_, run) => { click = run; } }), said,
      { doc_type: '채용공고', sender: '가상복지재단', summary: '직원을 뽑아요.', actions: ['지원서를 내세요.'], due: { date: due, certain: true } });
    click();
    const text = files[0]?.href || '', start = text.match(/DTSTART:(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z/)?.slice(1).map(Number);
    const left = start && [...text.matchAll(/TRIGGER:-P(\d+)D/g)].map(([, n]) => Date.UTC(start[0], start[1] - 1, ...start.slice(2)) - n * 86400000).filter((t) => t > at).length;
    return { files, text, said, left };
  };
  const HOW = '일정 파일을 만들었어요. 파일을 열어 캘린더에 추가해야 알림이 와요.', PASSED = '일정 파일을 만들었어요. 알림 시각은 모두 지났어요.';
  const DUE = '2026-12-31';
  // [saved at, alarms still ahead in the file, what is shown and spoken]
  for (const [now, left, msg] of [['2026-12-28T08:59', 2, HOW], ['2026-12-28T09:00', 1, HOW], ['2026-12-30T08:59', 1, HOW],
    ['2026-12-30T09:00', 0, PASSED], ['2026-12-30T12:00', 0, PASSED], ['2026-12-31T00:00', 0, PASSED], ['2026-12-31T23:59', 0, PASSED]]) {
    const r = press(now, DUE);
    assert.equal(r.left, left, now); // counted from the file itself, so the words cannot drift from its alarms
    assert.deepEqual(r.said, { screen: [msg], voice: [msg] }, now);
    // the entry is saved all the same: 09:00 Korean time on the due date, three days and one day before
    assert.equal(r.files.length, 1, now); assert.equal(r.files[0].download, 'reminder.ics');
    assert.match(r.text, /\r\nDTSTART:20261231T000000Z\r\n/); assert.deepEqual(r.text.match(/TRIGGER:\S+/g), ['TRIGGER:-P3D', 'TRIGGER:-P1D']);
  }
  // over the end of a month and of a year
  assert.deepEqual(press('2027-02-28T08:59', '2027-03-01').said.voice, [HOW]); assert.deepEqual(press('2027-02-28T09:00', '2027-03-01').said.voice, [PASSED]);
  assert.deepEqual(press('2026-12-31T08:59', '2027-01-01').said.voice, [HOW]); assert.deepEqual(press('2026-12-31T09:00', '2027-01-01').said.voice, [PASSED]);
  // the button has just gone (the deadline passed): no file and no words
  const gone = press('2027-01-01T00:00', DUE, true);
  assert.equal(gone.files.length, 0); assert.deepEqual(gone.said, { screen: [], voice: [] });
}
console.log('calendar alarms already passed checks ok');

// ---- a sample whose download does not end (#30). The sample button, analyze and the job run here with fake requests and a fake clock ----
{
  const { readFileSync } = await import('node:fs');
  const js = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  await import('../public/core.js'); const C = globalThis.onsoriCore;
  const between = (from, to) => { const a = js.indexOf(from), b = js.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return js.slice(a, b); };
  const code = [between('const job = core && core.jobs();', '\n// Android back'), between('function loadingError(', '\n// Nothing of a paper'),
    between('const told = ', "$('b-cancel').addEventListener"), between("document.querySelectorAll('[data-sample]').forEach", '\n// confirmation under')].join('\n');
  const settle = () => new Promise((done) => { setImmediate(done); });
  // obeys: the request ends when its signal is aborted, as a browser's does; else it goes on and may still answer later
  const open = (obeys) => {
    let now = 0, id = 0;
    const timers = new Map(), els = {}, requests = [], shown = [], drawn = [], press = {};
    const el = (name) => (els[name] ??= { hidden: true, textContent: '', dataset: {}, focus() {}, removeAttribute() {} });
    const buttons = ['1-electric.png', '2-health.png'].map((sample) => ({ dataset: { sample }, addEventListener: (_, run) => { press[sample] = run; } }));
    const fetch = (url, { method = 'GET', signal } = {}) => new Promise((answer, fail) => {
      requests.push({ url, method, signal, answer, fail });
      if (obeys) signal?.addEventListener('abort', () => fail(new DOMException('aborted', 'AbortError')));
    });
    const app = new Function('core', 'document', '$', 'fetch', 'setTimeout', 'clearTimeout', 'shown', 'drawn', `
      let busy = false; const TITLES = {}, navigator = { onLine: true }, wake = () => {}, unlockSpeech = () => {}, tell = () => {}, closeCamera = () => {}, clearInterval = () => {};
      const show = (name) => { shown.push(name); }, showLoading = () => { show('loading'); $('loading-error').hidden = true; }, wipe = () => { lastBlob = null; $('loading-msg').textContent = ''; };
      const toJpeg = async (b) => ({ dataUrl: 'data:' + b, base64: b }), seen = (run) => run(), todaySeoul = () => '2026-12-30', render = (d) => { drawn.push(d.summary); };
      ${code}
      return { analyze, cancel: end, busy: () => busy };`)(C, { querySelectorAll: () => buttons }, el, fetch,
      (run, ms) => { timers.set(++id, { run, at: now + ms }); return id; }, (n) => { timers.delete(n); }, shown, drawn);
    return {
      app, requests, shown, drawn, el,
      waits: () => [...timers.values()].map((t) => t.at - now),
      sent: () => requests.filter((r) => r.method === 'POST'),
      async pick(sample) { press[sample](); await settle(); return requests.at(-1); },
      async pass(ms) { now += ms; for (const [n, t] of [...timers]) if (t.at <= now) { timers.delete(n); t.run(); } await settle(); },
    };
  };
  const file = (name) => ({ ok: true, blob: async () => name }), READING = { summary: '읽었어요.', actions: [], due: {}, amount: {}, scam: {} };
  const TOO_LONG = '견본 파일을 받는 데 너무 오래 걸려요. 견본을 다시 골라 주세요. 처음으로 버튼을 눌러 돌아가 주세요.';

  for (const obeys of [true, false]) {
    // a download that arrives in time: read as before, under the reading's own 55 s
    let p = open(obeys), get = await p.pick('2-health.png');
    assert.equal(get.url, 'samples/2-health.png'); assert.deepEqual(p.waits(), [15000]);
    await p.pass(14999); assert.equal(p.el('loading-error').hidden, true); assert.equal(p.sent().length, 0);
    get.answer(file('health')); await settle();
    assert.equal(p.sent().length, 1); assert.match(JSON.stringify(p.sent()[0].url), /\/api\/analyze/); assert.deepEqual(p.waits(), [55000]);
    await p.pass(20000); assert.equal(p.sent()[0].signal.aborted, false, 'the limit on the download is over once the file is here');
    p.sent()[0].answer({ ok: true, status: 200, json: async () => READING }); await settle();
    assert.deepEqual(p.drawn, ['읽었어요.']); assert.deepEqual(p.waits(), []); assert.equal(p.app.busy(), false);

    // no answer, and an answer whose file never ends: at 15 s the download is stopped and the user is asked to choose again
    for (const half of [false, true]) {
      p = open(obeys); get = await p.pick('2-health.png');
      let finish; if (half) { get.answer({ ok: true, blob: () => new Promise((done, stop) => { finish = done; if (obeys) get.signal.addEventListener('abort', () => stop(new Error())); }) }); await settle(); }
      await p.pass(15000);
      assert.equal(get.signal.aborted, true); assert.equal(p.el('loading-error').hidden, false); assert.equal(p.el('loading-msg').textContent, TOO_LONG);
      assert.equal(p.el('b-retry').hidden, true); assert.equal(p.app.busy(), false); assert.deepEqual(p.waits(), []);
      // another sample is chosen, and then the first file comes: it is not read and the new job goes on as it was
      const next = await p.pick('1-electric.png'), screens = p.shown.length;
      if (half) finish('health'); else get.answer(file('health'));
      await settle();
      assert.equal(p.sent().length, 0); assert.equal(p.shown.length, screens); assert.equal(p.el('loading-error').hidden, true); assert.equal(next.signal.aborted, false);
      next.answer(file('electric')); await settle();
      assert.equal(p.sent().length, 1); assert.match(p.requests.at(-1).url, /analyze/);
    }

    // cancelled by hand: the download is stopped, and neither its file nor its time limit reaches the next job
    p = open(obeys); get = await p.pick('2-health.png');
    await p.pass(10000); p.app.cancel(); await settle();
    assert.equal(get.signal.aborted, true);
    const next = await p.pick('1-electric.png'), screens = p.shown.length;
    get.answer(file('health')); await settle(); await p.pass(14999);
    assert.equal(p.sent().length, 0); assert.equal(p.shown.length, screens); assert.equal(next.signal.aborted, false); assert.equal(p.el('loading-error').hidden, true);
    await p.pass(1); assert.equal(p.el('loading-msg').textContent, TOO_LONG); // its own 15 s, from its own start
  }

  // unchanged: a sample that is missing or refused is said at once, and a photo of the user's own has no download to wait for
  let p = open(true); (await p.pick('2-health.png')).answer({ ok: false }); await settle();
  assert.match(p.el('loading-msg').textContent, /^견본 파일을 불러오지 못했어요\. 다른 견본으로 해 주세요\./); assert.deepEqual(p.waits(), []);
  p = open(true); p.app.analyze('photo'); await settle();
  assert.deepEqual(p.waits(), [55000]); await p.pass(55000);
  assert.match(p.el('loading-msg').textContent, /^시간이 너무 오래 걸려요\. 잠시 후 다시 해 주세요\. 다시 해 보기/);
  assert.equal(C.failText({ kind: 'sample', timedOut: true }), '견본 파일을 받는 데 너무 오래 걸려요. 견본을 다시 골라 주세요.');
}
console.log('sample download time limit checks ok');
