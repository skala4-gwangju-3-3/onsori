// Display preferences: text size step, theme and contrast. A classic script (sets a global) shared with npm test.
// Loaded in <head> so the saved look is applied before the first paint: no bright flash for glare-sensitive users.
(() => {
  const TEXT = ['normal', 'large', 'xlarge']; // 100% / 125% / 150% of the browser's own font size (see style.css)
  const THEME = ['auto', 'light', 'dark']; // auto follows the system's dark mode
  const KEYS = { text: 'onsori.text', theme: 'onsori.theme', contrast: 'onsori.contrast', big: 'onsori.big' };

  // saved: raw strings from storage (any may be null). sys: { dark, more } from the system media queries.
  function resolve(saved = {}, sys = {}) {
    // before the redesign there were two switches: "글자 크게" (onsori.big) and a black-and-yellow "고대비" (onsori.contrast)
    const text = TEXT.includes(saved.text) ? saved.text : saved.big === 'on' ? 'large' : 'normal';
    const oldHighContrast = !THEME.includes(saved.theme) && saved.contrast === 'on';
    const themeChoice = THEME.includes(saved.theme) ? saved.theme : oldHighContrast ? 'dark' : 'auto';
    const contrastChoice = saved.contrast === 'on' || saved.contrast === 'off' ? saved.contrast : 'auto';
    return {
      text, themeChoice, contrastChoice,
      theme: themeChoice === 'auto' ? (sys.dark ? 'dark' : 'light') : themeChoice,
      contrast: (contrastChoice === 'auto' ? !!sys.more : contrastChoice === 'on') ? 'more' : 'normal',
    };
  }
  // storage may be missing or blocked (private mode, in-app browsers): every value then reads as null
  function read(storage) {
    const get = (k) => { try { return storage.getItem(k); } catch { return null; } };
    return { text: get(KEYS.text), theme: get(KEYS.theme), contrast: get(KEYS.contrast), big: get(KEYS.big) };
  }
  // all three choices are written together, so a later visit never mistakes them for the old two-switch settings
  function save(storage, r) {
    try {
      storage.setItem(KEYS.text, r.text);
      storage.setItem(KEYS.theme, r.themeChoice);
      if (r.contrastChoice === 'auto') storage.removeItem(KEYS.contrast); else storage.setItem(KEYS.contrast, r.contrastChoice);
      storage.removeItem(KEYS.big);
      return true;
    } catch { return false; } // not saved; the choice still holds for this visit
  }
  function system(matchMedia) {
    const on = (q) => { try { return !!matchMedia(q).matches; } catch { return false; } };
    return { dark: on('(prefers-color-scheme: dark)'), more: on('(prefers-contrast: more)') };
  }
  function apply(root, r) {
    root.dataset.text = r.text;
    root.dataset.theme = r.theme;
    root.dataset.contrast = r.contrast;
  }

  globalThis.onsoriPrefs = { TEXT, THEME, KEYS, resolve, read, save, system, apply };
  if (typeof document === 'undefined') return; // npm test
  let storage = null;
  try { storage = window.localStorage; } catch { /* blocked: defaults from the system settings */ }
  apply(document.documentElement, resolve(read(storage), system((q) => window.matchMedia(q))));
  // the browser's own bars take the page color from the start (the stylesheet is linked above this script, so it is loaded)
  const bar = document.querySelector('meta[name="theme-color"]');
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  if (bar && bg) bar.content = bg;
})();
