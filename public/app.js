// Onsori client: resize the photo, call /api/analyze, then show and speak the result.
const SERVICE_NAME = '온소리';
document.title = SERVICE_NAME;
document.querySelectorAll('[data-service-name]').forEach((el) => { el.textContent = SERVICE_NAME; });

const $ = (id) => document.getElementById(id);
const core = globalThis.onsoriCore; // what a reading shows and says, and the other rules shared with npm test (core.js)
const ONDEVICE = window.onsoriOnDevice === true; // set by ondevice/bridge.js before this file runs: the photo is read on the phone
const T = core ? core.texts(ONDEVICE) : null; // why: without core.js the page must still reach its last lines and say so
// why first: if a later line throws, this loading line stays up, and an app has no connection or page to reload
if (ONDEVICE) $('load-error').textContent = '앱을 불러오고 있어요. 버튼이 계속 눌리지 않으면 앱을 닫았다가 다시 열어 주세요.';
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
// read-out for screen readers never carry over to the next one. A result that comes back to the front (설정 닫기, the
// question answered with 취소 or Android back) is counted for today before focus returns to it.
const SCREENS = ['home', 'settings', 'consent', 'loading', 'result'];
const TITLES = {
  home: SERVICE_NAME, settings: `설정 - ${SERVICE_NAME}`, consent: `사진 보내기 확인 - ${SERVICE_NAME}`,
  loading: `서류 읽는 중 - ${SERVICE_NAME}`, error: `읽지 못했어요 - ${SERVICE_NAME}`, result: `읽은 결과 - ${SERVICE_NAME}`,
};
let shown = 'home';
let scene = 0; // counts every change of what is in front (a screen, or the camera over one): a late answer compares it
// Tap shield: the second tap of a double tap (tremor, habit) must not start a second reading on a button the new
// screen put under the finger. The buttons that send a photo are shielded (data-sends in index.html), and the switches
// and choices: a second tap on 취소 or 닫기 used to land on the home screen's voice switch and turn the voice off for good.
// 취소, 닫기, 멈추기 and everything else that only stops or closes is never held back. A tap on a shielded one is dropped for
// half a second after a change of screen when it repeats the place of a tap made in the second before it, also when
// the change came by itself (a retry that fails at once puts 다시 해 보기 back under the finger). Keyboard and
// assistive-technology clicks, and a tap anywhere else, always go through.
let shieldUntil = 0, shieldTap = null, lastTap = null;
const shield = () => {
  shieldUntil = Date.now() + 500;
  shieldTap = lastTap && Date.now() - lastTap.at < 1000 ? lastTap : null; // a tap just before the change, if there was one
};
if (ready) document.addEventListener('click', (e) => {
  if (e.isTrusted && Date.now() < shieldUntil && e.target.closest?.('[data-sends], .switch, .choice') && core.repeatTap(e, shieldTap)) { e.preventDefault(); e.stopPropagation(); return; }
  if (e.isTrusted && e.detail > 0) lastTap = { at: Date.now(), x: e.clientX, y: e.clientY };
}, true);
function show(name, title = TITLES[name]) {
  if (name !== 'loading' && name !== 'result') end(); // a reading has no place on any other screen: one still under way is over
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
  refreshToday();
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
// The switches on the first screen, in settings and on the consent screen show the same value.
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
onChoice('rate', (v) => {
  rate = Number(v);
  remember('onsori.rate', v);
  if (!autoread.checked) return; // a screen reader is talking: stay quiet
  // hear the new speed, after a short pause: arrow keys pass through 보통 on the way from 느리게 to 빠르게
  tell(() => (shown === 'result' && current ? core.speech(current).voice : { voice: '이 속도로 읽어 드려요.', sr: '' }), { pause: 300 });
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
  // the consent line says the state as it is now (it may have been given again since it was taken back)
  $('consent-state').textContent = sendAgreed ? '취소하면 다음에 사진을 보낼 때 다시 물어요.' : '지금은 동의하지 않은 상태예요. 사진을 보낼 때 물어요.';
  settingsClosing = false;
  show('settings');
  $('settings-title').focus();
}
function closeSettings() {
  settingsClosing = false;
  show(settingsFrom);
  $('b-settings').focus();
}
$('b-settings').addEventListener('click', () => { hist(() => history.pushState({ onsori: 'settings' }, '')); openSettings(); });
$('b-settings-close').addEventListener('click', () => {
  if (settingsClosing || shown !== 'settings') return; // a second tap, or a stray click once settings is closed, must not go back again and leave the site
  settingsClosing = true;
  hist(() => history.back());
});

// Speech
// the Korean voice (core.pickVoice: one on the device first, so sentences stay off voice servers), else the browser default
let koVoice = null;
function pickVoice() { koVoice = core ? core.pickVoice(speechSynthesis.getVoices()) : null; }
if ('speechSynthesis' in window) {
  pickVoice();
  speechSynthesis.addEventListener?.('voiceschanged', pickVoice); // Safari 15 and older: no addEventListener here
} else { // in-app browsers, and an Android app without an offline Korean voice: results go to the screen and the status line
  // why not in core.js: this runs before the check that core.js loaded
  const where = ONDEVICE ? '이 기기에서는' : '이 브라우저에서는';
  document.querySelectorAll('#autoread-note, #autoread-s-note, #autoread-c-note').forEach((n) => { n.textContent = `${where} 소리로 읽어 드릴 수 없어요. 결과는 화면 글자로 보여 드려요.`; });
}

// Nothing is said, announced, chimed, buzzed or written to a status line while the page is not in front (lock screen,
// another app). It waits in `later` and comes once, in order, on the return. Each line belongs to the scene it came
// up in: with another screen in front by then, it is dropped rather than delivered late.
const later = [];
function seen(run) {
  const at = scene;
  if (document.hidden) later.push(() => { if (scene === at) run(); }); else run();
}
const utter = (text, slower = 0) => Object.assign(new SpeechSynthesisUtterance(text), { lang: 'ko-KR', rate: rate - slower, ...(koVoice && { voice: koVoice }) });
// What is read aloud is kept as a task, not as words. `make` gives the words at the moment they are spoken, after
// the day has been counted again, so a reading that had to wait (behind its tone, a pause, a hidden page) never
// names yesterday's count. It is one text, or { voice, sr } when a screen reader gets other words than the voice
// ('' for none: focus already reads it). The voice speaks when auto-read is on (always: also when it is off, for
// 다시 듣기 and 숫자 듣기); else, and when the voice stays silent for 2 s, the words go to the screen reader.
// The newest command is the one heard: `turn` counts them (a read-out, 멈추기, a new speed, 복사, another screen), and
// a task from an earlier turn is dropped when its moment comes. tone: a signal played first. pause: ms to wait first.
// unheard: the task handed to the voice, until its first sound. Leaving the app before that says it again on the return.
let turn = 0, speakTimer = null, speechCheck = null, unheard = null;
// saying: the read-out under way and the sentence it has reached (at). A phone locks itself after about 30 s untouched
// and a bill takes 20 to 40 s to read, so the screen is kept on (core.awake) while the camera is open, a photo is read
// or the voice reads. Where that is refused, a read-out cut off by the lock goes on from its sentence on the return.
let saying = null, sayingTimer = null;
const keep = core ? core.awake(navigator.wakeLock ? () => navigator.wakeLock.request('screen') : null) : { hold() {}, drop() {}, back() {} };
const wake = () => { if (!$('camera').hidden || busy || saying) keep.hold(); else keep.drop(); };
function tell(make, { tone = '', pause = 0, slower = 0, always = false } = {}) {
  const mine = hush();
  const words = () => {
    refreshToday();
    const made = typeof make === 'function' ? make() : make;
    return typeof made === 'string' ? { voice: made, sr: made } : made;
  };
  const toReader = () => { if (words().sr) announce(() => words().sr); }; // made again at the moment they are written
  const speak = (from = 0) => seen(() => { // from: the sentence to go on from after a lock screen cut it off
    if (mine !== turn) return;
    if (!(always || autoread.checked) || !('speechSynthesis' in window)) { toReader(); return; }
    quiet();
    unheard = speak;
    // one utterance per sentence, queued in order: desktop Chrome cuts a long one off after about 15 s
    const parts = words().voice.replace(/([가-힣][.!?])\s+/g, '$1\n').split('\n');
    const first = from < parts.length ? from : 0, me = { speak, at: first };
    saying = me;
    wake();
    // a voice that never reports its end must not keep the screen on for good: the slowest these lines could take
    sayingTimer = setTimeout(() => { if (saying === me) { saying = null; wake(); } }, parts.slice(first).join('').length * 400 + 10000);
    parts.slice(first).forEach((part, i, rest) => {
      const u = utter(part, slower);
      // a voice that starts after the 2 s check (a cold engine) still holds the screen for the rest of the reading
      if (i === 0) u.onstart = () => { if (unheard === speak) unheard = null; if (!saying && mine === turn) { saying = me; wake(); } };
      else u.onstart = () => { if (saying === me) me.at = first + i; };
      if (i === rest.length - 1) u.onend = u.onerror = () => { if (saying === me) { saying = null; wake(); } };
      speechSynthesis.speak(u);
    });
    speechCheck = setTimeout(() => seen(() => { if (unheard === speak && saying === me) { saying = null; wake(); } if (unheard === speak && mine === turn) { unheard = null; toReader(); } }), 2000);
  });
  seen(() => {
    if (mine !== turn) return;
    const ring = tone ? signal(tone) + 80 : 0; // the tone waits for the page to be seen, like the words after it
    const wait = pause || (always || autoread.checked ? ring : 0); // the voice starts when the tone ends; a screen reader has its words at once
    if (wait) speakTimer = setTimeout(speak, wait); else speak();
  });
}
// the voice stops now, and its stand-in for a screen reader with it
function quiet() { clearTimeout(speechCheck); clearTimeout(sayingTimer); window.speechSynthesis?.cancel(); saying = null; wake(); }
// a new command or a new screen: what is being said stops, and what was waiting to be said is dropped
function hush() { clearTimeout(speakTimer); quiet(); return ++turn; }
function unlockSpeech() { // iOS needs the first utterance and the AudioContext inside a tap
  if ('speechSynthesis' in window) speechSynthesis.speak(new SpeechSynthesisUtterance(''));
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    resumeAudio();
  } catch { actx = null; }
}

// Signal tones and vibration: always on, also for screen reader users.
let actx = null;
// iOS leaves the context 'interrupted' or 'suspended' after the camera, a call or a locked screen
function resumeAudio() {
  try { if (actx && (actx.state === 'suspended' || actx.state === 'interrupted')) actx.resume().catch(() => {}); } catch { /* no audio */ }
}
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
// the status line of the screen in front: under the buttons of a result, else under the two buttons of the first screen
const say = (msg, scroll = true) => seen(() => {
  const line = shown === 'result' ? status : $('home-status');
  line.textContent = msg;
  if (msg && scroll && shown === 'result') line.scrollIntoView({ block: 'nearest' }); // the confirmation sits under the buttons
});
// screen-reader-only live region: long read-outs stay off the visible status line. The words (or `make`, which gives
// them) are written 50 ms after the region is emptied, so the same text is announced again, and that moment decides:
// out of sight the write waits for the return, after a newer command it is dropped, and `make` is asked only then.
let liveTimer = null;
const announce = (make) => {
  const mine = turn;
  seen(() => {
    clearTimeout(liveTimer);
    $('sr-live').textContent = '';
    liveTimer = setTimeout(() => seen(() => { if (mine === turn) $('sr-live').textContent = typeof make === 'function' ? make() : make; }), 50);
  });
};
// emptied by every screen change and by a new day: a read-out never outlives what it was about (a write still on its way asks for itself)
const clearLive = () => { $('sr-live').textContent = ''; };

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
  const c = document.createElement('canvas');
  // sized by its short side too, so a tall screenshot is not shrunk to an unreadable strip (core.photoSize)
  ({ w: c.width, h: c.height } = core.photoSize(img.naturalWidth, img.naturalHeight));
  if (!c.width || !c.height) throw new Error('empty'); // an empty picture would go out as an empty upload
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  const dataUrl = c.toDataURL('image/jpeg', 0.85);
  return { dataUrl, base64: dataUrl.split(',')[1] };
}

// One reading at a time, and one owner for it: `job` (core.jobs) holds its number. Every way in (사진 찍기, the album
// or the system camera, a sample, 다시 해 보기) starts at begin(), which first ends whatever was going on. Every way out
// (취소, 처음으로, Android back on any screen, another screen, leaving the app, the camera's 취소) is end(). Each step
// that can answer late (the camera permission, the picture starting, the file picker, encoding and resizing the
// photo, the pause before sending, the request) keeps the number it began under and asks job.alive(n) before it
// touches anything: once the job has ended, its answer is dropped wherever it comes from.
const job = core && core.jobs();
let tick = null, lastBlob = null, loadingAt = 0;
let picking = null; // the job of the album or system camera that is open
const begin = () => { end(); return job.start(); };
function end() {
  if (!job) return;
  job.end();
  picking = null;
  busy = false;
  clearInterval(tick);
  if (!$('camera').hidden) closeCamera();
  wake();
}

// Android back: every screen but the first is one history entry above the entry the page was opened on, so back
// returns to the first screen instead of leaving the site. A button that returns there steps back over that entry
// the same way (leaveScreen), so no empty entry is left behind. The browser reports a step back a moment later
// (popstate); until then whatever wants the history next waits in line (core.line), so a screen opened in between
// does not write its entry over the one being left.
const trail = core ? core.line() : { add() {}, landed: () => false };
const hist = trail.add;
if ('scrollRestoration' in history) history.scrollRestoration = 'manual'; // every screen starts at its top (show): a step back brings no older scroll position with it
function enterScreen(name) {
  hist(() => {
    if (history.state?.onsori) history.replaceState({ onsori: name }, '');
    else history.pushState({ onsori: name }, '');
  });
}
// rooted: what lies under our entry is known to be this page. Not so after a reload on one of our entries, until a
// step back has shown it: such an entry is kept, marked as the first screen's own, and reused, never stepped over.
let rooted = !history.state?.onsori;
const leaveScreen = () => hist(() => {
  if (!history.state?.onsori) return;
  if (!rooted) { history.replaceState({ onsori: 'home' }, ''); return; }
  history.back();
  return 'back';
});
leaveScreen(); // after a reload the page starts on the first screen: the entry it starts on must not still name another
let lastHash = location.hash;
if (ready) window.addEventListener('popstate', () => { // without core.js there is no job to ask about and no screen to step between
  if (!history.state?.onsori) rooted = true;
  if (trail.landed()) return; // our own step back: the screen is already the right one
  // A step that only moved the hash (an address edited by hand: the app's own links never move it) is not a step
  // between screens: no screen closes for it, and when 설정 닫기 asked for the step it goes on to the entry under
  // settings. But a photo that has not been sent yet ends on any step through the browser's history, this kind too.
  const hashOnly = location.hash !== lastHash;
  lastHash = location.hash;
  if (hashOnly && settingsClosing && shown === 'settings') { history.back(); return; }
  if (hashOnly && !job.unsent) return;
  if (shown === 'settings') { closeSettings(); return; } // back from settings: the screen underneath is untouched
  // forward into a settings entry left by an earlier close: open settings again, never touch the screen underneath.
  // Not over the camera or a reading: that step ends what is going on like any other step (below).
  if (history.state?.onsori === 'settings' && $('camera').hidden && shown !== 'loading') { if (shown !== 'consent') openSettings(); return; }
  if (shown === 'consent') { closeConsent(true); focusOpener(); return; }
  if (!$('camera').hidden) { cancelCamera(true); return; } // back from the camera: a result underneath stays
  if (shown === 'loading') goHome($('loading-error').hidden ? '취소했어요.' : '', true);
  else if (shown === 'result' && !hashOnly) goHome('결과를 지웠어요.');
  else end(); // on the first screen too: a camera or an album still being waited for is over
});

// Waiting screen: the title, the seconds that have really passed, and 취소. No stage names: the server reports none.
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
  let shownSec = -1;
  const update = () => {
    const sec = Math.floor((Date.now() - loadingAt) / 1000);
    if (sec === shownSec) return; // the page is written to only when the number changes
    // spoken at 8, 20 and 40 s, so a slow reading is never a long silence (core.nudge)
    const say = core.nudge(shownSec, sec);
    shownSec = sec;
    $('elapsed').textContent = T.elapsed(sec); // core.waitText on the web; the phone's own words in the app
    if (say) tell(say);
  };
  update();
  clearInterval(tick);
  tick = setInterval(update, 250);
}
// later: the server asked to wait (429). Its own line says when, so no "press 다시 해 보기 to read again" (refused until
// then); the button stays for later, since a refused request is not counted
function loadingError(msg, later = false) {
  clearInterval(tick);
  show('loading', TITLES.error); // also when a result failed halfway through drawing: never leave a half-filled result up
  $('loading-title').textContent = '읽지 못했어요';
  ['loader', 'elapsed'].forEach((id) => { $(id).hidden = true; });
  // what went wrong, then what to do next; nothing to retry after a failed sample download or an unreadable file
  const next = later ? '' : lastBlob ? '다시 해 보기 버튼을 누르면 같은 사진으로 다시 읽어요.' : '처음으로 버튼을 눌러 돌아가 주세요.';
  const full = `${msg} ${next}`.trim();
  $('loading-msg').textContent = full;
  $('loading-error').hidden = false;
  $('b-retry').hidden = !lastBlob;
  $('b-cancel').textContent = '처음으로';
  $('loading-msg').focus();
  tell({ voice: full, sr: '' }); // focus already reads it; no second copy in the live region
}

// Nothing of a paper stays behind: the reading, the photo, and every place on the page that showed them
function wipe() {
  current = null;
  stamp = null;
  lastBlob = null;
  ['retake-hint', 'result-title', 'scam-advice', 'summary', 'sender', 'how', 'disability', 'phone', 'glance-due', 'glance-amount', 'inquiry', 'status', 'loading-msg']
    .forEach((id) => { $(id).textContent = ''; });
  ['actions', 'marks', 'checks'].forEach((id) => $(id).replaceChildren());
  $('b-call').href = '#'; // the phone number leaves with the result
  $('glance').hidden = true;
  $('inquiry').hidden = true;
  ['preview', 'loading-img'].forEach((id) => $(id).removeAttribute('src'));
  $('loading-img').hidden = true;
}
// Back to the first screen (취소, 처음으로, 결과 지우기, Android back): the job ends, so nothing more is sent, and the
// paper is wiped. said goes to the voice when voiced, else to the screen reader only (focus lands on a button).
function goHome(said = '', voiced = false, focus = $('shoot')) {
  end();
  wipe();
  leaveScreen();
  show('home');
  focus.focus();
  if (said) (voiced ? tell : announce)(said);
}

// Main flow
// a failure already put in the user's words (the rest are named in core.failText)
const told = (msg, later = false) => Object.assign(new Error(msg), { told: true, later });
const whenInFront = () => new Promise(seen); // resolves once the page is in front (at once when it is)
// blob may be a promise (sample download), so the waiting screen shows on the tap itself.
// wait: how long the photo is held before it is sent (after an automatic shot, so "찍었어요" is heard first).
// op: the job the photo already has, from the tap that asked for it (사진 찍기, the album); a sample or a retry begins its own.
// A photo never leaves while the page is not in front: it waits to be seen again. Read or failed, the job is over.
async function analyze(blob, { wait = 0, sample = false, op = null } = {}) {
  Promise.resolve(blob).catch(() => {}); // a failed sample download is reported below, or dropped with its job
  const my = op ?? begin();
  if (!job.alive(my)) return;
  busy = true;
  wake();
  wipe(); // one paper at a time: the previous reading and photo are gone before the next is read
  showLoading();
  let timer = null, timedOut = false, kind = sample ? 'sample' : 'read';
  try {
    if (wait) {
      tell('찍었어요.');
      if (!(await job.wait(my, wait))) return;
    }
    tell(T.start, { tone: 'start' });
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
      if (r.status !== 400 && r.status !== 413) throw told(msg, r.status === 429);
      lastBlob = null; // the same photo would be refused again: no "다시 해 보기", ask for another photo instead
      throw told(`${msg} 다른 사진으로 해 주세요.`);
    }
    if (!data || typeof data.summary !== 'string' || !Array.isArray(data.actions) || !data.due || !data.amount || !data.scam) {
      throw told('서류를 읽지 못했어요. 잠시 후 다시 해 주세요.');
    }
    clearInterval(tick);
    try { render(data, dataUrl, sentOn); } catch { throw told('결과를 보여 주지 못했어요. 잠시 후 다시 해 주세요.'); }
    lastBlob = null; // read: the photo itself is no longer needed
    $('loading-img').removeAttribute('src');
  } catch (e) {
    if (!job.alive(my)) return;
    loadingError(core.failText({ kind, offline: navigator.onLine === false, timedOut, ondevice: ONDEVICE, message: e.told ? e.message : '' }), !!e.later);
  } finally {
    clearTimeout(timer);
    if (job.alive(my)) end();
  }
}

// 취소 while reading, 처음으로 after a failure. Never held back: it works from the first moment, also in the pause before
// an automatic shot is sent and right after 다시 해 보기.
$('b-cancel').addEventListener('click', () => goHome($('loading-error').hidden ? '취소했어요.' : '', true));
$('b-retry').addEventListener('click', () => { unlockSpeech(); analyze(lastBlob); });

// small DOM helpers: an element with a class and text, and an icon from the sprite in index.html (always decorative)
const el = (tag, className = '', text = '') => Object.assign(document.createElement(tag), { className, textContent: text });
const icon = (name) => `<svg class="ico" aria-hidden="true" focusable="false"><use href="#i-${name}"/></svg>`;

// A number in one piece: it moves to the next line whole (.keep). Wider than the line itself (very large text on a
// narrow screen), it wraps only between its runs of digits, after a comma or a hyphen, and the last run keeps its
// unit (core.pieces): "126," / "540원", "02-000-" / "0000". The text is unchanged for screen readers.
// after: the word ending right behind the number ("을" in "126,540원을"): on its line while there is room, else below it.
// keepNumbers does this for every phone number and amount in a line of text (core.numbers); phone: the answer's own
// phone number, kept whole also where the paper prints it without marks.
function whole(text, after = '') {
  const box = el('span', 'keep');
  core.pieces(text).forEach((part) => box.append(el('span', 'nb', part), document.createElement('wbr')));
  box.append(after);
  return box;
}
function keepNumbers(box, text, phone) {
  box.replaceChildren(...core.numbers(text, phone).map((part) => (typeof part === 'string' ? part : whole(...part))));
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
      const b = el('span', `badge ${badge.tone}${d.due.dday === 0 || d.due.dday === 1 ? ' urgent' : ''}`); // today or tomorrow: never folded out of sight (fitBar)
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
    // A long amount wraps between its thousands groups and the unit stays with the last group ("1,234," / "567,890원").
    // A screen reader gets the number in one piece, from a hidden copy laid over the groups.
    const text = core.won(d.amount.value);
    const groups = whole(text);
    groups.setAttribute('aria-hidden', 'true');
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
  $('scam-help').hidden = !v.risk; // the report numbers are static links in index.html: only shown, never written here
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
  // The marks beside the date and the amount once more, each row behind its label: for the eye only, and shown only
  // on a screen folded to its last step, where the ones in the tiles are out of sight (fitBar)
  $('marks').replaceChildren(...[...document.querySelectorAll('.tile')].filter((tile) => tile.querySelector('.badge:not(.urgent)')).map((tile) => {
    const row = el('p');
    row.append(el('span', 't-label', tile.firstElementChild.textContent), ...[...tile.querySelectorAll('.badge:not(.urgent)')].map((mark) => mark.cloneNode(true)));
    return row;
  }));
  $('actions').replaceChildren(...v.actions.map((t) => keepNumbers(document.createElement('li'), t, v.phone)));
  setRow('row-actions', v.actions.length > 0);
  for (const id of ['summary', 'sender', 'how', 'disability', 'phone']) {
    keepNumbers($(id), v[id], v.phone);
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
  // The result announces itself: its tone, then its words (a screen reader gets them without the heading that focus
  // already reads). The success chime is for a plain reading only: danger has its own, caution and retake share one.
  // On a phone without its model the first reading also says it was read by the rules alone (ondevice/bridge.js).
  const note = ONDEVICE && d.rulesOnly === true ? T.rulesOnly : '';
  if (ONDEVICE) $('scam-weak').textContent = note ? `${note} ${core.WEAK_SCAM}` : core.WEAK_SCAM; // why: said once, not left on later readings
  const said = () => { const s = core.speech(current); return note ? { voice: `${s.voice} ${note}`, sr: `${s.sr} ${note}` } : s; };
  tell(said, { tone: v.risk === 'high' ? 'scam' : v.risk || d.status !== 'ok' ? 'retake' : 'ok' });
}

// The date changed while a result was open (midnight, or a return to the app the next day): the day count, the badge,
// whether a calendar entry still makes sense, the dated to-dos and what is read aloud all move together. Called
// right before any words are spoken (tell), on the return to the app and once a minute (what it writes to the
// status line waits like everything else while the page is out of sight).
// Which day it is comes from core.dayNow: the server's date on arrival (the device's, when the answer crossed
// midnight on its way) plus the days that have passed on this device since, so a wrong device clock cannot rewrite
// the reading. Always counted from the reading as the server gave it (stamp.read), never from an earlier recount.
const todaySeoul = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
let stamp = null; // the reading on screen as it arrived, the device's date when it was sent for and when it came, and the day the screen shows it for
const dayOf = (st) => (st.read.today ? core.dayNow(st.read.today, st.sent, st.at, todaySeoul()) : '');
function refreshToday() {
  if (!current || !stamp || shown !== 'result') return; // under settings or the question: recounted, with its notice, on the way back
  const day = dayOf(stamp);
  if (day === stamp.day) return;
  stamp.day = day;
  const next = core.recount(stamp.read, day);
  if (next === current) return; // nothing in it depends on the day
  current = next;
  if (core.view(current).risk) return; // under scam risk no date is shown or read, so there is nothing to redraw or announce
  quiet(); // what was being read named the old day count; a reading still waiting its turn is made from the new one
  clearLive();
  const held = document.activeElement; // asked before the redraw: a browser drops focus to the page as soon as its button hides
  draw(current);
  fitBar();
  if (held.closest('[hidden]')) $('result-title').focus(); // 일정 등록 has just gone from under the focus
  say('날짜가 바뀌어 기한을 다시 계산했어요.', false);
}
setInterval(refreshToday, 60000); // a result left open over midnight

// Listening bar: it sticks to the bottom edge only while it would cover no more than a fifth of the screen, and the
// page then keeps exactly that much room, so a focused control never hides under it. Measured, because the bar grows
// with the text size and stacks its two buttons when they no longer fit side by side.
// Tight screens (large text on a small or low screen): when the one thing a screen is for does not fit on the first
// screenful (사진 찍기, 취소 while reading, the first to-do of a result above the bar, the camera's buttons), the page gives
// up room around the text, never the text size, one step at a time and measured after each:
//   1  the header folds into the corner and gaps shrink (style.css, .tight); the service name and the words of the
//      verification marks go out of sight but stay readable (.sr-only)
//   2  a result only (.tighter): the marks beside the date and the amount and the label of the to-dos go out of sight
//      too, still read where they are; the eye finds the same marks under the to-dos (draw, #marks). "오늘까지" and
//      "내일까지" are not among them: the mark moves up beside the label, in sight and read once. (A deadline that has
//      passed is said by the first to-do, which this step is there to bring up.)
// Measured unfolded first, so the answer does not depend on the last one.
const bars = [...document.querySelectorAll('.answerbar, .actionbar')]; // the listening bar of a result, and the two answers of the question before the first photo
const WIDE = window.matchMedia('(min-width: 35.5em)'); // room for a date with its year on one line (568px at the default font size): a phone on its side; the same query as in style.css
const firstScreen = () => ({ home: $('shoot'), loading: $('b-cancel'), consent: $('b-consent-yes'), result: $('actions').firstElementChild }[shown] || null);
let foldWidth = 0;
function fitBar() {
  const page = document.documentElement, camera = $('camera'), key = firstScreen();
  const fold = (step) => {
    page.classList.toggle('tight', step > 0);
    page.classList.toggle('tighter', step > 1);
    document.querySelectorAll('.brand, .tile .chip-text, .facts .chip-text').forEach((part) => part.classList.toggle('sr-only', step > 0)); // not the copies in #marks: those keep their words
    document.querySelectorAll('.tile .badge:not(.urgent), #actions-title').forEach((part) => part.classList.toggle('sr-only', step > 1));
    document.querySelectorAll('.tile .urgent').forEach((mark) => { // with the space it was drawn behind, so the way back is exact
      const value = mark.parentElement.querySelector('.value'), up = mark.nextElementSibling === value;
      if (up !== step > 1) { if (up) value.after(mark.nextSibling, mark); else value.before(mark, mark.previousSibling); }
    });
  };
  // Parts drawn since the last time (a new day's marks) take the fold as it is before anything is measured: left
  // unfolded for that moment they would push the page down under a reader.
  fold(page.classList.contains('tighter') ? 2 : page.classList.contains('tight') ? 1 : 0);
  // A run of digits never breaks (whole), so with very large text on a narrow screen one can be wider than the line.
  // Only then the due date or the amount gives up size: just enough for its widest piece to fit.
  document.querySelectorAll('.value').forEach((v) => {
    v.style.fontSize = '';
    const wide = Math.max(0, ...[...v.querySelectorAll('.nb')].map((part) => part.offsetWidth)), room = v.closest('.tile').clientWidth;
    if (wide > room) v.style.fontSize = `calc(var(--fs-value) * ${Math.floor(room / wide * 100) / 100})`;
  });
  const bar = bars.find((b) => b.getClientRects().length) || bars[0]; // the bar of the screen in front
  const h = bar.offsetHeight; // 0 while no screen with a bar is in front
  const stick = h > 0 && h <= window.innerHeight / 5;
  bar.classList.toggle('is-stuck', stick);
  page.style.setProperty('--bar-space', stick ? `${h}px` : '0px');
  // The fold stays as it is while it would move things under the user: down the page at the same width (a browser
  // bar sliding away changes the height a little), and in the camera once it is compact (a longer guidance line
  // must not make the buttons jump while a paper is being framed).
  const keep = camera.hidden ? window.scrollY > 0 && window.innerWidth === foldWidth : cam.tight;
  if (keep) return;
  foldWidth = window.innerWidth;
  fold(0);
  if (!camera.hidden) { cam.tight = camera.scrollHeight > camera.clientHeight; fold(cam.tight ? 1 : 0); return; }
  if (stick && bar.contains(key)) return; // the button this screen is for rides in the bar at the bottom edge: in view wherever the page is
  const room = window.innerHeight - (stick ? h : 0);
  const fits = (part) => !part || !part.getClientRects().length || part.getBoundingClientRect().bottom + window.scrollY <= room + 0.5;
  if (fits(key)) return;
  fold(1);
  if (fits(key) || shown !== 'result') return;
  // The last step, on a result. For a plain one (no warning above the title) in a wide window it is the layout
  // (style.css) and stays whatever it measures, so a pixel of height never turns it back. Elsewhere it stays only
  // for what it brings into the first screenful: the first to-do, or one more of the due date and the amount (or of
  // the marks that say one is not certain).
  const inView = () => [...document.querySelectorAll('.value, .unsure')].filter(fits).length;
  const had = inView();
  fold(2);
  const settled = WIDE.matches && $('scam').hidden && $('retake').hidden;
  if (!settled && !fits(key) && inView() === had) fold(1);
}
window.addEventListener('resize', fitBar);
// Anything else that changes how much room the text takes (a guidance line that wraps, the browser's own font size):
// measured again on the next frame, never inside the observer's own delivery, where a change of layout would loop.
if ('ResizeObserver' in window) { const ro = new ResizeObserver(() => requestAnimationFrame(fitBar)); [...bars, $('main'), $('cam-hint')].forEach((box) => ro.observe(box)); }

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
// RFC 5545 text: escape backslash, comma, semicolon and newlines (a lone CR too, or it would start a new property line)
const esc = (s) => s.replace(/[\\,;]/g, (c) => `\\${c}`).replace(/\r\n?|\n/g, '\\n');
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
// op: the job the capture runs under (startCapture); opening: the system has been asked for the camera and has not
// answered; tight: compact layout, kept until it closes (fitBar)
const FRAME_MS = 250; // one small frame checked every quarter second
const REPEAT_MS = 2500; // the same guidance line is said again after this long
const NUDGE_AFTER_MS = 8000; // the same guidance this long: the way out (지금 찍기) is said once
const SHOT_HOLD_MS = 1000; // an automatic shot waits this long before it is sent: "찍었어요." takes about 0.85 s, 0.7 cut it off
const CAMERA_MAX_MS = 120000; // the camera closes itself after two minutes open (cameraTimedOut)
const HISTORY = globalThis.onsoriHistory; // frames kept: as many as readyToShoot looks at (frame.js)
const cam = { stream: null, timer: null, limit: null, opening: false, opener: null, op: null, tight: false, history: [], runState: '', run: 0, said: '', saidAt: 0, toneState: '', front: false, openedAt: 0, nudged: false, tip: false };
const CAM_HINT = $('cam-hint').textContent; // what the camera says before it has seen anything
const CAM_NUDGE = '자동으로 찍히지 않으면 화면 아래 지금 찍기 버튼을 눌러 주세요'; // said once, NUDGE_AFTER_MS in: the way out when the guidance cannot be met
const CAM_TIP = '서류 가운데에 휴대폰을 댔다가 천천히 들어 올리세요. 잘 맞으면 자동으로 찍어요.'; // the first opening only: before it, nothing said how to hold the phone
let camTipHeard = stored('onsori.camtip') === 'said'; // kept in memory too, for a browser that keeps no storage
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
  // the screen is kept on while the camera is open: a phone put down with it open must not stay on (and filming) for good
  clearTimeout(cam.limit);
  if (open) cam.limit = setTimeout(cameraTimedOut, CAMERA_MAX_MS);
  wake();
}
// Open for CAMERA_MAX_MS (its picture or the notice after a refusal): it closes like 취소 and says why, on the status
// line and in the voice, so whoever picks the phone up again knows what happened.
function cameraTimedOut() {
  // Why: after a refusal no camera was ever open, only its notice: saying the camera was closed would be untrue
  const refused = !$('cam-denied').hidden; // read before closing, which hides it
  cancelCamera();
  confirmMsg(refused ? '카메라를 열 수 없다는 안내를 2분 동안 띄워 두어서 닫았어요. 다시 눌러 주세요.' : '카메라를 2분 동안 열어 두어서 닫았어요. 다시 눌러 주세요.');
}
// Shows the live picture of the capture under job `my`. False when the picture could not start.
async function openCamera(stream, my) {
  cam.stream = stream;
  const track = stream.getVideoTracks()[0];
  cam.front = track?.getSettings?.().facingMode === 'user';
  // only for the camera that is open: a stream closed earlier ending late must not close the next one
  track?.addEventListener('ended', () => { if (cam.stream !== stream) return; cancelCamera(); announce('카메라가 꺼졌어요. 다시 사진 찍기를 눌러 주세요'); });
  const v = $('cam-video');
  v.srcObject = stream;
  v.classList.toggle('mirror', cam.front);
  setCamera(true);
  enterScreen('camera');
  const playing = await v.play().then(() => true, () => false);
  // closed while the picture was starting (취소, back, leaving the app), or already shot and being read: not a failure
  if (!job.alive(my) || cam.stream !== stream) return true;
  if (!playing) return false;
  Object.assign(cam, { history: [], runState: '', run: 0, said: '', saidAt: 0, toneState: '', openedAt: Date.now(), nudged: false });
  fitBar();
  $('cam-hint').focus();
  cam.timer = setInterval(checkFrame, FRAME_MS);
  // the guidance waits for it to end (speakOnce); remembered only once heard to the end (guide), not cut off by a shot
  cam.tip = !camTipHeard && camSay(CAM_TIP);
  return true;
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
  foldWidth = 0; // the camera's fold replaced the page's: the page is measured again, wherever it is scrolled to
  fitBar();
  refreshToday(); // a result underneath is back in front: counted for today, as after settings or the question (show)
}
// The history entry the camera or the question took over goes back to the screen underneath: a result stays a result.
// viaBack: Android back already stepped off that entry, so a result underneath gets one again.
function restoreEntry(viaBack = false) {
  if (shown === 'result') hist(() => (viaBack ? history.pushState({ onsori: 'result' }, '') : history.replaceState({ onsori: 'result' }, '')));
  else if (!viaBack) leaveScreen();
}
// focus returns to the button that opened the camera or the album (사진 찍기, 앨범에서 고르기, or 새로 찍기 on a result)
const focusOpener = () => (cam.opener && !cam.opener.closest('[hidden]') ? cam.opener : $('shoot')).focus();
// The capture's job ends, and the camera closes with it (end): a photo still being encoded is dropped.
function cancelCamera(viaBack = false) {
  end();
  restoreEntry(viaBack);
  focusOpener();
}
// never interrupt: a line already being spoken is heard to the end
function speakOnce(text) {
  if (!('speechSynthesis' in window)) { announce(text); return true; }
  if (speechSynthesis.speaking) return false;
  speechSynthesis.speak(utter(text));
  return true;
}
// the camera's voice, or its words for a screen reader; false while another line is still being spoken
const camSay = (line) => (autoread.checked ? speakOnce(line) : (announce(line), true));
// guidance after a state holds for two frames; a tone only when the state changes; the same line again after REPEAT_MS
function guide(r) {
  cam.run = r.state === cam.runState ? cam.run + 1 : 1;
  cam.runState = r.state;
  if (cam.run < 2) return;
  // On screen: the one thing to do, short enough to leave the picture and both buttons in view at any text size.
  // The voice and the screen reader get the whole sentence, with its reason.
  const short = core.shortHint(r.hint);
  if ($('cam-hint').textContent !== short) $('cam-hint').textContent = short; // written only on a change: a screen reader keeps its place on it
  if (r.state !== cam.toneState) {
    cam.toneState = r.state;
    signal(r.state === 'ok' ? 'cam_ok' : ['dark', 'blur', 'none'].includes(r.state) ? 'cam_issue' : 'cam_move');
  }
  const now = Date.now(), again = r.hint === cam.said;
  if (again && now - cam.saidAt < REPEAT_MS) return;
  // the whole sentence the first time and the short one when it repeats, so a hand that moved hears the news sooner
  const nudge = again && !cam.nudged && now - cam.openedAt > NUDGE_AFTER_MS;
  if (!camSay(nudge ? CAM_NUDGE : again ? short : r.hint)) return;
  cam.said = r.hint;
  cam.saidAt = now;
  if (nudge) cam.nudged = true;
  // a line got through after the tip, so the tip was heard: remembered, and NUDGE_AFTER_MS counts from here
  if (cam.tip) { cam.tip = false; camTipHeard = true; cam.openedAt = now; remember('onsori.camtip', 'said'); }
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
function cropSharpness(v, paper) {
  const cw = Math.min(480, Math.round(v.videoWidth * 0.4)), ch = Math.min(480, Math.round(v.videoHeight * 0.4));
  cropCanvas.width = cw;
  cropCanvas.height = ch;
  const ctx = cropCanvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(v, (v.videoWidth - cw) / 2, (v.videoHeight - ch) / 2, cw, ch, 0, 0, cw, ch);
  return onsoriSharpness(ctx.getImageData(0, 0, cw, ch).data, cw, ch, paper); // paper: a dim page is not taken for a blurred one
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
    const sharp = cropSharpness(v, r.paper);
    if (sharp < onsoriSharpMin) r = { ...r, state: 'blur', hint: '흔들렸어요. 잠시 멈춰 주세요', sharpness: sharp };
    else r = { ...r, sharpness: sharp };
  }
  drawBox(r);
  cam.history.push(r);
  if (cam.history.length > HISTORY) cam.history.shift();
  if (onsoriReadyToShoot(cam.history)) { takeShot(true); return; } // steady good frames, or two seconds good or still (frame.js)
  guide(r);
}
// full-resolution frame from the live video, then the usual resize and /api/analyze
async function takeShot(auto) {
  const v = $('cam-video');
  const stream = cam.stream, my = cam.op;
  if (!stream || !v.videoWidth) return;
  clearInterval(cam.timer);
  cam.timer = null;
  clearTimeout(cam.limit); // a shot under way is not thrown away by the two-minute close (cameraTimedOut)
  if (auto) signal('cam_shot');
  const c = Object.assign(document.createElement('canvas'), { width: v.videoWidth, height: v.videoHeight });
  c.getContext('2d').drawImage(v, 0, 0);
  const blob = await new Promise((done) => c.toBlob(done, 'image/jpeg', 0.92));
  if (cam.stream !== stream || !job.alive(my)) return; // cancelled, sent back or hidden while encoding: nothing leaves the phone
  closeCamera();
  // Straight to the waiting screen, under the job this capture began with. An automatic shot is held there for a
  // moment before it is sent: "찍었어요" is heard, and 취소, Android back or leaving the app before the photo is sent
  // mean it never leaves the phone.
  if (blob && sendAgreed) analyze(blob, { wait: auto ? SHOT_HOLD_MS : 0, op: my });
  else { cancelCamera(); confirmMsg('사진을 찍지 못했어요. 다시 눌러 주세요.'); }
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
  restoreEntry(viaBack);
}
$('b-consent-yes').addEventListener('click', () => {
  sendAgreed = true;
  remember('onsori.send', 'agreed');
  closeConsent();
  focusOpener(); // where focus is if the album or the system camera is dismissed without a photo
  consentThen();
});
$('b-consent-no').addEventListener('click', () => { closeConsent(); focusOpener(); });
// an agreement must be as easy to take back as to give: from settings, and the next real photo asks again
$('b-consent-reset').addEventListener('click', () => {
  sendAgreed = false;
  try { store.removeItem('onsori.send'); } catch { /* nothing was saved */ }
  $('consent-state').textContent = '동의를 취소했어요. 다음에 사진을 보낼 때 다시 물어요.';
});
$('b-consent-sample').addEventListener('click', () => {
  closeConsent();
  const first = document.querySelector('[data-sample]');
  if (shown === 'home') first.focus(); else goHome('결과를 지웠어요.', false, first); // from a result: back to the first screen, where the samples are
});

// "사진 찍기", "새로 찍기": the in-app camera, or the system camera (a file input) when the browser has no camera API.
// One capture is one job, from this tap until its photo has been sent: analyze goes on under the same number.
async function startCapture(opener) {
  unlockSpeech();
  cam.opener = opener;
  if (askConsent(() => startCapture(opener))) return;
  if (onsoriCameraPlan({ hasGetUserMedia: !!navigator.mediaDevices?.getUserMedia }) === 'file-now') { pick('file'); return; }
  cam.op = begin(); // the latest tap is the capture going on now
  // The system is asked for the camera once at a time: while its permission prompt is still open, another tap asks
  // nothing new, and the answer serves the capture going on when it comes. Past the prompt every opening stands
  // alone, so a camera closed while its picture was starting never holds up the next tap.
  if (cam.opening) return;
  cam.opening = true;
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false,
  }).catch(() => null);
  cam.opening = false;
  const my = cam.op;
  // the user went on to something else meanwhile: a late stream is switched off, a late refusal shows nothing
  if (!job.alive(my)) { stream?.getTracks().forEach((t) => t.stop()); return; }
  if (stream && await openCamera(stream, my)) return;
  // Refused, or no camera: this capture is over. A big button takes the camera's place, and the next tap opens the
  // system camera (never from here: by now the tap's activation may have expired).
  end();
  $('cam-hint').textContent = '카메라를 열 수 없어요';
  $('cam-denied').hidden = false;
  $('cam-shot').hidden = true;
  setCamera(true);
  fitBar();
  enterScreen('camera');
  $('cam-fallback').focus();
  tell('카메라를 열 수 없어요. 기본 카메라로 찍기 버튼을 눌러 주세요');
}
$('shoot').addEventListener('click', () => startCapture($('shoot')));
$('cam-shot').addEventListener('click', () => takeShot(false));
$('cam-cancel').addEventListener('click', () => cancelCamera());
$('camera').addEventListener('keydown', (e) => { if (e.key === 'Escape') $('cam-cancel').click(); });

// The album and the system camera are file inputs. Each opening gets a new input and a job of its own, and that
// input hands its photo to that job only: a picker that answers after the user went on to something else, the same
// album opened again included, is nobody's. Closing it without a photo ends the job (cancel, where the browser has it).
function pick(id) {
  const my = begin(), input = Object.assign($(id).cloneNode(), { value: '' }); // (a clone may carry the chosen file along)
  $(id).replaceWith(input);
  picking = my;
  ['change', 'cancel'].forEach((type) => input.addEventListener(type, () => {
    resumeAudio(); // the camera app may have interrupted the AudioContext
    const f = input.files[0];
    input.value = ''; // the photo is not kept in the page
    if (!job.alive(my)) return;
    picking = null;
    if (f && sendAgreed) analyze(f, { op: my }); else end();
  }));
  input.click();
}
$('pick').addEventListener('click', () => {
  unlockSpeech();
  cam.opener = $('pick');
  if (!askConsent(() => pick('album'))) pick('album');
});
$('cam-fallback').addEventListener('click', () => {
  cancelCamera(); // focus is back on the button that opened the camera, where it stays if the picker is dismissed
  pick('file'); // a fresh tap: the system camera through the file input
});

// Leaving the app (lock screen, app switch). The voice stops (what it had not begun to say is said again on the
// return), and what comes up meanwhile waits for the return (seen). The camera closes so nothing is captured unseen.
// A photo not yet sent is dropped whatever its job is doing, and a camera still waiting for its permission will not
// open. Two things are left alone: a photo already sent (its answer is wanted), and a job whose picker is open: the
// album or system camera taking the screen is not leaving.
function leftApp() {
  // cut off mid-way: on from the sentence it was in (also when a resumed reading is cut again before it is heard).
  // With a scam result on screen it starts over instead: the warning's middle alone does not say it is one (core.resumeAt)
  if (saying) { const { speak, at } = saying; const from = core.resumeAt(current, at); seen(() => speak(from)); } else if (unheard) seen(unheard);
  quiet();
  if (!job) return;
  if (!$('camera').hidden) {
    const live = job.unsent; // a camera showing its picture, not the notice shown after a refusal
    cancelCamera();
    if (live) confirmMsg('화면을 벗어나서 카메라를 닫았어요. 다시 눌러 주세요.');
    return;
  }
  if (!job.unsent || job.alive(picking)) return;
  const reading = busy; // else the camera was still being asked for
  if (reading) goHome(); else end();
  // why nothing came of it: on the status line and in the voice, both on the return
  confirmMsg(reading ? '화면을 벗어나서 사진을 보내지 않았어요. 다시 해 주세요.' : '화면을 벗어나서 카메라를 열지 않았어요. 다시 눌러 주세요.');
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { leftApp(); return; }
  resumeAudio(); // iOS leaves the context suspended after a locked screen
  keep.back(); // the system takes the screen lock back whenever the page is hidden
  later.splice(0).forEach((run) => run()); // what waited, said now and made now
  refreshToday();
});
document.querySelectorAll('[data-sample]').forEach((b) => b.addEventListener('click', () => {
  unlockSpeech();
  analyze(fetch(`samples/${b.dataset.sample}`).then((r) => {
    if (!r.ok) throw new Error(); // named by core.failText: a missing sample is not a lost connection
    return r.blob();
  }), { sample: true });
}));

// confirmation under the buttons, spoken too when auto-read is on. The day is counted first: its notice must not replace this line
const confirmMsg = (msg) => { refreshToday(); say(msg); tell({ voice: msg, sr: '' }); };
$('b-replay').addEventListener('click', () => { say(''); if (current) tell(() => core.speech(current).voice, { always: true }); });
// shown only (speaking it would undo the stop); the page does not jump away from what is being read
$('b-stop').addEventListener('click', () => { hush(); say('읽기를 멈췄어요.', false); });
$('b-digits').addEventListener('click', () => { if (current) tell(() => core.digits(current), { slower: 0.15, always: true }); });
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
let copyTaps = 0; // taps on 복사: only the answer to the last one is shown
$('b-copy').addEventListener('click', async () => {
  const at = scene, n = ++copyTaps, text = core.view(current).inquiry; // held from the tap: the answer may come after the result is gone
  const mine = hush(); // the tap is a command: a reading still waiting its turn gives way to it
  let copied = true;
  try { await navigator.clipboard.writeText(text); } catch { copied = false; }
  seen(() => {
    // dropped when anything else came to the front since (another screen or the camera: a result is only cleared or
    // replaced through one) or when 복사 was tapped again. A count for a new day drops nothing: it is the same paper.
    if (scene !== at || n !== copyTaps) return;
    // no clipboard (permission, in-app browser): the message is shown so it can be selected by hand
    $('inquiry').textContent = copied ? '' : text;
    $('inquiry').hidden = copied;
    const msg = copied ? '문의 문자를 복사했어요.' : '복사하지 못했어요. 아래 문의 문자를 길게 눌러 복사해 주세요.';
    // after a newer 듣기 or 멈추기 it does not talk over that command or move the page: it is added behind its line
    if (mine === turn) confirmMsg(msg); else say(`${status.textContent} ${msg}`.trim(), false);
  });
});
// the result stays if the camera is dismissed (취소, Esc or Android back)
$('b-retake-shoot').addEventListener('click', () => { hush(); startCapture($('b-retake-shoot')); });
$('b-again').addEventListener('click', () => { hush(); startCapture($('b-again')); });
// focus lands on 사진 찍기; the confirmation goes to the screen reader only
$('b-clear').addEventListener('click', () => goHome('결과를 지웠어요.'));

// On the phone nothing is sent: the notes say so, and what is about sending (consent, the web privacy page) goes away.
if (ONDEVICE && core) {
  $('send-note').lastElementChild.textContent = T.sendNote;
  $('foot-note').textContent = T.footNote;
  $('samples-note').textContent = T.samplesNote;
  $('prefs-error').textContent = T.prefsError;
  $('scam-weak').textContent = core.WEAK_SCAM;
  $('scam-weak').hidden = false;
  document.querySelectorAll('[data-cloud]').forEach((el) => { el.hidden = true; });
}

// Everything is wired: unlock the page (see the top of this file). With a script missing it stays locked and says so.
if (ready) {
  $('load-error').hidden = true;
  document.querySelectorAll('.top [disabled], #home [disabled]').forEach((c) => { c.disabled = false; });
  fitBar();
} else {
  // why: this line is for when core.js is missing, so it cannot live in core.js
  $('load-error').textContent = ONDEVICE
    ? '앱을 다 불러오지 못했어요. 앱을 닫았다가 다시 열어 주세요.'
    : '앱을 다 불러오지 못했어요. 인터넷 연결을 확인하고 페이지를 새로 고쳐 주세요.';
}
