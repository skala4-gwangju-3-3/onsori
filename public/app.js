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

// The page starts locked (index.html): its buttons are off and a line says it is loading and when to reload. Only the
// last lines of this file unlock it, and only when every script it cannot work without arrived. If this file itself
// never arrives, or stops halfway, the page stays as it started: nothing looks ready that is not.
const ready = !!(core && globalThis.onsoriDdayBadge && globalThis.onsoriAnalyzeFrame);

// Screens: exactly one shows at a time. Each has its own tab title (a failed read too), and every change starts at
// the top of the page. Leaving a screen also ends what it was saying: its voice, its queued lines and the hidden
// read-out for screen readers never carry over to the next one.
const SCREENS = ['home', 'settings', 'consent', 'loading', 'result'];
const TITLES = {
  home: SERVICE_NAME, settings: `설정 - ${SERVICE_NAME}`, consent: `사진 보내기 확인 - ${SERVICE_NAME}`,
  loading: `서류 읽는 중 - ${SERVICE_NAME}`, error: `읽지 못했어요 - ${SERVICE_NAME}`, result: `읽은 결과 - ${SERVICE_NAME}`,
};
let shown = 'home';
let scene = 0; // counts every change of what is in front (a screen, or the camera over one): a late answer compares it
// Tap shield: the second tap of a double tap (tremor, habit) must not land on whatever the new screen put under the
// finger. A pointer tap is dropped for half a second after a change when it repeats the place of a tap made in the
// second before it. That holds when the change came by itself too: a retry that fails at once puts 다시 해 보기 back
// under the finger, and the second tap must not send the photo again. Keyboard and assistive-technology clicks, and
// a tap anywhere else, always go through; duplicate requests are stopped by `busy`.
let shieldUntil = 0, shieldTap = null, lastTap = null;
const shield = () => {
  shieldUntil = Date.now() + 500;
  shieldTap = lastTap && Date.now() - lastTap.at < 1000 ? lastTap : null; // a tap just before the change, if there was one
};
if (ready) document.addEventListener('click', (e) => {
  if (e.isTrusted && Date.now() < shieldUntil && core.repeatTap(e, shieldTap)) { e.preventDefault(); e.stopPropagation(); return; }
  if (e.isTrusted && e.detail > 0) lastTap = { at: Date.now(), x: e.clientX, y: e.clientY };
}, true);
function show(name, title = TITLES[name]) {
  shown = name;
  scene++;
  shield();
  hush();
  clearLive();
  $('home-status').textContent = '';
  for (const id of SCREENS) $(id).hidden = id !== name;
  document.title = title;
  $('b-settings').hidden = name !== 'home' && name !== 'result'; // nothing to adjust mid-read; settings has its own way out
  window.scrollTo(0, 0);
  fitBar();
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
    refreshToday(); // like every read-out: the day count is today's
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
onChoice('text', (v) => { setLook({ text: v }, `글자 크기를 바꿨어요. ${TEXT_NAMES[v]}.`); fitBar(); }); // a new text size changes what fits on the first screen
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
  settingsClosing = false;
  show(settingsFrom);
  refreshToday(); // the date may have changed while settings was open
  $('b-settings').focus();
}
$('b-settings').addEventListener('click', () => { history.pushState({ onsori: 'settings' }, ''); openSettings(); });
$('b-settings-close').addEventListener('click', () => {
  if (settingsClosing || shown !== 'settings') return; // a second tap, or a stray click once settings is closed, must not go back again and leave the site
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
// Nothing is said while the page is not in front (lock screen, another app): no voice and no read-out for a screen
// reader. The last line that came up meanwhile waits in `unsaid` and is said on the return, unless the screen it
// belonged to is gone by then (hush drops it).
let unsaid = null;
const inFront = (later) => { if (!document.hidden) return true; unsaid = later; return false; };
// srText: what the screen reader gets if speech fails (the result screen leaves out the heading that focus already reads)
function speak(text, slower = 0, srText = text) {
  if (!text || !inFront(() => speak(text, slower, srText))) return;
  // the last thing asked for is what is heard: a speed sample or an automatic reading still queued gives way to it
  clearTimeout(rateTimer);
  clearTimeout(speakTimer);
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
  unsaid = null;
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
  // clear first so the same text is announced again; held back while the page is not in front, like the voice
  liveTimer = setTimeout(() => { if (inFront(() => announce(msg))) $('sr-live').textContent = msg; }, 50);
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
// Back on the first screen by a button, the entry that was added stays, marked as the first screen's own: the next
// screen takes it over (enterScreen) instead of adding another, so entries never pile up behind the first screen.
const leaveScreen = () => { if (history.state?.onsori) history.replaceState({ onsori: 'home' }, ''); };
leaveScreen(); // after a reload the page starts on the first screen: the entry it starts on must not still name another
let lastHash = location.hash;
window.addEventListener('popstate', () => {
  // an in-page link (only the hash moved) is not a step between screens: nothing is closed or cleared for it.
  // When 설정 닫기 asked for the step and it only crossed such a link, it goes on to the entry under settings.
  if (location.hash !== lastHash && settingsClosing && shown === 'settings') history.back();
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
  stamp = null;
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
// resolves once the page is in front (at once when it is)
const whenInFront = () => new Promise((go) => {
  if (!document.hidden) { go(); return; }
  const back = () => { if (document.hidden) return; document.removeEventListener('visibilitychange', back); go(); };
  document.addEventListener('visibilitychange', back);
});
// blob may be a promise (sample download), so the waiting screen shows on the tap itself.
// wait: how long the photo is held before it is sent (after an automatic shot, so "찍었어요" is heard first).
// op: the job a camera shot already has, from the tap on 사진 찍기 (startCapture); any other photo starts its own here.
// Until the photo is sent the job is one state, whatever it is doing (the pause, the sample download, resizing): 취소,
// Android back or leaving the app (leftApp) end it and nothing goes out. A photo never leaves while the page is not in
// front either: handed over early by the system camera or the album, it waits for the page to be seen again.
async function analyze(blob, { wait = 0, sample = false, op = null } = {}) {
  Promise.resolve(blob).catch(() => {}); // a failed sample download is reported below, or dropped with its job
  if (busy) return;
  busy = true;
  wipe(); // one paper at a time: the previous reading and photo are gone before the next is read
  const my = op ?? job.start();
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
    await whenInFront();
    const sentOn = todaySeoul(); // the day the photo goes out: with the day its answer arrives, it tells an answer that crossed midnight (core.dayNow)
    if (!job.alive(my)) return; // asked once more right before the photo leaves the phone
    job.sent(my);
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
    try { render(data, dataUrl, sentOn); } catch { throw told('결과를 보여 주지 못했어요. 잠시 후 다시 해 주세요.'); }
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

// A number in one piece: it moves to the next line whole (.keep). When it is wider than the line itself (very large
// text on a narrow screen) it breaks where it still reads right: a phone number after a hyphen ("02-000-" / "0000"),
// an amount after a comma, and the last digit always stays with what follows it, the unit and the rest of the word
// ("54" / "0원을", never "540" / "원" or "540원" / "을"). The text itself is unchanged for screen readers.
// after: what is written right behind the number in the same word ("을" in "126,540원을").
function whole(text, after = '') {
  const box = el('span', 'keep'), full = text + after;
  const tail = full.match(/\d[^\d\s,.-]+$/); // the last digit with the unit and word ending behind it
  const body = tail ? full.slice(0, tail.index) : full;
  // pieces that each end at a hyphen, comma or dot (no lookbehind here: Safari before 16.4 cannot parse one)
  (body.match(/[^-,.]*[-,.]?/g) || []).filter(Boolean).forEach((part, i) => { if (i) box.append(document.createElement('wbr')); box.append(part); });
  if (tail) box.append(el('span', 'nb', tail[0]));
  return box;
}
const PHONE_IN_TEXT = /\+?\d{2,4}(?:[-.]\d{3,4}){1,2}|\d{1,3}(?:,\d{3})+원?/g; // phone numbers and amounts ("126,540원")
function keepNumbers(box, text) {
  const parts = [];
  let at = 0;
  for (const m of text.matchAll(PHONE_IN_TEXT)) {
    const after = text.slice(m.index + m[0].length).match(/^[가-힣]*/)[0];
    parts.push(text.slice(at, m.index), whole(m[0], after));
    at = m.index + m[0].length + after.length;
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
    if (y !== Number((d.today || '').slice(0, 4))) value.append(whole(`${y}년`), ' ');
    const md = el('span', 'keep');
    md.append(...whole(`${m}월`).childNodes, ' ', ...whole(`${day}일`).childNodes); // "12월" and "5일" each keep their unit
    value.append(md);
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
    groups.append(...text.match(/[^,]+,?/g).map((group) => whole(group)));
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
    chip.append(el('span', 'sr-only', ', '), el('span', 'chip-text', t)); // on a tight screen the mark alone shows (fitBar); the words are still read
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

function render(d, dataUrl, sentOn) {
  // the day it is now, before anything is drawn or said: the answer may have crossed midnight on its way, and a
  // deadline that has passed (also one the server already found passed) gets its to-dos rewritten (core.recount)
  stamp = { read: d, sent: sentOn, at: todaySeoul(), day: '' };
  stamp.day = dayOf(stamp);
  d = core.recount(d, stamp.day);
  enterScreen('result');
  $('inquiry').hidden = true;
  show('result');
  say('');
  draw(d);
  const v = core.view(d);
  // the photo shows the paper's own words (amount, link, rushed deadline), also to image text recognition: not under scam risk
  $('preview').parentElement.hidden = !v.photo;
  if (v.photo) $('preview').src = dataUrl;
  $('checks').parentElement.open = false;
  current = d; // adopted only once it is fully drawn
  fitBar();

  // Focus lands on the first thing to act on: the scam warning, else the retake / ask-the-institution box, else the
  // title. All three sit at the top of the screen, where show() scrolled, so nothing above them is skipped.
  const first = { scam: 'scam-title', notice: 'retake-title', title: 'result-title' }[v.first];
  $(first).focus({ preventScroll: true });
  // The result announces itself: its tone, then its words. Out of sight neither comes; both wait for the return.
  // the success chime only for a plain reading: danger has its own tone, and caution or a retake share the falling one
  const tell = () => {
    if (!inFront(tell)) return;
    readOut(signal(v.risk === 'high' ? 'scam' : v.risk || d.status !== 'ok' ? 'retake' : 'ok'));
  };
  tell();
}
// the voice says it all; a screen reader gets it without the heading that focus already reads
function readOut(after = 0) {
  const { voice, sr } = core.speech(current);
  if (autoread.checked) speakAfter(after, voice, sr);
  else announce(sr);
}

// The date changed while a result was open (midnight, or a return to the app the next day): the day count, the badge,
// whether a calendar entry still makes sense, the dated to-dos and what is read aloud all move together. Called
// before every read-out (다시 듣기, 숫자 듣기, a new speed), on the return to the app and once a minute.
// Which day it is comes from core.dayNow: the server's date on arrival (the device's, when the answer crossed
// midnight on its way) plus the days that have passed on this device since, so a wrong device clock cannot rewrite
// the reading. Always counted from the reading as the server gave it (stamp.read), never from an earlier recount.
const todaySeoul = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
let stamp = null; // the reading on screen as it arrived, the device's date when it was sent for and when it came, and the day the screen shows it for
const dayOf = (st) => (st.read.today ? core.dayNow(st.read.today, st.sent, st.at, todaySeoul()) : '');
function refreshToday() {
  if (!current || !stamp) return;
  const day = dayOf(stamp);
  if (day === stamp.day) return;
  stamp.day = day;
  const next = core.recount(stamp.read, day);
  if (next === current) return; // nothing in it depends on the day
  current = next;
  if (core.view(current).risk) return; // under scam risk no date is shown or read, so there is nothing to redraw or announce
  const waiting = !!unsaid; // the result came while the page was out of sight and has not been read out yet
  hush(); // what was being read named the old day count
  clearLive();
  const held = document.activeElement; // asked before the redraw: a browser drops focus to the page as soon as its button hides
  draw(current);
  fitBar();
  if (shown !== 'result') return;
  if (held.closest('[hidden]')) $('result-title').focus(); // 일정 등록 has just gone from under the focus
  say('날짜가 바뀌어 기한을 다시 계산했어요.', false);
  if (waiting) readOut(); // with today's count; still out of sight, it waits again
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshToday(); });
setInterval(refreshToday, 60000); // a result left open over midnight

// Listening bar: it sticks to the bottom edge only while it would cover no more than a fifth of the screen, and the
// page then keeps exactly that much room, so a focused control never hides under it. Measured, because the bar grows
// with the text size and stacks its two buttons when they no longer fit side by side.
// Tight screens (large text on a small or low screen): when the one thing a screen is for does not fit on the first
// screenful (사진 찍기, 취소 while reading, the first to-do of a result above the bar, 취소 in the camera), the page gives
// up room around the text, never the text size: the header folds into the corner, gaps shrink (style.css, .tight),
// and the service name and the words of the verification marks go out of sight but stay readable (.sr-only).
// Measured unfolded first, so the answer does not depend on the last one.
const bar = document.querySelector('.actionbar');
const firstScreen = () => {
  if (!$('camera').hidden) return $('cam-cancel');
  return { home: $('shoot'), loading: $('b-cancel'), consent: $('b-consent-yes'), result: $('actions').firstElementChild }[shown] || null;
};
let foldWidth = 0;
function fitBar() {
  const page = document.documentElement, camera = $('camera'), key = firstScreen();
  const h = bar.offsetHeight; // 0 while the result screen is hidden
  const stick = h > 0 && h <= window.innerHeight / 5;
  bar.classList.toggle('is-stuck', stick);
  page.style.setProperty('--bar-space', stick ? `${h}px` : '0px');
  const fold = (on) => {
    page.classList.toggle('tight', on);
    document.querySelectorAll('.brand, .chip-text').forEach((part) => part.classList.toggle('sr-only', on));
  };
  // The fold stays as it is while it would move things under the user: down the page at the same width (a browser
  // bar sliding away changes the height a little), and in the camera once it is compact (a longer guidance line
  // must not make the buttons jump while a paper is being framed). Parts drawn since still take the fold.
  const keep = camera.hidden ? window.scrollY > 0 && window.innerWidth === foldWidth : cam.tight;
  if (keep) { fold(page.classList.contains('tight')); return; }
  foldWidth = window.innerWidth;
  fold(false);
  const room = window.innerHeight - (stick ? h : 0);
  const fits = !key || !key.getClientRects().length || key.getBoundingClientRect().bottom + window.scrollY <= room + 0.5;
  if (!camera.hidden) cam.tight = camera.scrollHeight > camera.clientHeight;
  fold(camera.hidden ? !fits : cam.tight);
}
window.addEventListener('resize', fitBar);
// Anything else that changes how much room the text takes (a guidance line that wraps, the browser's own font size):
// measured again on the next frame, never inside the observer's own delivery, where a change of layout would loop.
if ('ResizeObserver' in window) { const ro = new ResizeObserver(() => requestAnimationFrame(fitBar)); [bar, $('main'), $('cam-hint')].forEach((box) => ro.observe(box)); }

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
// op, at: the job this capture runs under and the scene it belongs to (startCapture); tight: compact layout, kept until it closes (fitBar)
const cam = { stream: null, timer: null, opening: false, opener: null, op: 0, at: 0, tight: false, history: [], runState: '', run: 0, said: '', saidAt: 0, toneState: '', front: false };
const CAM_HINT = $('cam-hint').textContent; // what the camera says before it has seen anything
const small = document.createElement('canvas'), cropCanvas = document.createElement('canvas');
// the camera dialog: everything behind it goes inert so focus stays inside (the live region stays reachable).
// Like a screen change, opening and closing it end whatever was being said and empty the hidden read-out.
function setCamera(open) {
  scene++;
  cam.tight = false; // measured afresh for every opening
  shield();
  hush();
  clearLive();
  $('camera').hidden = !open;
  document.querySelectorAll('.skip, header, footer, main > section:not(#camera)').forEach((part) => { part.inert = open; });
  document.title = open ? `사진 찍기 - ${SERVICE_NAME}` : TITLES[shown];
}
// Is the capture that began with the tap on 사진 찍기 still the thing going on? Asked whenever an answer can come late:
// the permission (granted or refused), the stream, the first picture, the encoded photo. Another reading, 취소, a
// change of screen or leaving the app in between ends the job or moves the scene, and the capture is over.
const capturing = () => job.alive(cam.op) && scene === cam.at;
async function openCamera() {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false,
  });
  // a second stream never leaks; nor does one that arrives late (the permission prompt leaves the page usable) over a read in progress
  if (cam.stream || busy || (shown !== 'home' && shown !== 'result')) { stream.getTracks().forEach((t) => t.stop()); return; }
  // nor one whose capture is over: switched off at once, and no camera opens over what the user went on to do
  if (!capturing()) { stream.getTracks().forEach((t) => t.stop()); return; }
  cam.stream = stream;
  const track = stream.getVideoTracks()[0];
  cam.front = track?.getSettings?.().facingMode === 'user';
  // only for the camera that is open: a stream closed earlier ending late must not close the next one
  track?.addEventListener('ended', () => { if (cam.stream !== stream) return; cancelCamera(); announce('카메라가 꺼졌어요. 다시 사진 찍기를 눌러 주세요'); });
  const v = $('cam-video');
  v.srcObject = stream;
  v.classList.toggle('mirror', cam.front);
  setCamera(true);
  cam.at = scene; // the camera is now the scene this capture belongs to
  enterScreen('camera');
  // cancelled while the picture was starting: that is not a camera failure, so no "카메라를 열 수 없어요" screen
  try { await v.play(); } catch (e) { if (cam.stream !== stream) return; throw e; }
  if (cam.stream !== stream) return;
  Object.assign(cam, { history: [], runState: '', run: 0, said: '', saidAt: 0, toneState: '' });
  fitBar();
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
  $('cam-hint').textContent = CAM_HINT; // the next opening starts from the first line, not from the last thing said here
  setCamera(false);
  fitBar();
}
// the history entry the camera took over goes back to the screen underneath: a result stays a result
const restoreEntry = () => { if (shown === 'result') history.replaceState({ onsori: 'result' }, ''); else leaveScreen(); };
// focus returns to the button that opened the camera or the album (사진 찍기, 앨범에서 고르기, or 새로 찍기 on a result)
const focusOpener = () => (cam.opener && !cam.opener.closest('[hidden]') ? cam.opener : $('shoot')).focus();
// viaBack: Android back already moved to the entry before the camera's, so a result underneath gets its entry back.
// The capture's job ends with it (no reading runs while the camera is up): a photo still being encoded is dropped.
function cancelCamera(viaBack = false) {
  job.end();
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
  const stream = cam.stream, my = cam.op;
  if (!stream || !v.videoWidth) return;
  clearInterval(cam.timer);
  cam.timer = null;
  if (auto) signal('cam_shot');
  const c = Object.assign(document.createElement('canvas'), { width: v.videoWidth, height: v.videoHeight });
  c.getContext('2d').drawImage(v, 0, 0);
  const blob = await new Promise((done) => c.toBlob(done, 'image/jpeg', 0.92));
  if (cam.stream !== stream || !job.alive(my)) return; // cancelled, sent back or hidden while encoding: nothing leaves the phone
  closeCamera();
  // Straight to the waiting screen, under the job this capture began with. An automatic shot is held there for a
  // moment before it is sent: "찍었어요" is heard, and 취소, Android back or leaving the app before the photo is sent
  // mean it never leaves the phone.
  if (blob && sendAgreed) analyze(blob, { wait: auto ? 700 : 0, op: my });
}

// Before the first real photo leaves the phone: where it goes, asked once (remembered when storage allows).
// The samples are made-up papers, so they skip the question; the screen offers them as the other way to try the app.
let sendAgreed = stored('onsori.send') === 'agreed';
let consentFrom = 'home', consentThen = null;
const SAMPLE_PLAIN = $('b-consent-sample').textContent, SAMPLE_CLEARS = '결과를 지우고 가상 샘플 고르기';
// true when the question had to be asked. `then` runs inside the tap on 동의하고 계속: the camera and the album need a tap.
function askConsent(then) {
  if (sendAgreed) return false;
  consentFrom = shown;
  consentThen = then;
  // the samples are on the first screen: going there from a result clears it, and the button says so beforehand
  $('b-consent-sample').textContent = shown === 'result' ? SAMPLE_CLEARS : SAMPLE_PLAIN;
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
  if (shown === 'home') first.focus(); else goHome('결과를 지웠어요.', false, first); // from a result: back to the first screen, where the samples are
});

// "사진 찍기", "새로 찍기": the in-app camera, or the file input when the browser has no camera API
// One capture is one job, from this tap until its photo has been sent: analyze goes on under the same number.
async function startCapture(opener) {
  unlockSpeech();
  if (busy || cam.stream) return;
  cam.opener = opener;
  if (askConsent(() => startCapture(opener))) return;
  if (onsoriCameraPlan({ hasGetUserMedia: !!navigator.mediaDevices?.getUserMedia }) === 'file-now') { $('file').click(); return; }
  cam.op = job.start(); // the latest tap is the capture going on now
  cam.at = scene;
  // The camera was already asked for and has not answered (a double tap, or a permission prompt left open while the
  // user did something else): it is not asked for twice. Its answer, when it comes, serves this tap.
  if (cam.opening) return;
  cam.opening = true;
  try {
    await openCamera();
  } catch {
    // a refusal that comes late, after the user went on to something else: nothing is shown over that
    if (!capturing()) return;
    job.end(); // this capture is over; the button below starts the system camera on a tap of its own
    // refused or no camera: never open the file input from here (the tap's activation may have expired);
    // show a big button in the camera's place and let the next tap open the system camera
    closeCamera();
    $('cam-hint').textContent = '카메라를 열 수 없어요';
    $('cam-denied').hidden = false;
    $('cam-shot').hidden = true;
    setCamera(true);
    fitBar();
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
// Leaving the app (lock screen, app switch). The voice stops: nothing is read to a screen nobody sees, and what comes
// up meanwhile waits for the return (speak, announce). The camera closes so nothing is captured unseen. A photo that
// has not been sent yet is dropped whatever its job is doing (the pause after a shot, a download, resizing), and a
// camera still waiting for its permission will not open. A photo already sent is left alone: its answer is wanted.
function leftApp() {
  window.speechSynthesis?.cancel();
  clearTimeout(speechCheck); // the voice was cut on purpose: its stand-in for a screen reader is not wanted either
  if (!job) return;
  if (!$('camera').hidden) { hush(); cancelCamera(); return; }
  if (!job.unsent) return;
  // why nothing came of it: written on the screen now, and said on the return like any line that had to wait
  if (busy) {
    const why = '화면을 벗어나서 사진을 보내지 않았어요. 다시 해 주세요.';
    goHome(why, true);
    $('home-status').textContent = why;
  } else if (cam.opening) {
    const why = '화면을 벗어나서 카메라를 열지 않았어요. 다시 눌러 주세요.';
    job.end();
    (shown === 'result' ? status : $('home-status')).textContent = why;
    notify(why);
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { leftApp(); return; }
  if (unsaid) { const line = unsaid; unsaid = null; line(); } // back in front: the line that waited (after the date check above)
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
  const d = current, at = scene, text = core.view(d).inquiry; // held from the tap: the answer may come after the result is gone
  let copied = true;
  try { await navigator.clipboard.writeText(text); } catch { copied = false; }
  if (current !== d || shown !== 'result') return; // cleared or replaced meanwhile: nothing to show or say
  if (scene !== at) return; // nor when something else came to the front since (the camera over this result, settings)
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

// Everything is wired: unlock the page (see the top of this file). With a script missing it stays locked and says so.
if (ready) {
  $('load-error').hidden = true;
  document.querySelectorAll('.top [disabled], #home [disabled]').forEach((c) => { c.disabled = false; });
  fitBar();
} else {
  $('load-error').textContent = '앱을 다 불러오지 못했어요. 인터넷 연결을 확인하고 페이지를 새로 고쳐 주세요.';
}
