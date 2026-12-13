// Self-check for the deterministic checks in api/analyze.js. Run: node test/checks.mjs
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
assert.equal(scam2.scam.reasons[0], '문의 ***-****-1234');
const blurry = assemble({ ...base, image_quality: { ok: false, problem: 'p', retake_hint: '아래쪽이 잘렸어요.' } }, null, '2026-11-23');
assert.equal(blurry.status, 'retake'); assert.equal(blurry.retake_hint, '아래쪽이 잘렸어요.');
const late = assemble(base, null, '2026-12-12');
assert.equal(late.due.overdue, true);

// numbers: 만원, full-width digits, two-digit years, month/day
assert.ok(amountMatches(120000, '납부금액 12만원'));
assert.ok(amountMatches(123000, '12만 3,000원'));
assert.ok(amountMatches(52340, '５２，３４０원'));
assert.ok(!amountMatches(12000, '12만원'));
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
// round 2: a clean bill with no amount stays ok (a tax notice may print none); only a retake makes it uncertain
assert.equal(noAmount.status, 'ok'); assert.equal(noAmount.amount.certain, true); assert.ok(noAmount.actions.length);
const noAmountBlur = assemble({ ...base, amount_krw: { value: null, evidence_quote: null, confidence: 'medium' }, image_quality: { ok: false, problem: 'p', retake_hint: 'h' } }, null, '2026-11-23');
assert.equal(noAmountBlur.status, 'retake'); assert.equal(noAmountBlur.amount.certain, false);
assert.equal(assemble({ ...base, doc_type: '채용공고', amount_krw: { value: null, evidence_quote: null, confidence: 'high' } }, null, '2026-11-23').status, 'ok');

// overdue: no dated instruction survives
const overdue = assemble({ ...base, actions: ['12월 10일까지 58,320원을 내세요.', '2026. 12. 10.까지 은행에 내세요.', '자동이체도 돼요.'],
  how_to_pay_or_apply: '12월 10일까지 은행에서 내세요. 자동이체도 돼요.' }, null, '2026-12-12');
assert.deepEqual(overdue.actions, ['기한이 지났어요. 기관에 문의하세요.', '자동이체도 돼요.']);
assert.equal(overdue.how_to, '자동이체도 돼요.'); // round 3: the fixed line lives in the to-do list only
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
  await handler({ method: 'POST', headers: { 'x-forwarded-for': ip }, body: { image: 'AAAA', media_type: 'image/jpeg' } }, res);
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
console.log('checks ok');

// ---- round 2 (re-verification inputs) ----
{
  const { dateMatches: dm, mentionsDate, mask: mk, verifiedPhone: vp, assemble: as, post } = await import('../api/analyze.js');
  // 1. yearless dates only vouch for the next occurrence within a year, and fractions are not dates
  assert.equal(dm('2025-12-10', '12/10까지', '2026-11-30'), false);
  assert.equal(dm('2026-12-10', '12/10까지', '2026-11-30'), true);
  assert.equal(dm('2027-01-10', '1월 10일', '2026-11-30'), true);
  assert.equal(dm('2026-11-15', '11월 15일', '2026-11-30'), true); // round 3: a recently passed yearless date stays passed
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

  // 2. the verified contact survives masking whole
  assert.equal(mk('문의 0507-1234-5678', '0507-1234-5678'), '문의 0507-1234-5678');
  assert.equal(mk('문의 +82-10-1234-5678', '+82-10-1234-5678'), '문의 +82-10-1234-5678');
  const c1 = as({ ...yearless, due_date: { value: '2026-12-10', evidence_quote: '2026.12.10', confidence: 'high' },
    contact_phone: { value: '0507-1234-5678', evidence_quote: '문의 0507-1234-5678', confidence: 'high' } }, null, '2026-11-30');
  assert.equal(c1.phone, '0507-1234-5678');
  const c2 = as({ ...yearless, due_date: { value: '2026-12-10', evidence_quote: '2026.12.10', confidence: 'high' },
    contact_phone: { value: '+82-10-1234-5678', evidence_quote: '+82-10-1234-5678', confidence: 'high' } }, null, '2026-11-30');
  assert.equal(c2.phone, '+82-10-1234-5678');

  // 3. phone shapes; trailing numbers are not absorbed
  assert.equal(vp('1600-0000 24시간', '고객센터 1600-0000 24시간 상담'), '1600-0000');
  assert.equal(vp('02-123-4567 09:00~18:00', '문의 02-123-4567 09:00~18:00'), '02-123-4567');
  assert.equal(vp('126', '국세청 126'), '126');
  assert.equal(vp('1355', '국민연금 1355'), '1355');
  assert.equal(vp('126', '요금 1,126원'), null);
  assert.equal(vp('(02)123-4567', '(02)123-4567'), '(02)123-4567');
  { const t = Date.now(); mk('a-'.repeat(10000) + 'b', null, true); mk('a-'.repeat(10000)); assert.ok(Date.now() - t < 300, 'link regex must stay linear'); }
  assert.equal(vp('010-1234-5678', '문의 010-1234-5679'), null);

  // 4. full-width digits count as digits in the uncertain-number filter
  const fw = as({ ...yearless, due_date: { value: '2026-12-10', evidence_quote: '2026.12.10', confidence: 'high' },
    amount_krw: { value: 5000, evidence_quote: '4,000원', confidence: 'high' }, actions: ['５,０００원을 내세요.', '기관에 문의하세요.'] }, null, '2026-11-30');
  assert.deepEqual(fw.actions, ['기관에 문의하세요.']);

  // 5. overdue: only sentences about the due date (or "N일까지") are replaced; a later seizure date stays
  assert.equal(mentionsDate('10일까지 내세요.', '2026-11-10'), true);
  assert.equal(mentionsDate('12.10까지 내세요.', '2026-12-10'), true);
  assert.equal(mentionsDate('12월 20일 이후 압류될 수 있어요.', '2026-12-10'), false);
  const od = as({ ...yearless, summary: '11월 10일까지 내야 하는 고지서예요.',
    due_date: { value: '2026-11-10', evidence_quote: '2026.11.10', confidence: 'high' },
    actions: ['11월 10일까지 5,000원을 내세요.', '10일까지 못 내면 연체료가 붙어요.', '12월 20일 이후 압류될 수 있어요.'] }, null, '2026-11-30');
  assert.equal(od.due.overdue, true);
  assert.deepEqual(od.actions, ['기한이 지났어요. 기관에 문의하세요.', '12월 20일 이후 압류될 수 있어요.']);
  assert.equal(od.summary, 'S에서 보낸 공과금 고지서예요.'); // round 3: the fixed line is said once, in the to-do list

  // 6. no amount on a clean tax notice: ok, to-dos kept
  const tax = as({ ...yearless, doc_type: '세금·보험료', due_date: { value: '2026-12-10', evidence_quote: '2026.12.10', confidence: 'high' },
    amount_krw: { value: null, evidence_quote: null, confidence: 'high' } }, null, '2026-11-30');
  assert.equal(tax.status, 'ok'); assert.ok(tax.actions.length);

  // 8. masking: no false links or IDs on amounts; scam links masked even without a path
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

  // 9. scam medium/high: phone numbers and links never reach the to-do list
  const sc = as({ ...yearless, scam_risk: { level: 'medium', reasons: ['r'] }, due_date: { value: null, evidence_quote: null, confidence: 'high' },
    amount_krw: { value: null, evidence_quote: null, confidence: 'high' }, doc_type: '등기·택배 안내',
    actions: ['070-1234-5678로 전화하세요.', 'dlv-kr.top 에서 신청하세요.', '1588-0000으로 확인하세요.'] }, null, '2026-11-30');
  assert.ok(sc.actions.every((a) => !/\d{3,}/.test(a) && !/dlv-kr/.test(a)), JSON.stringify(sc.actions));

  // 7. shared deadline: with under 10 s left the retry is skipped
  const realFetch2 = globalThis.fetch; let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response('{}', { status: 503 }); };
  calls = 0; await post('{}', Date.now() + 5000); assert.equal(calls, 1);
  calls = 0; await post('{}', Date.now() + 40000); assert.equal(calls, 2);
  await assert.rejects(post('{}', Date.now() - 1), { name: 'TimeoutError' });
  globalThis.fetch = realFetch2;
}
console.log('round 2 checks ok');

// ---- round 3 (final verification inputs) ----
{
  const { dateMatches: dm, mask: mk, verifiedPhone: vp, amountMatches: am, assemble: as } = await import('../api/analyze.js');
  // 1. short-number fallback never verifies a fragment of a longer number
  assert.equal(vp('0505-123-4567', '문의 0505-123-4567'), '0505-123-4567');
  assert.equal(vp('0503-1234-5678', '문의 0503-1234-5678'), '0503-1234-5678');
  assert.equal(vp('1577 - 1234', '문의 1577 - 1234'), null);
  assert.equal(vp('T.02-123-4567', 'T.02-123-4567'), '02-123-4567');
  assert.equal(vp('02-123-4567', 'TEL.02-123-4567'), '02-123-4567');
  assert.equal(vp('123', '문의 0505-123-4567'), null);
  assert.equal(vp('1355', '국민연금 1355'), '1355');
  for (const v of ['0505-123-4567', '0503-1234-5678', 'T.02-123-4567']) assert.ok(!['123', '1234'].includes(vp(v, `문의 ${v}`)));

  // 2. yearless dates: allow-listed shapes only, -60..+180 days, a passed one stays passed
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

  // 3. 원본/원래 is not the currency: IDs next to it are still masked
  assert.equal(mk('주민등록번호 991231-1234567 원본 지참'), '주민등록번호 991231-******* 원본 지참');
  assert.equal(mk('계좌 110-123-456789 원래 계좌'), '계좌 ********6789 원래 계좌');
  assert.equal(mk('보증금 100000-5000000원'), '보증금 100000-5000000원');

  // 5. overdue: the fixed line appears once; summary falls back to sender + type
  const od3 = as({ ...base3, summary: '11월 29일까지 내야 해요.', how_to_pay_or_apply: '11월 29일까지 은행에 내세요.' }, null, T);
  const all = [od3.summary, od3.how_to || '', ...od3.actions].join(' ');
  assert.equal(all.split('기한이 지났어요').length - 1, 1);
  assert.equal(od3.summary, 'S에서 보낸 공과금 고지서예요.'); assert.equal(od3.how_to, null);

  // 6. 만-amount parsing stays linear on long digit runs
  { const t = Date.now(); am(1, '1,'.repeat(20000) + '만'); am(1, '1'.repeat(40000) + '만'); assert.ok(Date.now() - t < 300, 'man regex must stay linear'); }
  assert.equal(am(120000, '12만원'), true); assert.equal(am(123000, '12만 3,000원'), true);
  assert.equal(am(120000, '12 만료일'), false); assert.equal(am(100000, '납부기한 12.10 만기'), false); assert.equal(am(50012, '5만 12월 10일'), false);
}
console.log('round 3 checks ok');

// ---- round 4 ----
{
  const { dateMatches: dm, mask: mk, verifiedPhone: vp, amountMatches: am } = await import('../api/analyze.js');
  const T = '2026-11-30';
  // 1. no phone match starting right after "digit-" or "digit."
  assert.equal(vp('010-15881234', '담당자 010-15881234'), null);
  assert.equal(vp('0303-1588-1234', '0303-1588-1234'), null);
  // 2. label before or time/weekday after makes a yearless M/D a date
  assert.equal(dm('2026-12-20', '납부기한 12/20', T), true);
  assert.equal(dm('2026-12-20', '12/20 18시까지', T), true);
  assert.equal(dm('2026-12-20', '납기일 12.20', T), true);
  assert.equal(dm('2026-12-20', '12. 20.(일)', T), true);
  assert.equal(dm('2027-02-03', '2/3 이상', T), false);
  assert.equal(dm('2027-01-03', '분납 1/3회차', T), false);
  // 3. 만 + 천
  assert.equal(am(52000, '5만2천원'), true); assert.equal(am(35000, '3만5천원'), true);
  assert.equal(am(120000, '12 만료일'), false);
  // 4. 원금/원서/원리금/원장 are not the currency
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
console.log('round 4 checks ok');

// ---- visual review fixes ----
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
console.log('visual review checks ok');

// ---- frontend audit: an unconfirmed value leaves no quote behind ----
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
console.log('frontend audit checks ok');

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
  assert.deepEqual(badge(1), { text: 'D-1', sr: '1일 남음', tone: 'warning' });
  assert.deepEqual(badge(0), { text: '오늘까지', sr: '오늘까지', tone: 'warning' });
  assert.deepEqual(badge(-10), { text: '기한 지남', sr: '기한이 10일 지남', tone: 'danger' });
  assert.deepEqual(badge(-2, '마감'), { text: '마감 지남', sr: '마감이 2일 지남', tone: 'danger' });
  assert.equal(badge(null), null);
}
console.log('glance badge checks ok');

// ---- regression fixes: poor photo badges, check lines, date normalization ----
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
console.log('regression checks ok');

// ---- mobile / blind UX audit ----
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
console.log('mobile ux checks ok');

// ---- camera assist: analyzeFrame / sharpness / readyToShoot on synthetic frames (public/frame.js) ----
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
}
console.log('camera frame checks ok');

// ---- camera assist: what "사진 찍기" does when the camera cannot open ----
{
  await import('../public/frame.js');
  const plan = globalThis.onsoriCameraPlan;
  assert.equal(plan({ hasGetUserMedia: false }), 'file-now'); // still inside the tap
  assert.equal(plan({ hasGetUserMedia: true }), 'camera');
  assert.equal(plan({ hasGetUserMedia: true, failed: true }), 'fallback-button'); // never auto-open the file input later
}
console.log('camera fallback checks ok');

// ---- low-vision redesign: display preferences (public/prefs.js, shared with the page) ----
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

// ---- low-vision redesign: static checks on the page, the stylesheet and the script ----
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

  // settings: three text sizes, three themes, reading speed in settings and on the result, auto-read in two places
  const values = (name) => [...html.matchAll(new RegExp(`value="([^"]+)" data-choice="${name}"`, 'g'))].map((m) => m[1]);
  assert.deepEqual(values('text'), globalThis.onsoriPrefs.TEXT);
  assert.deepEqual(values('theme'), globalThis.onsoriPrefs.THEME);
  assert.deepEqual(values('rate'), ['0.8', '1', '1.25', '0.8', '1', '1.25']);
  assert.equal(html.split('data-pref="autoread"').length - 1, 2);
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
console.log('low-vision static checks ok');
