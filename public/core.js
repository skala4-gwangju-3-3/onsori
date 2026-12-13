// Decisions the page makes, kept apart from the DOM so npm test can run them: what a reading shows and says and in
// what order (danger first), the recount when the date changes, which tap is the second of a double tap, the life of
// one photo's job, and the words for a failure. A classic script (sets a global), like prefs.js.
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
  const sentences = (s) => s.replace(/([가-힣][.!?])\s+/g, '$1\n').split('\n');

  // The reading as of `today`: the day count, whether the deadline has passed and, when it passed while the result
  // was open, the dated instructions with it ("12월 5일까지 내세요" gives way to the server's fixed line, as on a fresh read).
  // Returns the same object when nothing changes.
  function recount(d, today) {
    if (!d.due || !d.due.date || !d.due.certain || !today || today === d.today) return d;
    const dday = dayDiff(d.due.date, today);
    const out = { ...d, today, due: { ...d.due, dday, overdue: dday < 0 } };
    if (dday < 0 && !d.due.overdue) {
      const [, mo, day] = d.due.date.split('-').map(Number);
      const dated = new RegExp(`(^|\\D)0?${mo}\\s*(월|[./])\\s*0?${day}(\\D|$)|(^|\\D)0?${day}\\s*일\\s*까지`);
      const stale = (t) => dated.test(t) || /기한\s*(안에|전에|까지|내에?|내로)/.test(t);
      const live = (s) => sentences(s).filter((t) => !stale(t)).join(' ');
      out.actions = [...new Set(d.actions.map((t) => (stale(t) ? OVERDUE : t)))];
      out.how_to = d.how_to ? live(d.how_to) || null : d.how_to;
      out.summary = live(d.summary) || `${d.sender ? `${d.sender}에서 보낸 ` : ''}${d.doc_type === '기타' ? '서류' : d.doc_type}예요.`;
    }
    return out;
  }

  // Double tap: is this click the second tap of the tap at `from` (the one that changed the screen)? Only a pointer
  // click (detail > 0) that lands close to it counts. Keyboard and assistive-technology clicks (detail 0) and a tap
  // somewhere else never do, so they are never dropped.
  const TAP_RADIUS = 64; // CSS px, about the height of one large button
  function repeatTap(e, from) {
    return !!from && e.detail > 0 && Math.hypot(e.clientX - from.x, e.clientY - from.y) <= TAP_RADIUS;
  }

  // One photo on its way to being read. Each step asks alive(n) before the next, and end() cancels both the pause
  // before sending and the request itself: after cancel, back or leaving the app, nothing more goes out.
  function jobs() {
    let id = 0, timer = null, release = null, ctrl = null;
    function end() {
      id++;
      clearTimeout(timer);
      timer = null;
      if (release) { release(false); release = null; }
      if (ctrl) { ctrl.abort(); ctrl = null; }
    }
    return {
      start() { end(); ctrl = new AbortController(); return id; },
      end,
      alive: (n) => n === id,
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

  globalThis.onsoriCore = { DOC_TYPES, SAFE, OVERDUE, won, dateKo, ddayKo, spell, view, speech, digits, dayDiff, shiftDate, recount, repeatTap, TAP_RADIUS, jobs, shortHint, failText };
})();
