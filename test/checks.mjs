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
assert.equal(noAmount.status, 'check'); assert.equal(noAmount.amount.certain, false);
assert.equal(assemble({ ...base, doc_type: '채용공고', amount_krw: { value: null, evidence_quote: null, confidence: 'high' } }, null, '2026-11-23').status, 'ok');

// overdue: no dated instruction survives
const overdue = assemble({ ...base, actions: ['12월 10일까지 58,320원을 내세요.', '2026. 12. 10.까지 은행에 내세요.', '자동이체도 돼요.'],
  how_to_pay_or_apply: '12월 10일까지 은행에서 내세요. 자동이체도 돼요.' }, null, '2026-12-12');
assert.deepEqual(overdue.actions, ['기한이 지났어요. 기관에 문의하세요.', '자동이체도 돼요.']);
assert.equal(overdue.how_to, '기한이 지났어요. 기관에 문의하세요. 자동이체도 돼요.');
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
