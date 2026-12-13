// Onsori client: resize the photo, call /api/analyze, then show and speak the result.
const SERVICE_NAME = '온소리';
document.title = SERVICE_NAME;
document.querySelectorAll('[data-service-name]').forEach((el) => { el.textContent = SERVICE_NAME; });

const $ = (id) => document.getElementById(id);
const core = globalThis.onsoriCore; // what a reading shows and says, and the other rules shared with npm test (core.js)
const result = $('result'), status = $('status');
let current = null;
let busy = false;
let rate = 1; // speech rate, set by the speed choices

const store = (() => { try { return window.localStorage; } catch { return null; } })(); // storage may be blocked
const stored = (k) => { try { return store.getItem(k); } catch { return null; } };
const remember = (k, v) => { try { store.setItem(k, v); } catch { /* not saved, still works this visit */ } };

// A script the page cannot work without did not arrive: say so, and switch off the buttons that would do nothing
if (!core || !globalThis.onsoriDdayBadge || !globalThis.onsoriAnalyzeFrame) {
  $('load-error').hidden = false;
  document.querySelectorAll('#home .btn').forEach((b) => { b.disabled = true; });
}

// Screens: exactly one shows at a time. Each has its own tab title (a failed read too), and every change starts at
// the top of the page. Leaving a screen also ends what it was saying: its voice, its queued lines and the hidden
// read-out for screen readers never carry over to the next one.
const SCREENS = ['home', 'settings', 'consent', 'loading', 'result'];
const TITLES = {
  home: SERVICE_NAME, settings: `설정 - ${SERVICE_NAME}`, consent: `사진 보내기 확인 - ${SERVICE_NAME}`,
  loading: `서류 읽는 중 - ${SERVICE_NAME}`, error: `읽지 못했어요 - ${SERVICE_NAME}`, result: `읽은 결과 - ${SERVICE_NAME}`,
};
let shown = 'home';
// Tap shield: the second tap of a double tap (tremor, habit) must not land on whatever the new screen put under the
// finger. Only a pointer tap close to the tap that changed the screen is dropped, for half a second. Keyboard and
// assistive-technology clicks, and a tap anywhere else, always go through; duplicate requests are stopped by `busy`.
let shieldUntil = 0, shieldTap = null, lastTap = null;
const shield = () => {
  shieldUntil = Date.now() + 500;
  shieldTap = lastTap && Date.now() - lastTap.at < 1000 ? lastTap : null; // the tap that brought the change, if a tap did
};
document.addEventListener('click', (e) => {
  if (e.isTrusted && Date.now() < shieldUntil && core.repeatTap(e, shieldTap)) { e.preventDefault(); e.stopPropagation(); return; }
  if (e.isTrusted && e.detail > 0) lastTap = { at: Date.now(), x: e.clientX, y: e.clientY };
}, true);
function show(name, title = TITLES[name]) {
  shown = name;
  shield();
  hush();
  clearLive();
  $('home-status').textContent = '';
  for (const id of SCREENS) $(id).hidden = id !== name;
  document.title = title;
  $('b-settings').hidden = name !== 'home' && name !== 'result'; // nothing to adjust mid-read; settings has its own way out
  fitBar();
  window.scrollTo(0, 0);
}
// 본문으로 건너뛰기: focus and the view move to the screen in front. Never a hash navigation: the browser reports that
// like a step back, which would close the screen the reader is on.
document.querySelector('.skip').addEventListener('click', (e) => {
  e.preventDefault();
  $('main').focus({ preventScroll: true });
  $('main').scrollIntoView();
});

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
  if (!sw.checked) hush(); // off means quiet now: the line being read and any line about to be read stop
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
    if (!autoread.checked) return; // switched off in the meantime
    if (shown === 'result' && current) speak(core.speech(current).voice);
    else speak('이 속도로 읽어 드려요.', 0, '');
  }, 300);
});

// Display settings: text size (보통 / 크게 / 아주 크게), theme (자동 / 밝게 / 어둡게) and higher contrast.
// prefs.js already applied the saved look before the first paint; here the controls are tied to it.
const TEXT_NAMES = { normal: '보통', large: '크게', xlarge: '아주 크게' }, THEME_NAMES = { auto: '자동', light: '밝게', dark: '어둡게' };
const sysQuery = (q) => window.matchMedia(q);
const prefs = globalThis.onsoriPrefs; // missing only if prefs.js failed to load: everything else still works, in the default look
if (!prefs) { // the look cannot change then: the choices show the look in use, are switched off, and the settings screen says why
  setChoice('text', 'normal');
  setChoice('theme', 'auto');
  [...choices('text'), ...choices('theme'), $('contrast')].forEach((c) => { c.disabled = true; });
  $('prefs-error').hidden = false;
}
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
  refreshToday(); // the date may have changed while settings was open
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
// srText: what the screen reader gets if speech fails (the result screen leaves out the heading that focus already reads)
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
// every screen change empties it (show, setCamera): a read-out never outlives the screen it belonged to
const clearLive = () => { clearTimeout(liveTimer); clearTimeout(speechCheck); $('sr-live').textContent = ''; };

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

// Waiting screen: the title, the seconds that have really passed, and 취소. No stage names: the server reports none.
const job = core && core.jobs(); // the one photo being read; ended by cancel, back, 처음으로 and leaving the app before it is sent
let tick = null, lastBlob = null, loadingAt = 0;
// voice when auto-read is on, else the hidden live region so a screen reader reads it
const notify = (msg, after = 0) => (autoread.checked ? speakAfter(after, msg) : announce(msg));

// Android back: loading and result are history entries, so back returns home instead of leaving the site
function enterScreen(name) {
  if (history.state?.onsori) history.replaceState({ onsori: name }, '');
  else history.pushState({ onsori: name }, '');
}
const leaveScreen = () => { if (history.state?.onsori) history.replaceState(null, ''); };
leaveScreen(); // after a reload the page starts on the first screen: the entry it starts on must not still name another
let lastHash = location.hash;
window.addEventListener('popstate', () => {
  // an in-page link (only the hash moved) is not a step between screens: nothing is closed or cleared for it
  if (location.hash !== lastHash) { lastHash = location.hash; return; }
  if (shown === 'settings') { closeSettings(); return; } // back from settings: the screen underneath is untouched
  // forward into a settings entry left by an earlier close: open settings again, never touch the screen underneath
  if (history.state?.onsori === 'settings') { if ((shown === 'home' || shown === 'result') && $('camera').hidden) openSettings(); return; }
  if (shown === 'consent') { closeConsent(true); focusOpener(); return; }
  if (!$('camera').hidden) { cancelCamera(true); return; } // back from the camera: a result underneath stays
  if (shown === 'loading') goHome($('loading-error').hidden ? '취소했어요.' : '', true);
  else if (shown === 'result') goHome('결과를 지웠어요.');
});

function showLoading() {
  enterScreen('loading');
  show('loading');
  $('loading-title').textContent = '서류를 읽고 있어요';
  $('loading-error').hidden = true;
  $('b-retry').hidden = true;
  $('b-cancel').textContent = '취소';
  ['loader', 'elapsed'].forEach((id) => { $(id).hidden = false; });
  $('loading-img').hidden = true;
  $('loading-title').focus();
  loadingAt = Date.now();
  let shownSec = -1, nudged = false;
  const update = () => {
    const sec = Math.floor((Date.now() - loadingAt) / 1000);
    if (sec === shownSec) return; // the page is written to only when the number changes
    shownSec = sec;
    $('elapsed').textContent = `${sec}초 지났어요. 보통 10초쯤 걸려요.`;
    if (!nudged && sec >= 8) { nudged = true; notify('조금만 더 기다려 주세요.'); }
  };
  update();
  clearInterval(tick);
  tick = setInterval(update, 250);
}
function stopLoading() {
  clearInterval(tick);
  hush();
}
function loadingError(msg) {
  stopLoading();
  show('loading', TITLES.error); // also when a result failed halfway through drawing: never leave a half-filled result up
  shieldTap = null; // the answer arrived by itself: no tap brought this screen, so there is no second tap to drop
  say('');
  $('loading-title').textContent = '읽지 못했어요';
  ['loader', 'elapsed'].forEach((id) => { $(id).hidden = true; });
  // what went wrong, then what to do next; nothing to retry after a failed sample download or an unreadable file
  const full = `${msg} ${lastBlob ? '다시 해 보기 버튼을 누르면 같은 사진으로 다시 읽어요.' : '처음으로 버튼을 눌러 돌아가 주세요.'}`;
  $('loading-msg').textContent = full;
  $('loading-error').hidden = false;
  $('b-retry').hidden = !lastBlob;
  $('b-cancel').textContent = '처음으로';
  $('loading-msg').focus();
  if (autoread.checked) speak(full, 0, ''); // focus already reads it; no second copy in the live region
}

// Nothing of a paper stays behind: the reading, the photo, and every place on the page that showed them
function wipe() {
  current = null;
  lastBlob = null;
  ['retake-hint', 'result-title', 'scam-advice', 'summary', 'sender', 'how', 'disability', 'phone', 'glance-due', 'glance-amount', 'inquiry', 'status', 'loading-msg']
    .forEach((id) => { $(id).textContent = ''; });
  ['actions', 'checks'].forEach((id) => $(id).replaceChildren());
  $('b-call').href = '#'; // the phone number leaves with the result
  $('glance').hidden = true;
  $('inquiry').hidden = true;
  ['preview', 'loading-img'].forEach((id) => $(id).removeAttribute('src'));
  $('loading-img').hidden = true;
}
// Back to the first screen (취소, 처음으로, 결과 지우기, Android back): the job ends, so nothing more is sent, and the
// paper is wiped. said goes to the voice when voiced, else to the screen reader only (focus lands on a button).
function goHome(said = '', voiced = false, focus = $('shoot')) {
  job.end();
  busy = false;
  stopLoading();
  wipe();
  leaveScreen();
  show('home');
  focus.focus();
  if (said) (voiced ? notify : announce)(said);
}

// Main flow
// a failure already put in the user's words (the rest are named in core.failText)
const told = (msg) => Object.assign(new Error(msg), { told: true });
// blob may be a promise (sample download), so the waiting screen shows on the tap itself.
// wait: how long the photo is held before it is sent (after an automatic shot, so "찍었어요" is heard first). The
// waiting screen with 취소 is already up during that time; cancel, back or leaving the app then sends nothing.
async function analyze(blob, { wait = 0, sample = false } = {}) {
  Promise.resolve(blob).catch(() => {}); // a failed sample download is reported below, or dropped with its job
  if (busy) return;
  busy = true;
  wipe(); // one paper at a time: the previous reading and photo are gone before the next is read
  const my = job.start();
  say('');
  showLoading();
  let timer = null, timedOut = false, kind = sample ? 'sample' : 'read';
  try {
    if (wait) {
      notify('찍었어요.');
      if (!(await job.wait(my, wait))) return;
    }
    notify('사진을 받았어요. 10초쯤 걸려요.', signal('start'));
    const b = await blob;
    if (!job.alive(my)) return; // cancelled meanwhile: never adopt this photo for a later retry
    lastBlob = b;
    kind = 'read';
    const { dataUrl, base64 } = await toJpeg(b).catch(() => {
      if (job.alive(my)) lastBlob = null; // a job ended meanwhile leaves the next job's photo alone
      throw told('사진을 열지 못했어요. 다른 사진으로 해 주세요.');
    });
    if (!job.alive(my)) return; // asked once more right before the photo leaves the phone
    $('loading-img').src = dataUrl;
    $('loading-img').hidden = false;
    timer = setTimeout(() => { timedOut = true; job.abort(); }, 55000); // server gives up at 45 s, function limit is 60 s
    const r = await fetch('/api/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ image: base64, media_type: 'image/jpeg' }),
      signal: job.signal,
    });
    const data = await r.json().catch(() => ({}));
    if (!job.alive(my)) return;
    if (timedOut) throw new Error();
    if (!r.ok) {
      const msg = data.error || (r.status === 413 ? '사진이 너무 커요.' : '서류를 읽지 못했어요. 잠시 후 다시 해 주세요.');
      if (r.status !== 400 && r.status !== 413) throw told(msg);
      lastBlob = null; // the same photo would be refused again: no "다시 해 보기", ask for another photo instead
      throw told(`${msg} 다른 사진으로 해 주세요.`);
    }
    if (!data || typeof data.summary !== 'string' || !Array.isArray(data.actions) || !data.due || !data.amount || !data.scam) {
      throw told('서류를 읽지 못했어요. 잠시 후 다시 해 주세요.');
    }
    stopLoading();
    try { render(data, dataUrl); } catch { throw told('결과를 보여 주지 못했어요. 잠시 후 다시 해 주세요.'); }
    lastBlob = null; // read: the photo itself is no longer needed
    $('loading-img').removeAttribute('src');
  } catch (e) {
    if (!job.alive(my)) return;
    loadingError(core.failText({ kind, offline: navigator.onLine === false, timedOut, message: e.told ? e.message : '' }));
  } finally {
    clearTimeout(timer);
    if (job.alive(my)) busy = false;
  }
}

// 취소 while reading, 처음으로 after a failure. The second tap of a double tap on a sample is dropped by the tap shield,
// so a deliberate 취소 works from the first moment, also in the pause before an automatic shot is sent.
$('b-cancel').addEventListener('click', () => goHome($('loading-error').hidden ? '취소했어요.' : '', true));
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

// Glance tiles right under the title: the due date with a D-day badge, and the amount, each with its verification
// badges. Label, value and badges flow like words, so they share a line when they fit and wrap whole when they do not.
// Not drawn at all for scam risk, and hidden when the document has neither value.
const BADGE_ICON = { warning: 'caution', danger: 'danger' }; // urgency is an icon and an edge style as well as a color
function renderGlance(d) {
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
    if (badge) {
      const b = el('span', `badge ${badge.tone}`);
      if (BADGE_ICON[badge.tone]) b.innerHTML = icon(BADGE_ICON[badge.tone]);
      const text = el('span', '', badge.text);
      text.setAttribute('aria-hidden', 'true'); // "D-10" is read as "10일 남음" instead
      b.append(el('span', 'sr-only', ', '), text, el('span', 'sr-only cover', badge.sr));
      due.append(' ', b);
    }
    addChips(due, verifiedLabels(d.verify?.due));
  }
  if (!d.amount.certain) amount.append(unsureMark());
  else if (d.amount.value != null) {
    // A long amount wraps between its thousands groups and the unit stays with the last group ("1,234," / "567,890원"),
    // at the full size. A screen reader gets the number in one piece, from a hidden copy laid over the groups.
    const text = core.won(d.amount.value);
    const groups = el('span');
    groups.setAttribute('aria-hidden', 'true');
    groups.append(...text.match(/[^,]+,?/g).map((g) => el('span', 'keep', g)));
    const value = el('span', 'value');
    value.append(groups, el('span', 'sr-only cover', text));
    amount.append(value);
    addChips(amount, verifiedLabels(d.verify?.amount));
  }
  setRow('tile-due', showDue);
  setRow('tile-amount', showAmount);
  $('tile-due').classList.toggle('is-unsure', !d.due.certain);
  $('tile-amount').classList.toggle('is-unsure', !d.amount.certain);
  $('glance').hidden = !showDue && !showAmount;
}

// verification badges next to a value; a check mark plus words (never color alone), read together with the value
const verifiedLabels = ({ quote, twice } = {}) => [quote && '원문과 일치', twice && '두 번 읽어 일치'].filter(Boolean);
function addChips(box, labels) {
  for (const t of labels) {
    const chip = el('span', 'badge ok');
    chip.innerHTML = icon('check');
    chip.append(el('span', 'sr-only', ', '), t);
    box.append(' ', chip);
  }
}

// Fills the result screen from a reading. Everything shown comes through core.view: under scam risk that is fixed
// text only, and nothing the model wrote reaches the page, shown or hidden.
function draw(d) {
  const v = core.view(d);
  $('scam').hidden = !v.risk;
  if (v.risk) {
    // danger: octagon icon and a solid edge; caution: triangle icon and a dashed edge. The words differ too.
    $('scam-title').textContent = v.scam.title;
    $('scam').classList.toggle('is-danger', v.risk === 'high');
    $('scam').classList.toggle('is-caution', v.risk !== 'high');
    $('scam-icon').innerHTML = icon(v.risk === 'high' ? 'danger' : 'caution');
    $('scam-advice').textContent = v.scam.lead;
  }
  $('retake').hidden = !v.notice;
  $('retake-title').textContent = v.notice ? v.notice.title : '';
  $('retake-hint').textContent = v.notice ? v.notice.hint : '';
  $('b-retake-shoot').hidden = !v.notice || !v.notice.shoot; // a new photo would not help a mismatched number; 새로 찍기 stays further down
  $('result-title').textContent = v.title;

  if (v.glance) renderGlance(d); // due date and amount live in the glance tiles only
  else { $('glance-due').replaceChildren(); $('glance-amount').replaceChildren(); $('glance').hidden = true; }
  $('actions').replaceChildren(...v.actions.map((t) => keepNumbers(document.createElement('li'), t)));
  setRow('row-actions', v.actions.length > 0);
  for (const id of ['summary', 'sender', 'how', 'disability', 'phone']) {
    keepNumbers($(id), v[id]);
    setRow(`row-${id}`, !!v[id]);
  }
  if (v.phoneVerified) addChips($('phone'), ['원문에서 확인']);

  $('b-ics').hidden = !v.canIcs;
  $('b-call').hidden = !v.phone;
  $('b-call').href = v.phone ? `tel:${v.phone.replace(/[^\d+]/g, '')}` : '#';
  $('b-digits').hidden = !core.digits(d);
  $('b-copy').hidden = !v.inquiry;
  $('checks').replaceChildren(...v.checks.map((t) => el('li', '', t)));
}

function render(d, dataUrl) {
  enterScreen('result');
  $('inquiry').hidden = true;
  show('result');
  shieldTap = null; // the result arrived by itself: no tap brought this screen, so there is no second tap to drop
  say('');
  draw(d);
  const v = core.view(d);
  // the photo shows the paper's own words (amount, link, rushed deadline), also to image text recognition: not under scam risk
  $('preview').parentElement.hidden = !v.photo;
  if (v.photo) $('preview').src = dataUrl;
  $('checks').parentElement.open = false;
  current = d; // adopted only once it is fully drawn
  seenOn = todaySeoul();
  fitBar();

  // Focus lands on the first thing to act on: the scam warning, else the retake / ask-the-institution box, else the
  // title. All three sit at the top of the screen, where show() scrolled, so nothing above them is skipped.
  const first = { scam: 'scam-title', notice: 'retake-title', title: 'result-title' }[v.first];
  $(first).focus({ preventScroll: true });
  // the success chime only for a plain reading: danger has its own tone, and caution or a retake share the falling one
  const ms = signal(v.risk === 'high' ? 'scam' : v.risk || d.status !== 'ok' ? 'retake' : 'ok');
  // the voice says it all; a screen reader gets it without the heading that focus already reads
  const { voice, sr } = core.speech(d);
  if (autoread.checked) speakAfter(ms, voice, sr);
  else announce(sr);
}

// The date changed while a result was open (midnight, or a return to the app the next day): the day count, the badge,
// whether a calendar entry still makes sense, the dated to-dos and what is read aloud all move together.
// Counted in days passed on this device since the result arrived, so a wrong device date cannot rewrite the reading.
const todaySeoul = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
let seenOn = todaySeoul();
function refreshToday() {
  const now = todaySeoul();
  if (!current || !current.today || now === seenOn) return;
  const next = core.recount(current, core.shiftDate(current.today, core.dayDiff(now, seenOn)));
  seenOn = now;
  if (next === current) return;
  current = next;
  if (core.view(current).risk) return; // under scam risk no date is shown or read, so there is nothing to redraw or announce
  hush(); // what was being read named the old day count
  clearLive();
  const held = document.activeElement; // asked before the redraw: a browser drops focus to the page as soon as its button hides
  draw(current);
  if (shown !== 'result') return;
  if (held.closest('[hidden]')) $('result-title').focus(); // 일정 등록 has just gone from under the focus
  say('날짜가 바뀌어 기한을 다시 계산했어요.', false);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshToday(); });
setInterval(refreshToday, 60000); // a result left open over midnight

// Listening bar: it sticks to the bottom edge only while it would cover no more than a fifth of the screen, and the
// page then keeps exactly that much room, so a focused control never hides under it. Measured, because the bar grows
// with the text size and stacks its two buttons when they no longer fit side by side.
const bar = document.querySelector('.actionbar');
function fitBar() {
  const h = bar.offsetHeight; // 0 while the result screen is hidden
  const stick = h > 0 && h <= window.innerHeight / 5;
  bar.classList.toggle('is-stuck', stick);
  document.documentElement.style.setProperty('--bar-space', stick ? `${h}px` : '0px');
}
window.addEventListener('resize', fitBar);
if ('ResizeObserver' in window) new ResizeObserver(fitBar).observe(bar);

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
// the camera dialog: everything behind it goes inert so focus stays inside (the live region stays reachable).
// Like a screen change, opening and closing it end whatever was being said and empty the hidden read-out.
function setCamera(open) {
  shield();
  hush();
  clearLive();
  $('camera').hidden = !open;
  document.querySelectorAll('.skip, header, footer, main > section:not(#camera)').forEach((part) => { part.inert = open; });
  document.title = open ? `사진 찍기 - ${SERVICE_NAME}` : TITLES[shown];
}
async function openCamera() {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false,
  });
  // a second stream never leaks; nor does one that arrives late (the permission prompt leaves the page usable) over a read in progress
  if (cam.stream || busy || (shown !== 'home' && shown !== 'result')) { stream.getTracks().forEach((t) => t.stop()); return; }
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
// focus returns to the button that opened the camera or the album (사진 찍기, 앨범에서 고르기, or 새로 찍기 on a result)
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
  // On screen: the one thing to do, short enough to leave the picture and both buttons in view at any text size.
  // The voice and the screen reader get the whole sentence, with its reason.
  $('cam-hint').textContent = core.shortHint(r.hint);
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
  if (auto) signal('cam_shot');
  const c = Object.assign(document.createElement('canvas'), { width: v.videoWidth, height: v.videoHeight });
  c.getContext('2d').drawImage(v, 0, 0);
  const blob = await new Promise((done) => c.toBlob(done, 'image/jpeg', 0.92));
  if (cam.stream !== stream) return; // cancelled, sent back or hidden while encoding: nothing leaves the phone
  closeCamera();
  // Straight to the waiting screen. An automatic shot is held there for a moment before it is sent: "찍었어요" is
  // heard, and 취소, Android back or leaving the app in that time mean the photo never leaves the phone.
  if (blob && sendAgreed) analyze(blob, { wait: auto ? 700 : 0 });
}

// Before the first real photo leaves the phone: where it goes, asked once (remembered when storage allows).
// The samples are made-up papers, so they skip the question; the screen offers them as the other way to try the app.
let sendAgreed = stored('onsori.send') === 'agreed';
let consentFrom = 'home', consentThen = null;
// true when the question had to be asked. `then` runs inside the tap on 동의하고 계속: the camera and the album need a tap.
function askConsent(then) {
  if (sendAgreed) return false;
  consentFrom = shown;
  consentThen = then;
  enterScreen('consent');
  show('consent');
  $('consent-title').focus();
  return true;
}
// like the camera, the question borrows the history entry of the screen underneath and gives it back
function closeConsent(viaBack = false) {
  show(consentFrom);
  if (!viaBack) restoreEntry();
  else if (shown === 'result') history.pushState({ onsori: 'result' }, '');
}
$('b-consent-yes').addEventListener('click', () => {
  sendAgreed = true;
  remember('onsori.send', 'agreed');
  closeConsent();
  focusOpener(); // where focus is if the album or the system camera is dismissed without a photo
  consentThen();
});
$('b-consent-no').addEventListener('click', () => { closeConsent(); focusOpener(); });
$('b-consent-sample').addEventListener('click', () => {
  closeConsent();
  const first = document.querySelector('[data-sample]');
  if (shown === 'home') first.focus(); else goHome('', false, first); // from a result: back to the first screen, where the samples are
});

// "사진 찍기", "새로 찍기": the in-app camera, or the file input when the browser has no camera API
async function startCapture(opener) {
  unlockSpeech();
  if (cam.opening || cam.stream) return; // a double tap never opens a second camera
  cam.opener = opener;
  if (askConsent(() => startCapture(opener))) return;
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
// leaving the app (lock screen, app switch): close the camera so nothing is captured unseen, and drop a photo that
// was taken but not yet sent
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  if (!$('camera').hidden) { hush(); cancelCamera(); }
  if (job && job.waiting) {
    goHome();
    $('home-status').textContent = '화면을 벗어나서 사진을 보내지 않았어요. 다시 찍어 주세요.';
  }
});
$('pick').addEventListener('click', () => {
  unlockSpeech();
  cam.opener = $('pick');
  if (!askConsent(() => $('album').click())) $('album').click();
});
[$('file'), $('album')].forEach((input) => input.addEventListener('change', (e) => {
  resumeAudio(); // the camera app may have interrupted the AudioContext
  const f = e.target.files[0];
  e.target.value = '';
  if (f && sendAgreed) analyze(f);
}));
document.querySelectorAll('[data-sample]').forEach((b) => b.addEventListener('click', () => {
  unlockSpeech();
  analyze(fetch(`samples/${b.dataset.sample}`).then((r) => {
    if (!r.ok) throw new Error(); // named by core.failText: a missing sample is not a lost connection
    return r.blob();
  }), { sample: true });
}));

// confirmation under the buttons; also spoken when auto-read is on
const confirmMsg = (msg) => { say(msg); if (autoread.checked) speak(msg, 0, ''); };
$('b-replay').addEventListener('click', () => { say(''); refreshToday(); if (current) speak(core.speech(current).voice); });
// shown only (speaking it would undo the stop); the page does not jump away from what is being read
$('b-stop').addEventListener('click', () => { hush(); say('읽기를 멈췄어요.', false); });
$('b-digits').addEventListener('click', () => { refreshToday(); if (current) speak(core.digits(current), 0.15); });
$('b-ics').addEventListener('click', () => {
  refreshToday();
  if (!current || $('b-ics').hidden) return; // the deadline passed at midnight: the button has just gone and the status line says why
  const a = Object.assign(document.createElement('a'), {
    href: URL.createObjectURL(new Blob([ics(current)], { type: 'text/calendar' })),
    download: 'reminder.ics',
  });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  confirmMsg('일정 파일을 만들었어요. 파일을 열어 캘린더에 추가해야 알림이 와요.');
});
$('b-copy').addEventListener('click', async () => {
  const d = current, text = core.view(d).inquiry; // held from the tap: the answer may come after the result is gone
  let copied = true;
  try { await navigator.clipboard.writeText(text); } catch { copied = false; }
  if (current !== d || shown !== 'result') return; // cleared or replaced meanwhile: nothing to show or say
  if (copied) {
    $('inquiry').hidden = true;
    confirmMsg('문의 문자를 복사했어요.');
  } else {
    // no clipboard (permission, in-app browser): show the message so it can be selected by hand
    $('inquiry').textContent = text;
    $('inquiry').hidden = false;
    confirmMsg('복사하지 못했어요. 아래 문의 문자를 길게 눌러 복사해 주세요.');
  }
});
// the result stays if the camera is dismissed (취소, Esc or Android back)
$('b-retake-shoot').addEventListener('click', () => { hush(); startCapture($('b-retake-shoot')); });
$('b-again').addEventListener('click', () => { hush(); startCapture($('b-again')); });
// focus lands on 사진 찍기; the confirmation goes to the screen reader only
$('b-clear').addEventListener('click', () => goHome('결과를 지웠어요.'));
