// Onsori client: resize the photo, call /api/analyze, then show and speak the result.
const SERVICE_NAME = '온소리';
document.title = SERVICE_NAME;
document.querySelectorAll('[data-service-name]').forEach((el) => { el.textContent = SERVICE_NAME; });

const $ = (id) => document.getElementById(id);
const result = $('result'), settings = $('settings'), status = $('status');
let current = null;
let busy = false;
let rate = 1; // speech rate, set by the speed choices

const store = (() => { try { return window.localStorage; } catch { return null; } })(); // storage may be blocked
const stored = (k) => { try { return store.getItem(k); } catch { return null; } };
const remember = (k, v) => { try { store.setItem(k, v); } catch { /* not saved, still works this visit */ } };

// Screens: exactly one shows at a time. Each has its own tab title, and every change starts at the top of the page.
const SCREENS = { home: SERVICE_NAME, settings: `설정 - ${SERVICE_NAME}`, loading: `서류 읽는 중 - ${SERVICE_NAME}`, result: `읽은 결과 - ${SERVICE_NAME}` };
let shown = 'home';
// Tap shield: for half a second after the screen changes, taps do nothing. The second tap of a double tap (tremor, habit)
// must not land on whatever the new screen put under the finger, least of all on a button that sends a photo.
let shieldUntil = 0;
const shield = () => { shieldUntil = Date.now() + 500; };
document.addEventListener('click', (e) => {
  if (e.isTrusted && Date.now() < shieldUntil) { e.preventDefault(); e.stopPropagation(); }
}, true);
function show(name) {
  shown = name;
  shield();
  for (const id of Object.keys(SCREENS)) $(id).hidden = id !== name;
  document.title = SCREENS[name];
  $('b-settings').hidden = name === 'loading' || name === 'settings'; // nothing to adjust mid-read; settings has its own way out
  window.scrollTo(0, 0);
}

// One-of-three choices (text size, theme, reading speed) are native radio groups; groups for the same setting stay in step
const choices = (name) => document.querySelectorAll(`[data-choice="${name}"]`);
function setChoice(name, value) { choices(name).forEach((r) => { r.checked = r.value === String(value); }); }
function onChoice(name, fn) {
  choices(name).forEach((r) => r.addEventListener('change', () => { if (r.checked) { setChoice(name, r.value); fn(r.value); } }));
}

// auto-read on/off: off for screen reader users so speech and live-region announcements don't overlap.
// The home and settings switches show the same value.
const autoread = { checked: stored('onsori.autoread') !== 'off' };
const autoreadSwitches = [...document.querySelectorAll('[data-pref="autoread"]')];
function setAutoread(on) { autoread.checked = on; autoreadSwitches.forEach((sw) => { sw.checked = on; }); }
setAutoread(autoread.checked);
autoreadSwitches.forEach((sw) => sw.addEventListener('change', () => {
  setAutoread(sw.checked);
  remember('onsori.autoread', sw.checked ? 'on' : 'off');
}));

// reading speed: 0.8 / 1.0 / 1.25, saved per browser when storage allows
const savedRate = Number(stored('onsori.rate'));
if ([0.8, 1, 1.25].includes(savedRate)) rate = savedRate;
setChoice('rate', rate);
let rateTimer = null;
onChoice('rate', (v) => {
  rate = Number(v);
  remember('onsori.rate', v);
  clearTimeout(rateTimer);
  if (!autoread.checked) return; // a screen reader is talking: stay quiet
  // hear the new speed, after a short pause: arrow keys pass through 보통 on the way from 느리게 to 빠르게
  rateTimer = setTimeout(() => {
    if (!result.hidden && current) speak(speechText(current));
    else speak('이 속도로 읽어 드려요.', 0, '');
  }, 300);
});

// Display settings: text size (보통 / 크게 / 아주 크게), theme (자동 / 밝게 / 어둡게) and higher contrast.
// prefs.js already applied the saved look before the first paint; here the controls are tied to it.
const TEXT_NAMES = { normal: '보통', large: '크게', xlarge: '아주 크게' }, THEME_NAMES = { auto: '자동', light: '밝게', dark: '어둡게' };
const sysQuery = (q) => window.matchMedia(q);
const prefs = globalThis.onsoriPrefs; // missing only if prefs.js failed to load: everything else still works, in the default look
let look = prefs ? prefs.resolve(prefs.read(store), prefs.system(sysQuery)) : null;
// change: the choice the user just made ({} when only the system setting moved); said: its screen reader confirmation
function setLook(change = {}, said = '') {
  if (!prefs) return;
  const chosen = { text: look.text, theme: look.themeChoice, contrast: look.contrastChoice === 'auto' ? null : look.contrastChoice };
  look = prefs.resolve({ ...chosen, ...change }, prefs.system(sysQuery));
  if (Object.keys(change).length) prefs.save(store, look);
  prefs.apply(document.documentElement, look);
  setChoice('text', look.text);
  setChoice('theme', look.themeChoice);
  $('contrast').checked = look.contrast === 'more';
  // the browser's own bars take the page color, so a dark theme has no bright strip on top
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  if (said) announce(said);
}
setLook();
onChoice('text', (v) => setLook({ text: v }, `글자 크기를 바꿨어요. ${TEXT_NAMES[v]}.`));
onChoice('theme', (v) => setLook({ theme: v }, `화면 색을 바꿨어요. ${THEME_NAMES[v]}.`));
$('contrast').addEventListener('change', (e) => setLook({ contrast: e.target.checked ? 'on' : 'off' }, `대비 더 높게를 ${e.target.checked ? '켰어요' : '껐어요'}.`));
// the system switching to dark mode or higher contrast while the app is open: follow it where the choice is automatic
['(prefers-color-scheme: dark)', '(prefers-contrast: more)'].forEach((q) => sysQuery(q).addEventListener?.('change', () => setLook()));

// Settings screen: opened from the header on the home or a result screen. Closing it (button or Android back)
// returns to that screen as it was; the close button goes through history so both paths are one.
let settingsFrom = 'home', settingsClosing = false;
function openSettings() {
  settingsFrom = shown;
  settingsClosing = false;
  show('settings');
  $('settings-title').focus();
}
function closeSettings() {
  show(settingsFrom);
  $('b-settings').focus();
}
$('b-settings').addEventListener('click', () => { history.pushState({ onsori: 'settings' }, ''); openSettings(); });
$('b-settings-close').addEventListener('click', () => {
  if (settingsClosing) return; // a second tap must not go back twice and leave the site
  settingsClosing = true;
  history.back();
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
  document.querySelectorAll('#autoread-note, #autoread-s-note').forEach((n) => { n.textContent = '이 브라우저에서는 소리로 읽어 드릴 수 없어요. 결과는 화면 글자로 보여 드려요.'; });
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
  clearTimeout(rateTimer);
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
const say = (msg, scroll = true) => {
  status.textContent = msg;
  if (msg && scroll && !result.hidden) status.scrollIntoView({ block: 'nearest' }); // the confirmation sits under the buttons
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
  // forward into a settings entry left by an earlier close: open settings again, never touch the screen underneath
  if (history.state?.onsori === 'settings') { if (settings.hidden && shown !== 'loading' && $('camera').hidden) openSettings(); return; }
  if (!settings.hidden) { closeSettings(); return; } // back from settings: the screen underneath is untouched
  if (!$('camera').hidden) { cancelCamera(true); return; } // back from the camera: a result underneath stays
  if (!loading.hidden) { run++; ctrl?.abort(); busy = false; stopLoading(); show('home'); $('shoot').focus(); }
  if (!result.hidden) $('b-clear').click();
});

function showLoading() {
  enterScreen('loading');
  show('loading');
  $('loading-title').textContent = '서류를 읽고 있어요';
  $('loading-error').hidden = true;
  $('b-retry').hidden = true;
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
  show('loading'); // also when a result failed halfway through drawing: never leave a half-filled result up
  say('');
  $('loading-title').textContent = '읽지 못했어요';
  ['loader', 'stage', 'steps', 'elapsed'].forEach((id) => { $(id).hidden = true; });
  // what went wrong, then what to do next; nothing to retry after a failed sample download or an unreadable file
  const full = `${msg} ${lastBlob ? '다시 해 보기 버튼을 누르면 같은 사진으로 다시 읽어요.' : '처음으로 버튼을 눌러 돌아가 주세요.'}`;
  $('loading-msg').textContent = full;
  $('loading-error').hidden = false;
  $('b-retry').hidden = !lastBlob;
  $('b-cancel').textContent = '처음으로';
  $('loading-msg').focus();
  if (autoread.checked) speak(full, 0, ''); // focus already reads it; no second copy in the live region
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
    if (!r.ok) {
      const msg = data.error || (r.status === 413 ? '사진이 너무 커요.' : '서류를 읽지 못했어요. 잠시 후 다시 해 주세요.');
      if (r.status !== 400 && r.status !== 413) throw new Error(msg);
      lastBlob = null; // the same photo would be refused again: no "다시 해 보기", ask for another photo instead
      throw new Error(`${msg} 다른 사진으로 해 주세요.`);
    }
    if (!data || typeof data.summary !== 'string' || !Array.isArray(data.actions) || !data.due || !data.amount || !data.scam) {
      throw new Error('서류를 읽지 못했어요. 잠시 후 다시 해 주세요.');
    }
    stopLoading();
    render(data, dataUrl);
    current = data; // adopted only once it is fully drawn
  } catch (e) {
    if (my !== run) return;
    loadingError(timedOut ? '시간이 너무 오래 걸려요. 잠시 후 다시 해 주세요.'
      : e.message && /[가-힣]/.test(e.message) ? e.message : '연결이 끊겼어요. 인터넷 연결을 확인해 주세요.');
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
  show('home');
  say('');
  $('shoot').focus();
  if (wasReading) notify('취소했어요.');
});
$('b-retry').addEventListener('click', () => { unlockSpeech(); analyze(lastBlob); });

// small DOM helpers: an element with a class and text, and an icon from the sprite in index.html (always decorative)
const el = (tag, className = '', text = '') => Object.assign(document.createElement(tag), { className, textContent: text });
const icon = (name) => `<svg class="ico" aria-hidden="true" focusable="false"><use href="#i-${name}"/></svg>`;

// phone numbers never break at their hyphen ("1577-" / "0000"); the text itself is unchanged for screen readers
const PHONE_IN_TEXT = /\+?\d{2,4}(?:[-.]\d{3,4}){1,2}|\d{1,3}(?:,\d{3})+원?/g; // phone numbers and amounts ("126,540원")
function keepNumbers(box, text) {
  const parts = [];
  let at = 0;
  for (const m of text.matchAll(PHONE_IN_TEXT)) {
    parts.push(text.slice(at, m.index), el('span', 'keep', m[0]));
    at = m.index + m[0].length;
  }
  parts.push(text.slice(at));
  box.replaceChildren(...parts);
  return box;
}

const setRow = (id, on) => { $(id).hidden = !on; };

// "확실하지 않음": a question-mark icon and words, never color alone
function unsureMark() {
  const s = el('span', 'unsure');
  s.innerHTML = icon('unsure');
  s.append(el('span', '', '확실하지 않음'));
  return s;
}

// Glance tiles right under the title: the due date with a D-day badge, and the amount, each with its verification badges.
// Hidden for scam risk (the warning speaks instead) and when the document has neither value.
const BADGE_ICON = { warning: 'caution', danger: 'danger' }; // urgency is an icon and an edge style as well as a color
function renderGlance(d, scamRisk) {
  const label = d.doc_type === '채용공고' ? '마감' : '기한';
  const due = $('glance-due'), amount = $('glance-amount');
  $('glance-due-label').textContent = label;
  due.replaceChildren(); amount.replaceChildren();
  const showDue = !d.due.certain || !!d.due.date;
  const showAmount = !d.amount.certain || d.amount.value != null;
  if (!d.due.certain) due.append(unsureMark());
  else if (d.due.date) {
    const [y, m, day] = d.due.date.split('-').map(Number);
    // the year shows only when it is not this year; year and day each stay whole when the line wraps
    const value = el('span', 'value');
    if (y !== Number((d.today || '').slice(0, 4))) value.append(el('span', 'keep', `${y}년`), ' ');
    value.append(el('span', 'keep', `${m}월 ${day}일`));
    due.append(value);
    const badge = onsoriDdayBadge(d.due.dday, label);
    let b = null;
    if (badge) {
      b = el('span', `badge ${badge.tone}`);
      if (BADGE_ICON[badge.tone]) b.innerHTML = icon(BADGE_ICON[badge.tone]);
      const text = el('span', '', badge.text);
      text.setAttribute('aria-hidden', 'true'); // "D-10" is read as "10일 남음" instead
      b.append(el('span', 'sr-only', ', '), text, el('span', 'sr-only', badge.sr));
    }
    addChips(due, verifiedLabels(d.verify?.due), b);
  }
  if (!d.amount.certain) amount.append(unsureMark());
  else if (d.amount.value != null) {
    const text = won(d.amount.value);
    amount.append(el('span', text.length > 9 ? 'value long' : 'value', text)); // seven digits or more step down a size
    addChips(amount, verifiedLabels(d.verify?.amount));
  }
  setRow('tile-due', showDue);
  setRow('tile-amount', showAmount);
  $('tile-due').classList.toggle('is-unsure', !d.due.certain);
  $('tile-amount').classList.toggle('is-unsure', !d.amount.certain);
  $('glance').hidden = scamRisk || (!showDue && !showAmount);
}

// verification badges next to a value; a check mark plus words (never color alone), read together with the value
const verifiedLabels = (v) => [v?.quote && '원문과 일치', v?.twice && '두 번 읽어 일치'].filter(Boolean);
function addChips(box, labels, lead = null) {
  if (!labels.length && !lead) return;
  const chips = el('span', 'chips');
  if (lead) chips.append(lead);
  for (const t of labels) {
    const chip = el('span', 'badge ok');
    chip.innerHTML = icon('check');
    chip.append(el('span', 'sr-only', ', '), t);
    chips.append(chip);
  }
  box.append(chips);
}

function render(d, dataUrl) {
  enterScreen('result');
  $('inquiry').hidden = true;
  show('result');
  say('');

  // retake: the photo is poor; check: the photo is fine but a number did not match, so ask the institution
  $('retake').hidden = d.status === 'ok';
  $('retake-title').textContent = d.status === 'check' ? '기관에 확인해 주세요' : '다시 찍어 주세요';
  $('retake-hint').textContent = d.retake_hint || '';
  $('b-retake-shoot').hidden = d.status === 'check'; // a new photo would not help there; 새로 찍기 stays further down
  $('doc-type').textContent = d.sender ? `${d.doc_type} · ${d.sender}` : d.doc_type;
  $('result-title').textContent = d.summary;

  const scamHigh = d.scam.level === 'high';
  const scamRisk = scamHigh || d.scam.level === 'medium'; // medium: same blocks, milder words
  $('scam').hidden = !scamRisk;
  if (scamRisk) {
    // danger: octagon icon and a solid edge; caution: triangle icon and a dashed edge. The words differ too.
    $('scam-title').textContent = scamHigh ? '사기일 수 있어요' : '주의가 필요해요';
    $('scam').classList.toggle('is-danger', scamHigh);
    $('scam').classList.toggle('is-caution', !scamHigh);
    $('scam-icon').innerHTML = icon(scamHigh ? 'danger' : 'caution');
    $('scam-advice').textContent = d.scam.advice;
    $('scam-reasons').replaceChildren(...d.scam.reasons.map((t) => el('li', '', t)));
  }

  renderGlance(d, scamRisk); // due date and amount live in the glance tiles only
  $('actions').replaceChildren(...d.actions.map((t) => keepNumbers(document.createElement('li'), t)));
  setRow('row-actions', d.actions.length > 0);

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

  $('checks').replaceChildren(...(d.checks.length ? d.checks : ['확인할 숫자가 없는 서류예요.']).map((t) => el('li', '', t)));
  $('preview').src = dataUrl;

  // a retake starts at its instruction; otherwise at the summary
  (d.status === 'retake' ? $('retake-title') : $('result-title')).focus();
  const ms = signal(scamHigh ? 'scam' : d.status !== 'ok' ? 'retake' : 'ok');
  // focus already reads the summary, so the screen reader gets the rest: scam, retake, due date, amount, to-dos
  if (autoread.checked) speakAfter(ms, speechText(d), speechText(d, false));
  else announce(speechText(d, false));
}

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
const cam = { stream: null, timer: null, opening: false, opener: null, history: [], runState: '', run: 0, said: '', saidAt: 0, toneState: '', front: false };
const small = document.createElement('canvas'), cropCanvas = document.createElement('canvas');
// the camera dialog: everything behind it goes inert so focus stays inside (the live region stays reachable)
function setCamera(open) {
  shield();
  $('camera').hidden = !open;
  document.querySelectorAll('.skip, header, footer, main > section:not(#camera)').forEach((part) => { part.inert = open; });
  document.title = open ? `사진 찍기 - ${SERVICE_NAME}` : SCREENS[shown];
}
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
  setCamera(true);
  enterScreen('camera');
  // cancelled while the picture was starting: that is not a camera failure, so no "카메라를 열 수 없어요" screen
  try { await v.play(); } catch (e) { if (cam.stream !== stream) return; throw e; }
  if (cam.stream !== stream) return;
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
  setCamera(false);
}
// the history entry the camera took over goes back to the screen underneath: a result stays a result
const restoreEntry = () => { if (shown === 'result') history.replaceState({ onsori: 'result' }, ''); else leaveScreen(); };
// focus returns to the button that opened the camera (사진 찍기, or 새로 찍기 on a result)
const focusOpener = () => (cam.opener && !cam.opener.closest('[hidden]') ? cam.opener : $('shoot')).focus();
// viaBack: Android back already moved to the entry before the camera's, so a result underneath gets its entry back
function cancelCamera(viaBack = false) {
  closeCamera();
  if (!viaBack) restoreEntry();
  else if (shown === 'result') history.pushState({ onsori: 'result' }, '');
  focusOpener();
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
  // framed: a solid yellow outline; not yet: a dashed white one (line style as well as color)
  ctx.lineWidth = 6 * dpr;
  ctx.strokeStyle = r.state === 'ok' ? '#ffd400' : '#ffffff';
  ctx.setLineDash(r.state === 'ok' ? [] : [18 * dpr, 12 * dpr]);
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
async function startCapture(opener) {
  unlockSpeech();
  if (cam.opening || cam.stream) return; // a double tap never opens a second camera
  cam.opener = opener;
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
    setCamera(true);
    enterScreen('camera');
    $('cam-fallback').focus();
    notify('카메라를 열 수 없어요. 기본 카메라로 찍기 버튼을 눌러 주세요');
  } finally {
    cam.opening = false;
  }
}
$('shoot').addEventListener('click', () => startCapture($('shoot')));
$('cam-fallback').addEventListener('click', () => {
  closeCamera();
  restoreEntry();
  focusOpener(); // where focus lands again if the file dialog is dismissed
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
// shown only (speaking it would undo the stop); the page does not jump away from what is being read
$('b-stop').addEventListener('click', () => { hush(); say('읽기를 멈췄어요.', false); });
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
// the result stays if the camera is dismissed (취소, Esc or Android back)
$('b-retake-shoot').addEventListener('click', () => { hush(); startCapture($('b-retake-shoot')); });
$('b-again').addEventListener('click', () => { hush(); startCapture($('b-again')); });
$('b-clear').addEventListener('click', () => {
  leaveScreen();
  hush();
  clearLive();
  current = null;
  lastBlob = null;
  ['retake-hint', 'doc-type', 'result-title', 'scam-advice', 'how', 'disability', 'phone', 'glance-due', 'glance-amount', 'inquiry'].forEach((id) => { $(id).textContent = ''; });
  $('b-call').href = '#'; // the phone number leaves with the result
  $('glance').hidden = true;
  ['scam-reasons', 'actions', 'checks'].forEach((id) => $(id).replaceChildren());
  $('preview').removeAttribute('src');
  $('loading-img').removeAttribute('src');
  $('loading-img').hidden = true;
  $('inquiry').hidden = true;
  show('home');
  say(''); // focus lands on 사진 찍기; the confirmation goes to the screen reader only
  announce('결과를 지웠어요.');
  $('shoot').focus();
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
