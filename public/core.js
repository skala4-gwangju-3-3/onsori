// Decisions the page makes, kept apart from the DOM so npm test can run them: what a reading shows and says and in
// what order (danger first), which day it is for a reading and what changes once its deadline has passed, where a
// number may wrap, which tap is the second of a double tap, the life of one photo's job, the order of history steps,
// and the words for a failure.
// A classic script (sets a global), like prefs.js.
(() => {
  const DOC_TYPES = ['공과금 고지서', '세금·보험료', '등기·택배 안내', '채용공고', '기타'];

  // Scam risk (high or medium): every word on the screen and in the voice comes from this table. Nothing the model
  // wrote (summary, to-dos, reasons, quotes, sender, the inquiry draft) is shown or spoken, so an amount or a rushed
  // deadline from the paper cannot come back through free text.
  const SAFE = {
    high: {
      title: '사기일 수 있어요',
      lead: '사기에서 자주 쓰는 방식과 닮았어요. 금액과 기한은 알려 드리지 않아요.',
      actions: ['적힌 링크를 누르지 마세요.', '적힌 번호로 전화하지 마세요.', '돈을 보내거나 결제하지 마세요.', '기관의 공식 번호를 직접 찾아 확인하세요.'],
    },
    medium: {
      title: '주의가 필요해요',
      lead: '확실하지 않지만 사기와 닮은 점이 있어요. 금액과 기한은 알려 드리지 않아요.',
      actions: ['링크를 누르거나 전화하기 전에 기관의 공식 번호를 직접 찾아 확인하세요.', '확인하기 전에는 돈을 보내거나 결제하지 마세요.'],
    },
  };
  const RISK_RETAKE = { title: '사진이 또렷하지 않아요', hint: '다시 찍으면 더 정확하게 살펴볼 수 있어요.', shoot: true };
  const RISK_CHECK = '사기 위험이 있어 금액과 기한은 보여 드리지 않아요.';
  const RISK_CLOSING = '금액과 기한은 읽어 드리지 않아요.';
  const RISK_INQUIRY = '안녕하세요. 저는 시각장애가 있어 서류를 직접 확인하기 어렵습니다. 귀 기관 이름으로 온 안내를 받았는데 진짜인지 확인하고 싶습니다. 제 앞으로 보낸 안내가 실제로 있는지 알려 주시면 감사하겠습니다.';
  const OVERDUE = '기한이 지났어요. 기관에 문의하세요.'; // the server's line for a passed deadline (api/analyze.js)
  const OVERDUE_BILL = '금액이 달라졌을 수 있으니 내기 전에 기관에 확인하세요.'; // ours, for a bill: a late fee changes what is owed
  const BILLS = ['공과금 고지서', '세금·보험료'];

  // Formatting
  const won = (n) => `${n.toLocaleString('ko-KR')}원`;
  function dateKo(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return `${y}년 ${m}월 ${d}일`;
  }
  function ddayKo(due) {
    if (due.dday === null || due.dday === undefined) return '';
    if (due.overdue) return `기한이 ${-due.dday}일 지났어요`;
    if (due.dday === 0) return '오늘까지예요';
    return `${due.dday}일 남았어요`;
  }
  const DIGIT = ['공', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'];
  const spell = (s) => [...String(s)].map((c) => (/\d/.test(c) ? DIGIT[c] : c === '-' ? ', ' : c)).join(' ');

  // What the result screen shows, top to bottom. first: where focus lands, which is also the first thing to act on:
  // the scam warning, else the retake / ask-the-institution box, else the title.
  function view(d) {
    const level = d.scam && d.scam.level;
    const risk = level === 'high' || level === 'medium' ? level : null;
    const type = DOC_TYPES.includes(d.doc_type) ? d.doc_type : '기타'; // one of five fixed names, never free text
    const base = { risk, title: type === '기타' ? '읽은 서류' : type, job: type === '채용공고' };
    if (risk) {
      return {
        ...base, first: 'scam', scam: { title: SAFE[risk].title, lead: SAFE[risk].lead },
        notice: d.status === 'retake' ? RISK_RETAKE : null,
        actions: SAFE[risk].actions, summary: '', sender: '', how: '', disability: '', phone: '',
        glance: false, photo: false, canIcs: false, inquiry: d.inquiry_message ? RISK_INQUIRY : '', checks: [RISK_CHECK],
      };
    }
    // retake: the photo is poor; check: the photo is fine but a number did not match, so ask the institution
    const notice = d.status === 'ok' ? null
      : { title: d.status === 'check' ? '기관에 확인해 주세요' : '다시 찍어 주세요', hint: d.retake_hint || '', shoot: d.status !== 'check' };
    return {
      ...base, first: notice ? 'notice' : 'title', scam: null, notice,
      actions: d.actions, summary: d.summary, sender: d.sender || '', how: d.how_to || '', disability: d.disability_note || '', phone: d.phone || '',
      phoneVerified: !!(d.phone && d.verify && d.verify.phone && d.verify.phone.quote),
      glance: true, photo: true, canIcs: !!(d.due.certain && d.due.date && !d.due.overdue), inquiry: d.inquiry_message || '',
      checks: d.checks && d.checks.length ? d.checks : ['확인할 숫자가 없는 서류예요.'],
    };
  }

  // What is read aloud. voice: the app's own voice. sr: the same for a screen reader, minus the heading that focus
  // already reads. The order follows the screen: scam warning, then retake / check, then the reading itself.
  function speech(d) {
    const v = view(d);
    if (v.risk) {
      const rest = [...v.actions, v.notice ? `${v.notice.title}. ${v.notice.hint}` : '', RISK_CLOSING].filter(Boolean).join(' ');
      return { voice: `${v.risk === 'high' ? '주의하세요. ' : ''}${v.scam.title}. ${rest}`, sr: rest };
    }
    // a retake ends at the instruction: one clear direction, "다시 찍어" said once
    if (d.status === 'retake') {
      const hint = d.retake_hint || '';
      return { voice: /찍어/.test(hint) ? hint : `다시 찍어 주세요. ${hint}`.trim(), sr: hint };
    }
    const label = v.job ? '마감' : '기한';
    const parts = [];
    if (d.status === 'check') parts.push(d.retake_hint);
    parts.push(d.summary);
    if (v.job && d.disability_note) parts.push(`장애인 지원. ${d.disability_note}`);
    if (d.due.date && d.due.certain) parts.push(`${label}은 ${[dateKo(d.due.date), ddayKo(d.due)].filter(Boolean).join(', ')}.`);
    if (!d.due.certain) parts.push('기한은 확실하지 않아요.');
    if (d.amount.value != null && d.amount.certain) parts.push(`금액은 ${won(d.amount.value)}이에요.`);
    if (!d.amount.certain) parts.push('금액은 확실하지 않아요.');
    if (d.actions.length) parts.push(`해야 할 일. ${d.actions.join(' ')}`);
    const text = parts.filter(Boolean).join(' ');
    return { voice: text, sr: text };
  }

  // "숫자 천천히 듣기": digit by digit. Nothing at all for scam risk.
  function digits(d) {
    const v = view(d);
    if (v.risk) return '';
    const parts = [];
    if (d.amount.value != null) parts.push(`금액, ${spell(d.amount.value)} 원.`);
    if (d.due.date) {
      const [y, m, day] = d.due.date.split('-');
      parts.push(`${v.job ? '마감' : '기한'}, ${spell(y)} 년, ${spell(m)} 월, ${spell(day)} 일.`);
    }
    if (v.phone) parts.push(`전화번호, ${spell(v.phone)}.`);
    return parts.join(' ');
  }

  // Dates (YYYY-MM-DD, Asia/Seoul calendar days)
  const utc = (iso) => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  const dayDiff = (a, b) => Math.round((utc(a) - utc(b)) / 86400000);
  const shiftDate = (iso, days) => new Date(utc(iso) + days * 86400000).toISOString().slice(0, 10);
  // split after a sentence's closing mark, with or without a space behind it ("…주세요.분할 납부도…" is two sentences)
  const sentences = (s) => s.replace(/([가-힣][.!?]+)\s*/g, '$1\n').split('\n').filter(Boolean);

  // After the deadline (the paper was read late, or the day passed while the result was open) its own instructions
  // are out of date, and the server only takes out the ones that name the date (api/analyze.js): "서둘러 내세요" would
  // still follow "기한이 지났어요". So the to-do list starts over from fixed lines: ask the institution and, for a bill,
  // check the amount before paying. What the model wrote is taken apart into sentences, and a sentence comes back only
  // when all of it is a pointer to help: it ends by sending the reader to ask ("…로 문의하세요") or by saying what is
  // possible ("…신청할 수 있어요"), and nothing in front of that ending names a time to act by (the old date in any
  // wording, "…까지", "…안에", today, tomorrow), hurries, pays or applies, or tells the reader to do something. The
  // ending alone never decides: "납부해 주세요. 분할 납부도 가능합니다." keeps its second sentence only. The how-to
  // keeps its "can" sentences; the summary loses any sentence that names such a time or ends in an instruction.
  // Anything phrased another way is left out rather than guessed at.
  // Returns the same object when there is nothing to change.
  const BY_WHEN = /까지|안에|이내|(^|[^안])내[에로]|(기한|기일|마감|납기)[은이을]?\s*(전에|지나면|지나기|넘기면|넘으면|놓치면)|오늘|내일|모레|금일|당일|지금/; // (not the 내로 in 안내로)
  const HURRY = /서둘러|서두르|빨리|얼른|즉시|당장|바로|곧|임박|남지 않|안 남|늦지 않게|미루지|잊지 말|놓치지/;
  const ASK = /(문의|물어보|물어봐)\s?(하여|해서|하|해)?\s?(확인\s?(하|해)\s?)?(주|보)?세요[.!]?$/; // the sentence ends in asking
  const ABLE = /\S*\s*(수 있어요|수 있습니다|도 돼요|도 됩니다|가능해요|가능합니다)[.!]?$/; // …or in what is possible, its verb included ("신청할 수 있어요")
  const PAY = /납부(하|해|한|할|를 완료|를 마치|를 마친| ?바랍| ?부탁)|(납부|지원|신청)\s?(후|뒤)|완납|입금|이체|송금|결제|제출|지원[하해한]|신청[하해한]|접수|치르|치른|내거나|내고|내세요|내야|내면|내 ?주|내[시셔]|낸 (뒤|후)|보내/; // paying or applying, to be done or just done
  const TELL = /세요|십시오|바랍니다|바라요|시고[,\s]|[해내]야/; // an instruction, wherever it stands
  const ORDER = /(세요|십시오|바랍니다|바라요|야 해요|야 합니다|야 돼요|야 됩니다|면 돼요|면 됩니다)[.!]?$/; // ends by telling the reader to act
  function pastDue(d) {
    if (!d.due || !d.due.date || !d.due.certain || !d.due.overdue) return d;
    const [, mo, day] = d.due.date.split('-').map(Number);
    const dated = new RegExp(`(^|\\D)0?${mo}\\s*(월|[./-])\\s*0?${day}(\\D|$)`);
    const stale = (t) => dated.test(t) || BY_WHEN.test(t) || HURRY.test(t);
    const helps = (t) => { // the whole sentence: its ending, and everything in front of it
      const end = t.match(ASK) || t.match(ABLE);
      return !!end && !stale(t) && !PAY.test(t.slice(0, end.index)) && !TELL.test(t.slice(0, end.index));
    };
    const help = (text) => sentences(text).filter(helps).join(' ');
    const fixed = BILLS.includes(d.doc_type) ? [OVERDUE, OVERDUE_BILL] : [OVERDUE];
    const actions = [...new Set([...fixed, ...d.actions.filter((t) => !fixed.includes(t)).map(help).filter(Boolean)])];
    const how_to = d.how_to ? help(d.how_to) || null : d.how_to;
    const summary = sentences(d.summary).filter((t) => !stale(t) && !ORDER.test(t)).join(' ')
      || `${d.sender ? `${d.sender}에서 보낸 ` : ''}${d.doc_type === '기타' ? '서류' : d.doc_type}예요.`;
    if (how_to === d.how_to && summary === d.summary && actions.join('\n') === d.actions.join('\n')) return d;
    return { ...d, actions, how_to, summary };
  }

  // The reading as of `today`: the day count, whether the deadline has passed and, once it has, the to-dos that go
  // with that (pastDue). Returns the same object when nothing changes.
  function recount(d, today) {
    let out = d;
    if (d.due && d.due.date && d.due.certain && today && today !== d.today) {
      const dday = dayDiff(d.due.date, today);
      out = { ...d, today, due: { ...d.due, dday, overdue: dday < 0 } };
    }
    return pastDue(out);
  }

  // Which day it is for a reading. stamped: the server's date on it. sent, then: this device's date when the photo
  // went out and when the reading came back. now: this device's date now. (All Asia/Seoul days.)
  // On arrival the server's date is taken as right, with one exception: the device's date changed while the request
  // was out, so the answer crossed midnight and the device's date is the day. From then on the day moves with the
  // days that pass on this device, so a wrong device clock cannot rewrite the reading. A device that was one day
  // behind on arrival (a slow clock just before midnight) catches up first: that is not a day passing.
  // Never earlier than the day on arrival.
  function dayNow(stamped, sent, then, now) {
    const base = sent !== then && (stamped === sent || stamped === then) ? then : stamped;
    if (dayDiff(base, then) === 1) return now > base ? now : base;
    return shiftDate(base, Math.max(0, dayDiff(now, then)));
  }

  // Where a number may wrap. Never inside a run of digits: its pieces end at a comma, a hyphen or a dot, and the last
  // run keeps the unit written behind it. "126,540원" -> "126," "540원"; "02-000-0000" -> "02-" "000-" "0000".
  const pieces = (number) => (number.match(/[^-,.]*[-,.]?/g) || []).filter(Boolean);

  // Double tap: is this click the second tap of the tap at `from` (the one that changed the screen)? Only a pointer
  // click (detail > 0) that lands close to it counts. Keyboard and assistive-technology clicks (detail 0) and a tap
  // somewhere else never do, so they are never dropped.
  const TAP_RADIUS = 64; // CSS px, about the height of one large button
  function repeatTap(e, from) {
    return !!from && e.detail > 0 && Math.hypot(e.clientX - from.x, e.clientY - from.y) <= TAP_RADIUS;
  }

  // One photo on its way to being read, from the tap that asks for it (사진 찍기 included, before the camera is even
  // open) until its answer. Each step asks alive(n) before the next, and end() cancels both the pause before sending
  // and the request itself: after cancel, back or leaving the app, nothing more goes out. unsent: a job is under way
  // and its photo has not left the phone yet (sent(n) marks the moment it does).
  function jobs() {
    let id = 0, timer = null, release = null, ctrl = null, open = false;
    function end() {
      id++;
      open = false;
      clearTimeout(timer);
      timer = null;
      if (release) { release(false); release = null; }
      if (ctrl) { ctrl.abort(); ctrl = null; }
    }
    return {
      start() { end(); ctrl = new AbortController(); open = true; return id; },
      end,
      alive: (n) => n === id,
      sent(n) { if (n === id) open = false; },
      get unsent() { return open; },
      abort() { if (ctrl) ctrl.abort(); }, // stops the request but keeps the job: a timeout still gets its error screen
      get signal() { return ctrl ? ctrl.signal : undefined; },
      get waiting() { return timer !== null; },
      // resolves true after ms if job n is still the current one, false as soon as it is ended
      wait(n, ms) {
        if (n !== id) return Promise.resolve(false);
        return new Promise((done) => {
          release = done;
          timer = setTimeout(() => { timer = null; release = null; done(n === id); }, ms);
        });
      },
    };
  }

  // History is written one step at a time. A step back takes the browser a moment (it reports it with popstate);
  // a step that starts one returns 'back', and whatever wants the history next waits in line until landed() is
  // told of it. So a screen opened in between never writes its entry over the one being left.
  function line() {
    const steps = [];
    let back = false; // our own step back is under way
    const run = () => { while (!back && steps.length) back = steps.shift()() === 'back'; };
    return {
      add(step) { steps.push(step); run(); },
      landed() { if (!back) return false; back = false; run(); return true; }, // true: this popstate was our own step
    };
  }

  // Camera guidance on screen: the one thing to do, without its reason or the leading "휴대폰을"
  // ("너무 어두워요. 밝은 곳으로 옮겨 주세요" -> "밝은 곳으로 옮겨 주세요"). The whole sentence is still spoken.
  const shortHint = (hint) => hint.split('. ').pop().replace(/^휴대폰을 /, '');

  // A failure in the user's words. kind: 'sample' while the demo image downloads, 'read' from then on.
  // message: a line already written for the user (the server's reply or our own).
  function failText({ kind = 'read', offline = false, timedOut = false, message = '' } = {}) {
    if (timedOut) return '시간이 너무 오래 걸려요. 잠시 후 다시 해 주세요.';
    if (message) return message;
    if (offline) return '인터넷에 연결되어 있지 않아요. 연결을 확인해 주세요.';
    return kind === 'sample' ? '견본 파일을 불러오지 못했어요. 다른 견본으로 해 주세요.' : '서버에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 해 주세요.';
  }

  globalThis.onsoriCore = { DOC_TYPES, SAFE, OVERDUE, OVERDUE_BILL, won, dateKo, ddayKo, spell, view, speech, digits, dayDiff, shiftDate, dayNow, pastDue, recount, pieces, repeatTap, TAP_RADIUS, jobs, line, shortHint, failText };
})();
