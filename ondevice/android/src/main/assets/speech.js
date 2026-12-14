// Android WebView has no Web Speech synthesis ('speechSynthesis' in window is false there). Injected before the page,
// this gives the page the parts of it that app.js uses (speak, cancel, speaking, getVoices; an utterance's start, end
// and error) and hands each sentence to the phone's own voice through OnsoriNative (Speech.kt).
(() => {
  if ('speechSynthesis' in window || !window.OnsoriNative) return;
  const live = new Map(); // id -> utterance, from speak until its end or error, or a cancel
  let seq = 0;
  const send = (name, payload) => window.OnsoriNative.postMessage(JSON.stringify({ name, payload }));
  window.OnsoriNative.addEventListener('message', (e) => {
    const { voice, event } = JSON.parse(e.data);
    const u = live.get(voice);
    if (!u) return; // not a voice event (bridge.js answers), or a sentence cancelled since
    if (event !== 'start') live.delete(voice);
    u[`on${event}`]?.({ type: event, utterance: u });
  });
  window.SpeechSynthesisUtterance = class {
    constructor(text = '') {
      Object.assign(this, { text: String(text), lang: 'ko-KR', rate: 1, pitch: 1, volume: 1, voice: null, onstart: null, onend: null, onerror: null });
    }
  };
  const phone = { name: '휴대폰 음성', lang: 'ko-KR', localService: true, default: true, voiceURI: 'android-tts' };
  window.speechSynthesis = {
    get speaking() { return live.size > 0; },
    pending: false,
    paused: false,
    getVoices: () => [phone],
    addEventListener() {}, // voiceschanged: the one voice is there from the start
    removeEventListener() {},
    speak(u) {
      if (!u.text.trim()) return; // the page's first-tap unlock (iOS) has nothing to say
      const id = `v${++seq}`;
      live.set(id, u);
      send('speak', { id, text: u.text, rate: u.rate });
    },
    cancel() {
      live.clear();
      send('hush', {});
    },
  };
})();
