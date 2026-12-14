// Decisions the page makes, kept apart from the DOM so npm test can run them: what a reading shows and says and in
// what order (danger first), which day it is for a reading and what is left of it once its deadline has passed, which
// numbers stay whole and where they may wrap, which tap is the second of a double tap, the life of one photo's job,
// the order of history steps, and the words for a failure.
// A classic script (sets a global), like prefs.js.
(() => {
  const DOC_TYPES = ['공과금 고지서', '세금·보험료', '등기·택배 안내', '채용공고', '기타'];

  // Scam risk (high or medium): every word on the screen and in the voice comes from these tables. Nothing the model
  // wrote (summary, to-dos, reasons, quotes, sender, the inquiry draft) is shown or spoken, so an amount or a rushed
  // deadline from the paper cannot come back through free text. The server leaves them out of its answer too
  // (withhold in api/analyze.js): only whether there was an inquiry draft is kept.
  const SAFE = {
    high: {
      title: '사기일 수 있어요',
      like: '사기에서 자주 쓰는 방식과 닮았어요.',
      actions: ['적힌 링크를 누르지 마세요.', '적힌 번호로 전화하지 마세요.', '돈을 보내거나 결제하지 마세요.', '기관의 공식 번호를 직접 찾아 확인하세요.'],
    },
    medium: {
      title: '주의가 필요해요',
      like: '확실하지 않지만 사기와 닮은 점이 있어요.',
      actions: ['링크를 누르거나 전화하기 전에 기관의 공식 번호를 직접 찾아 확인하세요.', '확인하기 전에는 돈을 보내거나 결제하지 마세요.'],
    },
  };
  const NOT_SHOWN = '금액과 기한은 알려 드리지 않아요.';
  // A warning without a reason leaves a real notice flagged by mistake unexplained: one fixed line of ours for each
  // signal name the server sends (api/analyze.js SIGNAL_FLOOR), in this order. No known signal: the level's own line.
  const WHY = {
    message_link: '문자 안에 링크가 있어요.',
    short_url: '줄인 주소나 보낸 곳과 맞지 않는 주소가 있어요.',
    intl_sender: '국제발신 표시가 있어요.',
    app_install: '앱을 설치하거나 원격 조종을 허락하라고 해요.',
    secret_request: '인증번호, 비밀번호나 신분증 사진을 달라고 해요.',
    money_request: '돈을 보내거나 상품권을 사라고 해요.',
    impersonation: '가족이 새 번호로 연락했거나 검찰·경찰 같은 기관 이름을 써요.',
    ai_instruction: '서류 안에 AI에게 지시하는 글이 있어요.',
  };
  function why(scam, risk) {
    const seen = Array.isArray(scam.signals) ? scam.signals : [];
    const lines = Object.keys(WHY).filter((s) => seen.includes(s)).map((s) => WHY[s]);
    return lines.length ? lines : [SAFE[risk].like];
  }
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
  // A warning alone left nowhere to turn, and "find the official number yourself" is the hardest step without sight:
  // fixed report lines, never taken from an answer. The screen has the same three as static tel: links (#scam-help).
  const HELP = ['112', '1394', '118'];
  const HELP_VOICE = `이미 링크를 눌렀거나 돈을 보냈다면 바로 ${spell('112')}에 전화해 지급정지를 요청하세요. 피싱 신고와 상담은 ${spell('1394')}, 스미싱 상담은 ${spell('118')}이에요.`;

  // What the result screen shows, top to bottom. first: where focus lands, which is also the first thing to act on:
  // the scam warning, else the retake / ask-the-institution box, else the title.
  function view(d) {
    const level = d.scam && d.scam.level;
    const risk = level === 'high' || level === 'medium' ? level : null;
    const type = DOC_TYPES.includes(d.doc_type) ? d.doc_type : '기타'; // one of five fixed names, never free text
    const none = d.status === 'none'; // not a document: fixed words only (the server sends nothing the model wrote)
    const base = { risk, title: none ? '서류가 아닌 사진' : type === '기타' ? '읽은 서류' : type, job: type === '채용공고' };
    if (risk) {
      const reasons = why(d.scam, risk);
      return {
        ...base, first: 'scam', scam: { title: SAFE[risk].title, why: reasons, lead: `${reasons.join(' ')} ${NOT_SHOWN}` },
        notice: d.status === 'retake' ? RISK_RETAKE : null,
        actions: SAFE[risk].actions, summary: '', sender: '', how: '', disability: '', phone: '',
        glance: false, photo: false, canIcs: false, inquiry: d.inquiry_message ? RISK_INQUIRY : '', checks: [RISK_CHECK],
      };
    }
    // retake: the photo is poor; check: the photo is fine but a number did not match, so ask the institution
    const notice = d.status === 'ok' ? null
      : { title: none ? '서류가 보이지 않아요' : d.status === 'check' ? '기관에 확인해 주세요' : '다시 찍어 주세요', hint: d.retake_hint || '', shoot: d.status !== 'check' };
    return {
      ...base, first: notice ? 'notice' : 'title', scam: null, notice,
      actions: d.actions, summary: d.summary, sender: d.sender || '', how: d.how_to || '', disability: d.disability_note || '', phone: d.phone || '',
      phoneVerified: !!(d.phone && d.verify && d.verify.phone && d.verify.phone.quote),
      glance: true, photo: true, canIcs: !!(d.due.certain && d.due.date && !d.due.overdue), inquiry: d.inquiry_message || '',
      checks: none ? ['서류나 문자가 보이지 않아 읽지 않았어요.'] : d.checks && d.checks.length ? d.checks : ['확인할 숫자가 없는 서류예요.'],
    };
  }

  // What is read aloud. voice: the app's own voice. sr: the same for a screen reader, minus the heading that focus
  // already reads. The order follows the screen: scam warning, then retake / check, then the reading itself; under
  // scam risk the report numbers come after the to-dos (on screen they sit right under the warning).
  function speech(d) {
    const v = view(d);
    if (v.risk) {
      const rest = [...v.scam.why, ...v.actions, v.notice ?`${v.notice.title}. ${v.notice.hint}` : '', HELP_VOICE, RISK_CLOSING].filter(Boolean).join(' ');
      return { voice: `${v.risk === 'high' ? '주의하세요. ' : ''}${v.scam.title}. ${rest}`, sr: rest };
    }
    if (d.status === 'none') return { voice: `${v.notice.title}. ${v.notice.hint}`, sr: v.notice.hint }; // why, then what to do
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
  // After the deadline (the paper was read late, or the day passed while the result was open) nothing the model wrote
  // about what to do is shown or spoken: its instructions are out of date, and no reading of a sentence can tell for
  // sure that it does not send the reader to pay ("납기일 전 은행에서 납부 가능합니다"). The to-dos are fixed lines: ask the
  // institution and, for a bill, check the amount before paying; then one line made from the answer's own fields,
  // whom to ask and at which number. The how-to and the note on disability support go, and the summary is one made
  // sentence. The same rule serves a paper read late and one whose day passed on screen (recount).
  // Returns the same object when it is already in that form.
  function pastDue(d) {
    if (!d.due || !d.due.date || !d.due.certain || !d.due.overdue) return d;
    const tel = d.phone ? pieces(d.phone).join(/^\d+$/.test(d.phone) ? '-' : '') : ''; // printed without marks: written, and so read aloud, in its groups
    const ask = d.sender ? `${d.sender}에 문의하세요${tel ? `(전화 ${tel})` : ''}.` : tel ? `전화 ${tel}번으로 문의하세요.` : '';
    const actions = [OVERDUE, ...(BILLS.includes(d.doc_type) ? [OVERDUE_BILL] : []), ...(ask ? [ask] : [])];
    const summary = `${d.sender ? `${d.sender}에서 보낸 ` : ''}${DOC_TYPES.includes(d.doc_type) && d.doc_type !== '기타' ? d.doc_type : '서류'}예요.`;
    if (!d.how_to && !d.disability_note && summary === d.summary && actions.join('\n') === d.actions.join('\n')) return d;
    return { ...d, actions, how_to: null, disability_note: null, summary };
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
  // Written without marks, a phone number is cut the way it is read ("01012345678" -> "010" "1234" "5678") and an
  // amount where its commas would be ("126540원" -> "126" "540원").
  function pieces(number) {
    const phone = number.match(/^(02|050\d|0\d{2}|1\d{3})(\d{3,4})?(\d{4})$/);
    return phone ? phone.slice(1).filter(Boolean) : (number.match(/\d{1,3}(?=(\d{3})*원$)원?|[^-,.]*[-,.]?/g) || []).filter(Boolean);
  }
  // The numbers in a line of text that stay whole on screen: phone numbers and amounts, each with the word ending
  // right behind it ("을" in "126,540원을"). Returns the line in parts, a number as [number, ending]. `phone` is the
  // answer's own phone field: only that number is also found when it is written without marks. No other bare run
  // of digits is touched (a reference number is not a phone number), nor a part of a longer one ("2026-123456").
  const NUMBER = '\\+?\\d{2,4}(?:[-.]\\d{3,4}){1,2}|\\d{1,3}(?:,\\d{3})+원?|\\d+원';
  function numbers(text, phone = '') {
    const parts = [];
    let at = 0;
    for (const m of text.matchAll(new RegExp(`${/^\d{8,11}$/.test(phone) ? `${phone}|` : ''}${NUMBER}`, 'g'))) {
      const rest = text.slice(m.index + m[0].length);
      if (/\d[-.,]?$/.test(text.slice(0, m.index)) || /^[-.,]?\d/.test(rest)) continue;
      const after = rest.match(/^[가-힣]*/)[0];
      parts.push(text.slice(at, m.index), [m[0], after]);
      at = m.index + m[0].length + after.length;
    }
    parts.push(text.slice(at));
    return parts;
  }

  // The Korean voice to read with. One on the device comes first: a network voice (desktop Chrome's "Google 한국어",
  // Edge's "Natural") sends every sentence to its maker's server. Among the pool, the most natural by name; a network
  // voice only when the device has no Korean voice of its own.
  const VOICE_PREFER = ['Premium', 'Enhanced', '향상', 'Neural', 'Natural', 'Google', 'Yuna', 'Sora', 'Jian'];
  function pickVoice(voices) {
    const ko = voices.filter((v) => /^ko/i.test(v.lang));
    const local = ko.filter((v) => v.localService);
    const pool = local.length ? local : ko;
    return VOICE_PREFER.map((k) => pool.find((v) => v.name.includes(k))).find(Boolean) || pool[0] || null;
  }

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

  // The screen kept on while the app works for a user who is not touching it (app.js, wake). request: asks for a
  // screen wake lock and gives its sentinel, or null where the browser has none. The system takes the lock back
  // whenever the page is hidden; back() asks again on the return if still wanted. One request at a time, and a lock
  // that arrives after drop() is given straight back. A refusal (battery saver) leaves the app as it was.
  function awake(request) {
    let wanted = false, held = null, asking = false;
    const ask = () => {
      if (!request || !wanted || held || asking) return;
      asking = true;
      Promise.resolve().then(request).then((lock) => {
        asking = false;
        if (!wanted) { lock.release().catch(() => {}); return; }
        held = lock;
        lock.addEventListener?.('release', () => { if (held === lock) held = null; });
      }, () => { asking = false; });
    };
    return {
      hold() { wanted = true; ask(); },
      drop() { wanted = false; if (held) { held.release().catch(() => {}); held = null; } },
      back: ask,
    };
  }

  // Where a read-out cut off by the lock screen goes on (at: the sentence it was in). With a scam result on screen (d)
  // it starts over: the warning's later lines ("돈을 보내거나 결제하지 마세요.") heard without "사기일 수 있어요" first are
  // no warning. Anything else said there is one sentence long, so starting over costs nothing.
  const resumeAt = (d, at) => (d && view(d).risk ? 0 : at);

  // Camera guidance on screen: the one thing to do, without its reason or the leading "휴대폰을"
  // ("너무 어두워요. 밝은 곳으로 옮겨 주세요" -> "밝은 곳으로 옮겨 주세요"). The whole sentence is still spoken.
  const shortHint = (hint) => hint.split('. ').pop().replace(/^휴대폰을 /, '');

  // The waiting screen at `sec` seconds: the time that has really passed and, from 20 s on, that this is longer than usual.
  const waitText = (sec) => `${sec}초 지났어요. ${sec < 20 ? '보통 10초쯤 걸려요.' : '평소보다 오래 걸리고 있어요.'}`;
  // A long wait is never a long silence (the page gives up at 55 s): a few words at set times. from, to: the seconds
  // shown before and now; when the page was held back and skipped some, only the last mark passed is said.
  const NUDGES = [[8, '조금만 더 기다려 주세요.'], [20, '아직 읽고 있어요.'], [40, '아직 읽고 있어요.']];
  const nudge = (from, to) => NUDGES.filter(([at]) => from < at && at <= to).map(([, say]) => say).pop() || '';

  // Size of the photo sent: short side at most 1200 px and long side at most 4000 px, never enlarged. Capping the
  // short side, not only the long one, keeps a tall screenshot (1080 × 12000) readable instead of 144 px across; an
  // ordinary 4:3 photo still comes out 1600 × 1200.
  function photoSize(w, h) {
    const scale = Math.min(1, 1200 / Math.min(w, h), 4000 / Math.max(w, h));
    return { w: Math.round(w * scale), h: Math.round(h * scale) };
  }

  // Every sentence that depends on where the photo goes. texts(false) is the web version word for word; texts(true) is the
  // on-device one (window.onsoriOnDevice): nothing is sent, so no word about a server, the internet or a wait of 10 s.
  const SERVED = {
    sendNote: '사진은 미국의 AI 회사(Anthropic)로 보내 읽어요.',
    footNote: '사진은 온소리 서버(Vercel)를 거쳐 미국에 있는 AI 회사 Anthropic으로 보내 읽어요. 온소리는 사진을 저장하지 않고, Anthropic은 받은 사진을 보통 30일 안에 지워요.',
    elapsed: waitText,
    start: '사진을 받았어요. 10초쯤 걸려요.',
    readFail: '서버에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 해 주세요.',
    offline: '인터넷에 연결되어 있지 않아요. 연결을 확인해 주세요.',
    samplesNote: '만들어 낸 가상 서류예요. 실제 서류를 보내기 전에 먼저 해 볼 수 있어요.',
    prefsError: '글자 크기와 화면 색 설정을 불러오지 못했어요. 페이지를 새로 고쳐 주세요.',
  };
  // why "이 기기", not "이 휴대폰": the same words show in the Mac app
  const LOCAL = {
    sendNote: '사진은 이 기기 안에서만 읽어요. 밖으로 보내지 않아요.',
    footNote: '사진은 이 기기 안에서만 읽어요. 밖으로 보내지 않아요.',
    samplesNote: '만들어 낸 가상 서류예요. 실제 서류를 읽히기 전에 먼저 해 볼 수 있어요.',
    prefsError: '글자 크기와 화면 색 설정을 불러오지 못했어요. 앱을 닫았다가 다시 열어 주세요.', // an app has no page to reload
    // why: a phone reads in about 5 s, so 20 s is long here too, but there is no "usual 10 s" to promise
    elapsed: (sec) => `${sec}초 지났어요.${sec < 20 ? '' : ' 평소보다 오래 걸리고 있어요.'}`,
    start: '사진을 받았어요. 잠시만요.',
    readFail: '서류를 읽지 못했어요. 다시 해 주세요.',
    offline: '서류를 읽지 못했어요. 다시 해 주세요.', // reading needs no connection, so being offline is not the reason
    rulesOnly: '지금은 이 기기의 AI를 쓸 수 없어 정해진 규칙만으로 읽어요.', // ondevice/bridge.js marks the first such reading
  };
  const texts = (ondevice) => (ondevice ? LOCAL : SERVED);
  // Shown with the result on the phone only. Kept out of texts() on purpose: it names the server version.
  const WEAK_SCAM = '사기 판단은 서버판보다 약해요. 링크가 없는 문자는 특히 기관에 한 번 더 확인하세요.';

  // A failure in the user's words. kind: 'sample' while the demo image downloads, 'read' from then on.
  // message: a line already written for the user (the server's reply or our own).
  function failText({ kind = 'read', offline = false, timedOut = false, message = '', ondevice = false } = {}) {
    const t = texts(ondevice);
    if (timedOut) return '시간이 너무 오래 걸려요. 잠시 후 다시 해 주세요.';
    if (message) return message;
    if (offline) return t.offline;
    return kind === 'sample' ? '견본 파일을 불러오지 못했어요. 다른 견본으로 해 주세요.' : t.readFail;
  }

  globalThis.onsoriCore = { DOC_TYPES, SAFE, OVERDUE, OVERDUE_BILL, won, dateKo, ddayKo, spell, view, speech, digits, dayDiff, shiftDate, dayNow, pastDue, recount, pieces, numbers, repeatTap, TAP_RADIUS, jobs, line, shortHint, texts, WEAK_SCAM, failText, pickVoice, awake, resumeAt, HELP, HELP_VOICE, WHY, waitText, nudge, photoSize };
})();
