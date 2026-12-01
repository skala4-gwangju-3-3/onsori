// Onsori client: resize the photo, call /api/analyze, then show and speak the result.
const SERVICE_NAME = '온소리';
document.title = SERVICE_NAME;
document.querySelectorAll('[data-service-name]').forEach((el) => { el.textContent = SERVICE_NAME; });

const $ = (id) => document.getElementById(id);
const home = $('home'), result = $('result'), status = $('status');
let current = null;
let busy = false;
let rate = 1; // speech rate, set by the speed buttons

// auto-read on/off: off for screen reader users so speech and live-region announcements don't overlap
const autoread = $('autoread');
try { autoread.checked = localStorage.getItem('onsori.autoread') !== 'off'; } catch { /* storage blocked: keep default on */ }
// reading speed: 0.8 / 1.0 / 1.25, saved per browser when storage allows
const rateBtns = [...document.querySelectorAll('[data-rate]')];
function setRate(v) {
  rate = v;
  rateBtns.forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.rate) === v)));
}
try { const saved = Number(localStorage.getItem('onsori.rate')); if ([0.8, 1, 1.25].includes(saved)) setRate(saved); } catch { /* default 1.0 */ }
rateBtns.forEach((b) => b.addEventListener('click', () => {
  setRate(Number(b.dataset.rate));
  try { localStorage.setItem('onsori.rate', b.dataset.rate); } catch { /* not saved */ }
  if (!result.hidden && current && autoread.checked) speak(speechText(current)); // hear the change right away
}));
// Low-vision mode: "글자 크게" (1.25x) and "고대비" (black, white, yellow). Home and result screens share each setting.
const PREFS = { big: { cls: 'big', key: 'onsori.big', name: '글자 크게' }, contrast: { cls: 'hc', key: 'onsori.contrast', name: '고대비' } };
function applyPref(pref, on, say = false) {
  document.documentElement.classList.toggle(PREFS[pref].cls, on);
  document.querySelectorAll(`[data-pref="${pref}"]`).forEach((s) => { s.checked = on; });
  if (say) announce(`${PREFS[pref].name}를 ${on ? '켰어요' : '껐어요'}`);
}
for (const pref of Object.keys(PREFS)) {
  let saved = null;
  try { saved = localStorage.getItem(PREFS[pref].key); } catch { /* storage blocked */ }
  const osDefault = pref === 'contrast' && window.matchMedia?.('(prefers-contrast: more)').matches;
  applyPref(pref, saved ? saved === 'on' : !!osDefault);
  document.querySelectorAll(`[data-pref="${pref}"]`).forEach((s) => s.addEventListener('change', () => {
    applyPref(pref, s.checked, true);
    if (!home.hidden) fillLastRow(samplesGrid); // column count changes with the text size
    try { localStorage.setItem(PREFS[pref].key, s.checked ? 'on' : 'off'); } catch { /* not saved */ }
    if (!result.hidden) fillLastRow();
  }));
}
autoread.addEventListener('change', () => {
  try { localStorage.setItem('onsori.autoread', autoread.checked ? 'on' : 'off'); } catch { /* not saved, still works this visit */ }
});

// Speech
// most natural Korean voice available: keyword priority, else the first ko voice, else the browser default
const VOICE_PREFER = ['Premium', 'Enhanced', '향상', 'Neural', 'Natural', 'Google', 'Yuna', 'Sora', 'Jian'];
let koVoice = null;
function pickVoice() {
  const ko = speechSynthesis.getVoices().filter((v) => /^ko/i.test(v.lang));
  koVoice = null;
  for (const k of VOICE_PREFER) {
    koVoice = ko.find((v) => v.name.includes(k)) || null;
    if (koVoice) return;
  }
  koVoice = ko[0] || null;
}
if ('speechSynthesis' in window) {
  pickVoice();
  speechSynthesis.addEventListener?.('voiceschanged', pickVoice); // Safari 15 and older: no addEventListener here
} else { // in-app browsers: no voice, so results go to the screen and the status line
  $('autoread-note').textContent = '이 브라우저에서는 소리로 읽어 드릴 수 없어요. 결과는 화면 글자로 보여 드려요.';
}

let speechCheck = null;
// srText: what the screen reader gets if speech fails (the result screen leaves out the summary focus already reads)
function speak(text, slower = 0, srText = text) {
  if (!text) return;
  if (!('speechSynthesis' in window)) { announce(srText); return; }
  speechSynthesis.cancel();
  clearTimeout(speechCheck);
  let started = false;
  // one utterance per sentence, queued in order: desktop Chrome cuts a long one off after about 15 s
  text.replace(/([가-힣][.!?])\s+/g, '$1\n').split('\n').forEach((part, i) => {
    const u = new SpeechSynthesisUtterance(part);
    u.lang = 'ko-KR';
    if (koVoice) u.voice = koVoice;
    u.rate = rate - slower;
    if (i === 0) u.onstart = () => { started = true; };
    speechSynthesis.speak(u);
  });
  // still silent after 2 s (blocked or muted engine): hand the text to the screen reader instead
  speechCheck = setTimeout(() => { if (!started) announce(srText); }, 2000);
}
function hush() {
  clearTimeout(speakTimer);
  clearTimeout(speechCheck);
  window.speechSynthesis?.cancel();
}
function unlockSpeech() { // iOS needs the first utterance and the AudioContext inside a tap
  if ('speechSynthesis' in window) speechSynthesis.speak(new SpeechSynthesisUtterance(''));
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    resumeAudio();
  } catch { actx = null; }
}

// Signal tones and vibration: always on, also for screen reader users.
let actx = null;
let speakTimer = null;
// iOS leaves the context 'interrupted' or 'suspended' after the camera, a call or a locked screen
function resumeAudio() {
  try { if (actx && (actx.state === 'suspended' || actx.state === 'interrupted')) actx.resume().catch(() => {}); } catch { /* no audio */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') resumeAudio(); });
const SIGNALS = {
  start: { tones: [660], vib: null },
  ok: { tones: [660, 880], vib: 50 },
  retake: { tones: [880, 520], vib: [80, 60, 80] },
  scam: { tones: [330, 330], dur: 0.18, vib: [200, 100, 200] },
  // camera guidance: one high blip when framed, a mid blip to move, a low one for light/shake, a rising run on capture
  cam_ok: { tones: [880], dur: 0.08, vib: 30 },
  cam_move: { tones: [660], dur: 0.08, vib: null },
  cam_issue: { tones: [440], dur: 0.1, vib: [40] },
  cam_shot: { tones: [660, 880, 1100], dur: 0.08, vib: 60 },
};
// plays the signal and returns how long it lasts (ms), so speech can start after it
function signal(kind) {
  const { tones, dur = 0.12, vib } = SIGNALS[kind];
  try { if (vib && navigator.vibrate) navigator.vibrate(vib); } catch { /* no vibration */ }
  if (!actx) return 0;
  let t = actx.currentTime + 0.02;
  for (const f of tones) {
    const osc = actx.createOscillator();
    const g = actx.createGain();
    osc.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.15, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(actx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
    t += dur + 0.05;
  }
  return Math.ceil((t - actx.currentTime) * 1000);
}
function speakAfter(ms, text, srText = text) {
  clearTimeout(speakTimer);
  speakTimer = setTimeout(() => speak(text, 0, srText), ms + 80);
}
const say = (msg) => {
  status.textContent = msg;
  if (msg && !result.hidden) status.scrollIntoView({ block: 'nearest' }); // the confirmation sits under the buttons
};
// screen-reader-only live region: long read-outs stay off the visible status line
let liveTimer = null;
const announce = (msg) => {
  clearTimeout(liveTimer);
  $('sr-live').textContent = '';
  liveTimer = setTimeout(() => { $('sr-live').textContent = msg; }, 50); // clear first so the same text is announced again
};
// leaving a result (clear, retake, cancel) must not leave its read-out behind
const clearLive = () => { clearTimeout(liveTimer); clearTimeout(speechCheck); $('sr-live').textContent = ''; };

// Formatting
const won = (n) => `${n.toLocaleString('ko-KR')}원`;
function dateKo(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return `${y}년 ${m}월 ${d}일`;
}
function ddayKo(due) {
  if (due.dday === null) return '';
  if (due.overdue) return `기한이 ${-due.dday}일 지났어요`;
  if (due.dday === 0) return '오늘까지예요';
  return `${due.dday}일 남았어요`;
}
const DIGIT = ['공', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'];
const spell = (s) => [...String(s)].map((c) => (/\d/.test(c) ? DIGIT[c] : c === '-' ? ', ' : c)).join(' ');

// Photo to resized base64 JPEG
function loadImage(blob) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(blob);
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); }; // decoded: the URL is no longer needed
    img.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
    img.src = url;
  });
}
async function toJpeg(blob) {
  const img = await loadImage(blob);
  const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * scale);
  c.height = Math.round(img.naturalHeight * scale);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  const dataUrl = c.toDataURL('image/jpeg', 0.85);
  return { dataUrl, base64: dataUrl.split(',')[1] };
}

// Waiting screen
// steps advance on a clock (0s, 1.5s, 4s), not on real server progress
const loading = $('loading'), steps = [...$('steps').children];
const STEP_AT = [0, 1500, 4000];
const STAGE_NAMES = ['사진 확인 중', '글자 확인 중', '숫자 확인 중'];
let run = 0; // bumped on every start and cancel, so a late answer from an old run is ignored
let ctrl = null, tick = null, lastBlob = null, loadingAt = 0;
// voice when auto-read is on, else the hidden live region so a screen reader reads it
const notify = (msg, after = 0) => (autoread.checked ? speakAfter(after, msg) : announce(msg));

// Android back: loading and result are history entries, so back returns home instead of leaving the site
function enterScreen(name) {
  if (history.state?.onsori) history.replaceState({ onsori: name }, '');
  else history.pushState({ onsori: name }, '');
}
const leaveScreen = () => { if (history.state?.onsori) history.replaceState(null, ''); };
window.addEventListener('popstate', () => {
  if (!$('camera').hidden) { closeCamera(); $('shoot').focus(); }
  if (!loading.hidden) { run++; ctrl?.abort(); busy = false; stopLoading(); loading.hidden = true; home.hidden = false; $('shoot').focus(); }
  if (!result.hidden) $('b-clear').click();
});

function showLoading() {
  enterScreen('loading');
  home.hidden = true;
  result.hidden = true;
  loading.hidden = false;
  $('loading-title').textContent = '서류를 읽고 있어요';
  $('loading-error').hidden = true;
  $('b-cancel').textContent = '취소';
  ['loader', 'stage', 'steps', 'elapsed'].forEach((id) => { $(id).hidden = false; });
  $('loading-img').hidden = true;
  $('steps').setAttribute('aria-busy', 'true');
  $('loading-title').focus();
  const t0 = Date.now();
  loadingAt = t0;
  let nudged = false;
  const update = () => {
    const ms = Date.now() - t0;
    const at = STEP_AT.filter((t) => ms >= t).length - 1;
    steps.forEach((li, i) => {
      if (i === at) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
      li.classList.toggle('done', i < at);
      li.querySelector('.step-state').textContent = i < at ? ', 끝남' : '';
    });
    $('stage-name').textContent = `${at + 1}/${STAGE_NAMES.length}단계 · ${STAGE_NAMES[at]}`;
    $('elapsed').textContent = `${Math.floor(ms / 1000)}초 지났어요`;
    if (!nudged && ms >= 8000) { nudged = true; notify('조금만 더 기다려 주세요.'); }
  };
  update();
  clearInterval(tick);
  tick = setInterval(update, 250);
}
function stopLoading() {
  clearInterval(tick);
  hush();
  $('steps').setAttribute('aria-busy', 'false');
}
function loadingError(msg) {
  stopLoading();
  say('');
  $('loading-title').textContent = '읽지 못했어요';
  ['loader', 'stage', 'steps', 'elapsed'].forEach((id) => { $(id).hidden = true; });
  $('loading-msg').textContent = msg;
  $('loading-error').hidden = false;
  $('b-retry').hidden = !lastBlob; // nothing to retry after a failed sample download or an unreadable file
  $('b-cancel').textContent = '처음으로';
  $('loading-msg').focus();
  if (autoread.checked) speak(msg, 0, ''); // focus already reads msg; no second copy in the live region
}

// Main flow
// blob may be a promise (sample fetch), so the waiting screen shows on the tap itself
async function analyze(blob) {
  clearLive();
  if (busy) return;
  busy = true;
  const my = ++run;
  hush();
  say('');
  showLoading();
  notify('사진을 받았어요. 10초쯤 걸려요.', signal('start'));
  ctrl = new AbortController();
  let timer = null, timedOut = false;
  try {
    lastBlob = null; // a failed sample download must not leave the previous photo behind for "다시 해 보기"
    const b = await blob;
    if (my !== run) return; // cancelled meanwhile: never adopt this photo for a later retry
    lastBlob = b;
    const { dataUrl, base64 } = await toJpeg(b).catch(() => {
      lastBlob = null;
      throw new Error('사진을 열지 못했어요. 다른 사진으로 해 주세요.');
    });
    if (my !== run) return;
    $('loading-img').src = dataUrl;
    $('loading-img').hidden = false;
    timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, 55000); // server gives up at 45 s, function limit is 60 s
    const r = await fetch('/api/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ image: base64, media_type: 'image/jpeg' }),
      signal: ctrl.signal,
    });
    const data = await r.json().catch(() => ({}));
    if (my !== run) return;
    if (timedOut) throw new Error();
    if (!r.ok) throw new Error(data.error || (r.status === 413 ? '사진이 너무 커요.' : '서류를 읽지 못했어요. 잠시 후 다시 해 주세요.'));
    if (!data || typeof data.summary !== 'string' || !Array.isArray(data.actions) || !data.due || !data.amount || !data.scam) {
      throw new Error('서류를 읽지 못했어요. 잠시 후 다시 해 주세요.');
    }
    current = data;
    stopLoading();
    loading.hidden = true;
    render(data, dataUrl);
  } catch (e) {
    if (my !== run) return;
    loadingError(timedOut ? '시간이 너무 오래 걸려요. 잠시 후 다시 해 주세요.'
      : e.message && /[가-힣]/.test(e.message) ? e.message : '연결이 끊겼어요. 잠시 후 다시 해 주세요.');
  } finally {
    clearTimeout(timer);
    if (my === run) busy = false;
  }
}

$('b-cancel').addEventListener('click', () => {
  if (!($('loading-error').hidden && Date.now() - loadingAt < 600)) leaveScreen();
  // the second tap of a double tap on a sample lands here; ignore it while reading has only just started
  if ($('loading-error').hidden && Date.now() - loadingAt < 600) return;
  const wasReading = $('loading-error').hidden;
  clearLive();
  run++;
  ctrl?.abort();
  busy = false;
  stopLoading();
  loading.hidden = true;
  home.hidden = false;
  say('');
  $('shoot').focus();
  if (wasReading) notify('취소했어요.');
});
$('b-retry').addEventListener('click', () => { unlockSpeech(); analyze(lastBlob); });

// phone numbers never break at their hyphen ("1577-" / "0000"); the text itself is unchanged for screen readers
const PHONE_IN_TEXT = /\+?\d{2,4}(?:[-.]\d{3,4}){1,2}|\d{1,3}(?:,\d{3})+원?/g; // phone numbers and amounts ("126,540원")
function keepNumbers(el, text) {
  const parts = [];
  let at = 0;
  for (const m of text.matchAll(PHONE_IN_TEXT)) {
    parts.push(text.slice(at, m.index), Object.assign(document.createElement('span'), { className: 'nowrap', textContent: m[0] }));
    at = m.index + m[0].length;
  }
  parts.push(text.slice(at));
  el.replaceChildren(...parts);
  return el;
}

function setRow(id, show) { $(id).hidden = !show; }

// Glance card right under the title: due date with a D-day badge, and the amount, each with its verification chips.
// Hidden for scam risk (the warning speaks instead) and when the document has neither value.
function renderGlance(d, scamRisk) {
  const label = d.doc_type === '채용공고' ? '마감' : '기한';
  const unsure = () => Object.assign(document.createElement('span'), { className: 'unsure', textContent: '확실하지 않음' });
  const due = $('glance-due'), amount = $('glance-amount');
  $('glance-due-label').textContent = label;
  due.replaceChildren(); amount.replaceChildren();
  const showDue = !d.due.certain || !!d.due.date;
  const showAmount = !d.amount.certain || d.amount.value != null;
  let wideDate = false; // "2027년 1월 1일" needs the full row
  if (!d.due.certain) due.append(unsure());
  else if (d.due.date) {
    const [y, m, day] = d.due.date.split('-').map(Number);
    const sameYear = y === Number((d.today || '').slice(0, 4));
    wideDate = !sameYear;
    due.append(Object.assign(document.createElement('span'), { className: 'big', textContent: `${sameYear ? '' : `${y}년 `}${m}월 ${day}일` }));
    // third row, same as the amount tile: D-day badge, then the verification chips
    const badge = onsoriDdayBadge(d.due.dday, label);
    let b = null;
    if (badge) {
      b = Object.assign(document.createElement('span'), { className: `dday ${badge.tone}` });
      const shown = Object.assign(document.createElement('span'), { textContent: badge.text });
      shown.setAttribute('aria-hidden', 'true'); // "D-10" is read as "10일 남음" instead
      b.append(Object.assign(document.createElement('span'), { className: 'sr-only', textContent: ', ' }), shown,
        Object.assign(document.createElement('span'), { className: 'sr-only', textContent: badge.sr }));
    }
    addChips(due, verifiedLabels(d.verify?.due), b);
  }
  if (!d.amount.certain) amount.append(unsure());
  else if (d.amount.value != null) {
    const text = won(d.amount.value);
    amount.append(Object.assign(document.createElement('span'), { className: text.length > 9 ? 'big long' : 'big', textContent: text }));
    addChips(amount, verifiedLabels(d.verify?.amount));
  }
  $('tile-due').hidden = !showDue;
  $('tile-amount').hidden = !showAmount;
  $('glance').hidden = scamRisk || (!showDue && !showAmount);
  $('glance').classList.toggle('single', showDue !== showAmount || wideDate); // one tile (a job posting has no amount) takes the full row
}

// verification badges next to a value; text plus a check mark (never color alone), read together with the value
const CHECK_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const verifiedLabels = (v) => [v?.quote && '원문과 일치', v?.twice && '두 번 읽어 일치'].filter(Boolean);
function addChips(el, labels, lead = null) {
  if (!labels.length && !lead) return;
  const box = Object.assign(document.createElement('span'), { className: 'chips' });
  if (lead) box.append(lead);
  for (const t of labels) {
    const chip = Object.assign(document.createElement('span'), { className: 'vchip', innerHTML: CHECK_SVG });
    chip.append(Object.assign(document.createElement('span'), { className: 'sr-only', textContent: ', ' }), t);
    box.append(chip);
  }
  el.append(box);
}

function render(d, dataUrl) {
  enterScreen('result');
  $('inquiry').hidden = true;
  home.hidden = true;
  result.hidden = false;
  say('');

  // retake: the photo is poor; check: the photo is fine but a number did not match, so ask the institution
  $('retake').hidden = d.status === 'ok';
  $('retake-title').textContent = d.status === 'check' ? '기관에 확인해 주세요' : '다시 찍어 주세요';
  $('retake-hint').textContent = d.retake_hint || '';
  $('doc-type').textContent = d.sender ? `${d.doc_type} · ${d.sender}` : d.doc_type;
  $('result-title').textContent = d.summary;

  const scamHigh = d.scam.level === 'high';
  const scamRisk = scamHigh || d.scam.level === 'medium'; // medium: same blocks, milder words
  $('scam').hidden = !scamRisk;
  if (scamRisk) {
    $('scam-title').textContent = scamHigh ? '사기일 수 있어요' : '주의가 필요해요';
    $('scam-title').classList.toggle('danger', scamHigh);
    $('scam-title').classList.toggle('caution', !scamHigh);
    $('scam-advice').textContent = d.scam.advice;
    $('scam-reasons').replaceChildren(...d.scam.reasons.map((t) => Object.assign(document.createElement('li'), { textContent: t })));
  }

  $('actions').replaceChildren(...d.actions.map((t) => keepNumbers(document.createElement('li'), t)));
  setRow('row-actions', d.actions.length > 0);

  const due = $('due');
  $('due-label').textContent = d.doc_type === '채용공고' ? '마감' : '기한';
  const unsure = `<span class="unsure">확실하지 않음. ${d.status === 'check' ? '기관에 확인하세요' : '다시 찍어 주세요'}</span>`;
  if (!d.due.certain) {
    due.innerHTML = unsure;
  } else if (d.due.date) {
    due.innerHTML = '';
    due.append(dateKo(d.due.date), Object.assign(document.createElement('span'), { className: 'sr-only', textContent: ', ' }),
      Object.assign(document.createElement('span'), { className: 'sub', textContent: ddayKo(d.due) }));
    addChips(due, verifiedLabels(d.verify?.due));
  }
  setRow('row-due', false); // shown in the glance card instead

  const amount = $('amount');
  if (!d.amount.certain) amount.innerHTML = unsure;
  else if (d.amount.value != null) { amount.textContent = won(d.amount.value); addChips(amount, verifiedLabels(d.verify?.amount)); }
  setRow('row-amount', false); // shown in the glance card instead
  renderGlance(d, scamRisk);

  keepNumbers($('how'), d.how_to || '');
  setRow('row-how', !scamRisk && !!d.how_to);
  $('disability').textContent = d.disability_note || '';
  setRow('row-disability', !!d.disability_note);
  keepNumbers($('phone'), d.phone || '');
  if (d.phone && d.verify?.phone?.quote) addChips($('phone'), ['원문에서 확인']);
  setRow('row-phone', !!d.phone);

  $('b-ics').hidden = !(d.due.certain && d.due.date && !d.due.overdue && !scamRisk);
  $('b-call').hidden = !d.phone || scamRisk;
  if (d.phone) $('b-call').href = `tel:${d.phone.replace(/[^\d+]/g, '')}`;
  $('b-digits').hidden = !((d.amount.value != null && !scamRisk) || (d.due.date && !scamRisk) || d.phone);
  $('b-copy').hidden = !d.inquiry_message;

  $('checks').replaceChildren(...(d.checks.length ? d.checks : ['확인할 숫자가 없는 서류예요.'])
    .map((t) => Object.assign(document.createElement('li'), { textContent: t })));
  $('preview').src = dataUrl;

  fillLastRow();
  // a retake starts at its instruction; otherwise at the summary
  (d.status === 'retake' ? $('retake-title') : $('result-title')).focus();
  const ms = signal(scamHigh ? 'scam' : d.status !== 'ok' ? 'retake' : 'ok');
  // focus already reads the summary, so the screen reader gets the rest: scam, retake, due date, amount, to-dos
  if (autoread.checked) speakAfter(ms, speechText(d), speechText(d, false));
  else announce(speechText(d, false));
}

// a button left alone on the last grid row stretches to fill it
function fillLastRow(grid = document.querySelector('.controls')) {
  const btns = [...grid.children].filter((b) => !b.hidden);
  btns.forEach((b) => { b.style.gridColumn = ''; });
  const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
  const rest = btns.length % cols;
  if (rest) btns[btns.length - 1].style.gridColumn = `span ${cols - rest + 1}`;
}
const samplesGrid = document.querySelector('.samples');
fillLastRow(samplesGrid);
window.addEventListener('resize', () => {
  if (!home.hidden) fillLastRow(samplesGrid);
  if (!result.hidden) fillLastRow();
});

function speechText(d, withSummary = true) {
  const parts = [];
  // a retake ends at the instruction: one clear direction, "다시 찍어" said once
  if (d.status === 'retake') return /찍어/.test(d.retake_hint || '') ? d.retake_hint : `다시 찍어 주세요. ${d.retake_hint || ''}`.trim();
  if (d.status === 'check') parts.push(d.retake_hint);
  if (withSummary) parts.push(d.summary);
  if (d.scam.level === 'high') parts.push(`주의하세요. 사기일 수 있어요. ${d.scam.advice}`);
  if (d.scam.level === 'medium') parts.push(d.scam.advice); // the advice already opens with "주의가 필요해요"
  const scamRisk = d.scam.level === 'high' || d.scam.level === 'medium'; // the screen hides due and amount then, so does the voice
  if (d.doc_type === '채용공고' && d.disability_note) parts.push(`장애인 지원. ${d.disability_note}`);
  if (!scamRisk && d.due.date && d.due.certain) parts.push(`${d.doc_type === '채용공고' ? '마감' : '기한'}은 ${dateKo(d.due.date)}, ${ddayKo(d.due)}.`);
  if (!scamRisk && !d.due.certain) parts.push('기한은 확실하지 않아요.');
  if (!scamRisk && d.amount.value != null && d.amount.certain) parts.push(`금액은 ${won(d.amount.value)}이에요.`);
  if (!scamRisk && !d.amount.certain) parts.push('금액은 확실하지 않아요.');
  if (d.actions.length) parts.push(`해야 할 일. ${d.actions.join(' ')}`);
  return parts.join(' ');
}

function digitsText(d) {
  const parts = [];
  if (d.amount.value != null && d.scam.level !== 'high' && d.scam.level !== 'medium') parts.push(`금액, ${spell(d.amount.value)} 원.`);
  if (d.due.date && d.scam.level !== 'high' && d.scam.level !== 'medium') {
    const [y, m, day] = d.due.date.split('-');
    parts.push(`${d.doc_type === '채용공고' ? '마감' : '기한'}, ${spell(y)} 년, ${spell(m)} 월, ${spell(day)} 일.`);
  }
  if (d.phone) parts.push(`전화번호, ${spell(d.phone)}.`);
  return parts.join(' ');
}

function ics(d) {
  const ymd = d.due.date.replace(/-/g, '');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const title = esc(`${d.sender || SERVICE_NAME} ${d.doc_type === '채용공고' ? '지원 마감' : '기한'}`);
  const desc = esc([d.summary, ...d.actions].join('\n'));
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:-//${SERVICE_NAME}//KO`, 'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${ymd}-${Date.now()}@onsori`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${ymd}T000000Z`, // 09:00 KST
    `DTEND:${ymd}T003000Z`,
    `SUMMARY:${title}`,
    `DESCRIPTION:${desc}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${title} 3일 전`, 'TRIGGER:-P3D', 'END:VALARM',
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${title} 1일 전`, 'TRIGGER:-P1D', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ].map(fold).join('\r\n') + '\r\n';
}
// RFC 5545 text: escape backslash, comma, semicolon and newlines
const esc = (s) => s.replace(/[\\,;]/g, (c) => `\\${c}`).replace(/\r?\n/g, '\\n');
// RFC 5545 folding: at most 75 octets per line, continuation lines start with one space
function fold(line) {
  const enc = new TextEncoder();
  const out = [];
  let cur = '', bytes = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (bytes + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; bytes = 0; }
    cur += ch; bytes += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

// Events
// In-app camera with framing guidance. Frames are checked on the device; nothing is sent before the shot.
// Without getUserMedia the plain file input (capture) opens inside the tap; after a refusal, a separate button does.
const cam = { stream: null, timer: null, opening: false, history: [], runState: '', run: 0, said: '', saidAt: 0, toneState: '', front: false };
const small = document.createElement('canvas'), cropCanvas = document.createElement('canvas');
const BACKDROP = () => [document.querySelector('header'), home, document.querySelector('footer')];
function setInert(on) { BACKDROP().forEach((el) => { if (el) el.inert = on; }); } // focus stays in the camera dialog
async function openCamera() {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false,
  });
  if (cam.stream) { stream.getTracks().forEach((t) => t.stop()); return; } // a second stream never leaks
  cam.stream = stream;
  const track = stream.getVideoTracks()[0];
  cam.front = track?.getSettings?.().facingMode === 'user';
  track?.addEventListener('ended', () => { cancelCamera(); announce('카메라가 꺼졌어요. 다시 사진 찍기를 눌러 주세요'); });
  const v = $('cam-video');
  v.srcObject = stream;
  v.classList.toggle('mirror', cam.front);
  $('camera').hidden = false;
  setInert(true);
  enterScreen('camera');
  await v.play();
  Object.assign(cam, { history: [], runState: '', run: 0, said: '', saidAt: 0, toneState: '' });
  $('cam-hint').focus();
  cam.timer = setInterval(checkFrame, 250);
}
function closeCamera() {
  clearInterval(cam.timer);
  cam.timer = null;
  cam.stream?.getTracks().forEach((t) => t.stop());
  cam.stream = null;
  $('cam-video').srcObject = null;
  $('cam-denied').hidden = true;
  $('cam-shot').hidden = false;
  $('camera').hidden = true;
  setInert(false);
}
function cancelCamera() {
  closeCamera();
  leaveScreen();
  $('shoot').focus();
}
// never interrupt: a line already being spoken is heard to the end
function speakOnce(text) {
  if (!('speechSynthesis' in window)) { announce(text); return true; }
  if (speechSynthesis.speaking) return false;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'ko-KR';
  if (koVoice) u.voice = koVoice;
  u.rate = rate;
  speechSynthesis.speak(u);
  return true;
}
// guidance after a state holds for two frames; a tone only when the state changes; the same line again after 2.5 s
function guide(r) {
  cam.run = r.state === cam.runState ? cam.run + 1 : 1;
  cam.runState = r.state;
  if (cam.run < 2) return;
  $('cam-hint').textContent = r.hint;
  if (r.state !== cam.toneState) {
    cam.toneState = r.state;
    signal(r.state === 'ok' ? 'cam_ok' : ['dark', 'blur', 'none'].includes(r.state) ? 'cam_issue' : 'cam_move');
  }
  const now = Date.now();
  if (r.hint === cam.said && now - cam.saidAt < 2500) return;
  const spoken = autoread.checked ? speakOnce(r.hint) : (announce(r.hint), true);
  if (spoken) { cam.said = r.hint; cam.saidAt = now; }
}
function drawBox(r) {
  const c = $('cam-box'), v = $('cam-video');
  const dpr = window.devicePixelRatio || 1;
  c.width = c.clientWidth * dpr;
  c.height = c.clientHeight * dpr;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  if (!r.box || !v.videoWidth) return;
  // the video is letterboxed (object-fit: contain): map the normalized box into the shown picture
  const s = Math.min(c.width / v.videoWidth, c.height / v.videoHeight);
  const pw = v.videoWidth * s, ph = v.videoHeight * s, dx = (c.width - pw) / 2, dy = (c.height - ph) / 2;
  let x = dx + r.box.x * pw;
  const bw = r.box.w * pw;
  if (cam.front) x = c.width - x - bw;
  ctx.lineWidth = 4 * dpr;
  ctx.strokeStyle = r.state === 'ok' ? '#ffd400' : '#ffffff';
  ctx.strokeRect(x, dy + r.box.y * ph, bw, r.box.h * ph);
}
// sharpness on a center crop of the full-resolution frame (the small frame hides blur)
function cropSharpness(v) {
  const cw = Math.min(480, Math.round(v.videoWidth * 0.4)), ch = Math.min(480, Math.round(v.videoHeight * 0.4));
  cropCanvas.width = cw;
  cropCanvas.height = ch;
  const ctx = cropCanvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(v, (v.videoWidth - cw) / 2, (v.videoHeight - ch) / 2, cw, ch, 0, 0, cw, ch);
  return onsoriSharpness(ctx.getImageData(0, 0, cw, ch).data, cw, ch);
}
function checkFrame() {
  const v = $('cam-video');
  if (!cam.stream || !v.videoWidth || document.hidden) return;
  const w = 160, h = Math.round((160 * v.videoHeight) / v.videoWidth);
  small.width = w;
  small.height = h;
  const ctx = small.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(v, 0, 0, w, h);
  let r = onsoriAnalyzeFrame(ctx.getImageData(0, 0, w, h).data, w, h, { front: cam.front });
  if (r.state === 'ok') {
    const sharp = cropSharpness(v);
    if (sharp < onsoriSharpMin) r = { ...r, state: 'blur', hint: '흔들렸어요. 잠시 멈춰 주세요', sharpness: sharp };
    else r = { ...r, sharpness: sharp };
  }
  drawBox(r);
  cam.history.push(r);
  if (cam.history.length > 8) cam.history.shift();
  if (onsoriReadyToShoot(cam.history)) { takeShot(true); return; } // four steady good frames, about one second
  guide(r);
}
// full-resolution frame from the live video, then the usual resize and /api/analyze
async function takeShot(auto) {
  const v = $('cam-video');
  const stream = cam.stream;
  if (!stream || !v.videoWidth) return;
  clearInterval(cam.timer);
  cam.timer = null;
  if (auto) {
    signal('cam_shot');
    if (autoread.checked) speakOnce('찍을게요'); else announce('찍을게요');
  }
  const c = Object.assign(document.createElement('canvas'), { width: v.videoWidth, height: v.videoHeight });
  c.getContext('2d').drawImage(v, 0, 0);
  const blob = await new Promise((done) => c.toBlob(done, 'image/jpeg', 0.92));
  if (cam.stream !== stream) return; // cancelled, sent back or hidden while encoding: nothing leaves the phone
  closeCamera();
  if (blob) setTimeout(() => analyze(blob), auto ? 700 : 0); // let "찍을게요" be heard first
}
// "사진 찍기", "새로 찍기": the in-app camera, or the file input when the browser has no camera API
async function startCapture() {
  unlockSpeech();
  if (cam.opening || cam.stream) return; // a double tap never opens a second camera
  if (onsoriCameraPlan({ hasGetUserMedia: !!navigator.mediaDevices?.getUserMedia }) === 'file-now') { $('file').click(); return; }
  cam.opening = true;
  try {
    await openCamera();
  } catch {
    // refused or no camera: never open the file input from here (the tap's activation may have expired);
    // show a big button in the camera's place and let the next tap open the system camera
    closeCamera();
    $('cam-hint').textContent = '카메라를 열 수 없어요';
    $('cam-denied').hidden = false;
    $('cam-shot').hidden = true;
    $('camera').hidden = false;
    setInert(true);
    enterScreen('camera');
    $('cam-fallback').focus();
    notify('카메라를 열 수 없어요. 기본 카메라로 찍기 버튼을 눌러 주세요');
  } finally {
    cam.opening = false;
  }
}
$('shoot').addEventListener('click', startCapture);
$('cam-fallback').addEventListener('click', () => {
  closeCamera();
  leaveScreen();
  $('file').click(); // a fresh tap: the system camera through the file input
});
$('cam-shot').addEventListener('click', () => takeShot(false));
$('cam-cancel').addEventListener('click', () => { hush(); cancelCamera(); });
$('camera').addEventListener('keydown', (e) => { if (e.key === 'Escape') $('cam-cancel').click(); });
// leaving the app (lock screen, app switch): close the camera so nothing is captured unseen
document.addEventListener('visibilitychange', () => { if (document.hidden && !$('camera').hidden) { hush(); cancelCamera(); } });
$('pick').addEventListener('click', () => { unlockSpeech(); $('album').click(); });
[$('file'), $('album')].forEach((input) => input.addEventListener('change', (e) => {
  resumeAudio(); // the camera app may have interrupted the AudioContext
  const f = e.target.files[0];
  e.target.value = '';
  if (f) analyze(f);
}));
document.querySelectorAll('[data-sample]').forEach((b) => b.addEventListener('click', async () => {
  unlockSpeech();
  analyze(fetch(`samples/${b.dataset.sample}`).then((r) => {
    if (!r.ok) throw new Error();
    return r.blob();
  }));
}));

// confirmation under the buttons; also spoken when auto-read is on
const confirmMsg = (msg) => { say(msg); if (autoread.checked) speak(msg, 0, ''); };
$('b-replay').addEventListener('click', () => { say(''); if (current) speak(speechText(current)); });
$('b-stop').addEventListener('click', () => { hush(); say('읽기를 멈췄어요.'); }); // shown only: speaking it would undo the stop
$('b-digits').addEventListener('click', () => current && speak(digitsText(current), 0.15));
$('b-ics').addEventListener('click', () => {
  const a = Object.assign(document.createElement('a'), {
    href: URL.createObjectURL(new Blob([ics(current)], { type: 'text/calendar' })),
    download: 'reminder.ics',
  });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  confirmMsg('일정 파일을 만들었어요. 파일을 열어 캘린더에 추가해야 알림이 와요.');
});
$('b-copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(current.inquiry_message);
    $('inquiry').hidden = true;
    confirmMsg('문의 문자를 복사했어요.');
  } catch {
    // no clipboard (permission, in-app browser): show the message so it can be selected by hand
    $('inquiry').textContent = current.inquiry_message;
    $('inquiry').hidden = false;
    confirmMsg('복사하지 못했어요. 아래 문의 문자를 길게 눌러 복사해 주세요.');
  }
});
$('b-retake-shoot').addEventListener('click', () => { hush(); startCapture(); });
$('b-again').addEventListener('click', () => { hush(); startCapture(); }); // the result stays if the camera is dismissed
$('b-clear').addEventListener('click', () => {
  leaveScreen();
  hush();
  clearLive();
  current = null;
  lastBlob = null;
  ['retake-hint', 'doc-type', 'result-title', 'scam-advice', 'due', 'amount', 'how', 'disability', 'phone', 'glance-due', 'glance-amount'].forEach((id) => { $(id).textContent = ''; });
  $('glance').hidden = true;
  ['scam-reasons', 'actions', 'checks'].forEach((id) => $(id).replaceChildren());
  $('preview').removeAttribute('src');
  $('loading-img').removeAttribute('src');
  $('loading-img').hidden = true;
  $('inquiry').hidden = true;
  result.hidden = true;
  home.hidden = false;
  say(''); // focus lands on 사진 찍기; the confirmation goes to the screen reader only, no stray line under the card
  announce('결과를 지웠어요.');
  $('shoot').focus();
  fillLastRow(samplesGrid); // the text size may have changed while the result was open
});
// back on a result after midnight: recount the D-day (Asia/Seoul) for the card
document.addEventListener('visibilitychange', () => {
  if (document.hidden || result.hidden || !current?.due?.date || !current.due.certain) return;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
  if (today === current.today) return;
  const utc = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  current.today = today;
  current.due.dday = Math.round((utc(current.due.date) - utc(today)) / 86400000);
  current.due.overdue = current.due.dday < 0;
  renderGlance(current, current.scam.level === 'high' || current.scam.level === 'medium');
});
