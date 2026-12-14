// Camera framing check, done on the device; a classic script (sets globals) shared with npm test.
(() => {
  const DARK_MEAN = 55; // average luma below this: too dark to read
  const MIN_SPLIT = 35; // Otsu classes closer than this: no sheet stands out from the desk
  const STRIP = 3; // px band along each border checked for paper (a cut side)
  const STRIP_SHARE = 0.12; // share of paper-like pixels in a band that means the sheet runs off that side
  const NEAR_SIDE = 0.7; // the sheet's longer side below this share of the frame: move closer
  // full-resolution center crop: min(horizontal, vertical) gradient variance, scaled to paper at PAPER_REF, below this
  // is blurred or shaken. Synthetic frames (fake camera): sharp A4 64, small print 37; defocus sigma 2.2 -> 20, a
  // blank middle 18; test/checks.mjs blur 4 + noise 15 -> 28. The old 60, unscaled, held back sharp A4 (54) and small
  // print (31). Real-camera values are unknown, so a phone held still is shot after two seconds anyway (readyToShoot).
  const SHARP_MIN = 30;
  const PAPER_REF = 230; // paper brightness of the frames those numbers come from
  const HISTORY = 8; // frames the page keeps for readyToShoot, its longest look: two seconds at one frame per 250 ms

  const HINTS = {
    dark: '너무 어두워요. 밝은 곳으로 옮겨 주세요',
    none: '서류를 찾지 못했어요. 휴대폰을 서류 위로 가져가 주세요', // "not found", not "not there": a white sheet on a white desk is there
    far: '조금 멀리 들어 주세요',
    near: '조금 더 가까이 가져가 주세요',
    blur: '흔들렸어요. 잠시 멈춰 주세요',
    ok: '좋아요. 그대로 있어 주세요',
  };
  // a flat move over the paper, said the way a hand moves
  function moveHint({ left, right, top, bottom }) {
    const h = left ? '왼쪽' : right ? '오른쪽' : '';
    const v = top ? '위쪽' : bottom ? '아래쪽' : '';
    if (h && v) return `휴대폰을 ${h} ${v}으로 옮겨 주세요`;
    if (h) return `휴대폰을 ${h}으로 옮겨 주세요`;
    return top ? '휴대폰을 위쪽으로 밀어 주세요' : '휴대폰을 아래쪽으로 내려 주세요';
  }

  function luma(data, n) {
    const L = new Float32Array(n);
    for (let i = 0; i < n; i++) L[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    return L;
  }
  function otsu(L) {
    const hist = new Float64Array(256);
    for (const v of L) hist[Math.min(255, Math.max(0, Math.round(v)))]++;
    const n = L.length;
    let sum = 0;
    for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sumB = 0, wB = 0, best = 0, t = 127;
    for (let i = 0; i < 256; i++) {
      wB += hist[i];
      if (!wB) continue;
      const wF = n - wB;
      if (!wF) break;
      sumB += i * hist[i];
      const between = wB * wF * (sumB / wB - (sum - sumB) / wF) ** 2;
      if (between > best) { best = between; t = i; }
    }
    return t;
  }
  // pixels matching fn spread thinly over their bounding box (print lines), rather than forming a sheet
  function scattered(L, w, h, fn) {
    let x0 = w, x1 = -1, y0 = h, y1 = -1, k = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (fn(L[y * w + x])) { k++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return k > 0 && k / ((x1 - x0 + 1) * (y1 - y0 + 1)) < 0.45;
  }
  const median = (a) => { if (!a.length) return 0; const s = Float32Array.from(a).sort(); return s[s.length >> 1]; };
  const pick = (a, q) => a[Math.min(a.length - 1, Math.floor(q * a.length))];

  // front: the frame comes from a user-facing camera, so image left is the user's right
  function analyzeFrame(data, w, h, { front = false } = {}) {
    const n = w * h;
    const L = luma(data, n);
    let mean = 0;
    for (const v of L) mean += v;
    mean /= n;
    const base = { brightness: Math.round(mean), box: null, boxPx: null };
    const fills = { ...base, state: 'far', hint: HINTS.far, box: { x: 0, y: 0, w: 1, h: 1 }, boxPx: { x0: 0, x1: w - 1, y0: 0, y1: h - 1 } }; // the sheet fills the view
    if (mean < DARK_MEAN) return { ...base, state: 'dark', hint: HINTS.dark };

    let t = otsu(L);
    let s0 = 0, c0 = 0, s1 = 0, c1 = 0;
    for (const v of L) if (v > t) { s1 += v; c1++; } else { s0 += v; c0++; }
    if (!c0 || !c1 || s1 / c1 - s0 / c0 < MIN_SPLIT) return { ...base, state: 'none', hint: HINTS.none };
    // on a bright scene Otsu may split only the ink off; then look for the sheet inside the bright class
    // (white paper on a white desk); if the bright class is all one level, the sheet fills the view
    if (c1 / n > 0.6 && scattered(L, w, h, (v) => v <= t)) {
      const bright = L.filter((v) => v > t);
      const t2 = otsu(bright);
      let a0 = 0, b0 = 0, a1 = 0, b1 = 0;
      for (const v of bright) if (v > t2) { a1 += v; b1++; } else { a0 += v; b0++; }
      if (!b0 || !b1 || a1 / b1 - a0 / b0 < 12) return fills;
      t = t2;
      c1 = L.filter((v) => v > t).length;
    }

    // the desk is the class most of the border ring belongs to; the sheet is the other one (a bright desk works too)
    const ring = [];
    for (let x = 0; x < w; x++) for (const y of [0, 1, 2, h - 3, h - 2, h - 1]) ring.push(L[y * w + x]);
    for (let y = 3; y < h - 3; y++) for (const x of [0, 1, 2, w - 3, w - 2, w - 1]) ring.push(L[y * w + x]);
    const deskBright = ring.filter((v) => v > t).length > ring.length / 2;
    const isPaperClass = (v) => (deskBright ? v <= t : v > t);
    const xs = [], ys = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (isPaperClass(L[y * w + x])) { xs.push(x); ys.push(y); }
    const boxOf = () => {
      const sx = xs.slice().sort((a, b) => a - b), sy = ys.slice().sort((a, b) => a - b);
      const x0 = pick(sx, 0.01), x1 = pick(sx, 0.99), y0 = pick(sy, 0.01), y1 = pick(sy, 0.99);
      return { x0, x1, y0, y1, fill: xs.length / ((x1 - x0 + 1) * (y1 - y0 + 1)) };
    };
    if (xs.length < n * 0.03) return { ...base, state: 'none', hint: HINTS.none };
    const { x0, x1, y0, y1, fill } = boxOf();
    const box = { x: x0 / w, y: y0 / h, w: (x1 - x0 + 1) / w, h: (y1 - y0 + 1) / h };
    const boxPx = { x0, x1, y0, y1 };
    // scattered marks, not a sheet: highlights on a dark desk, or print on a page that runs past every border (too close)
    if (fill < 0.45) return deskBright ? fills : { ...base, box, boxPx, state: 'none', hint: HINTS.none };

    // a sheet carries print: no ink inside the box means glare or a blank surface
    const inside = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (isPaperClass(L[y * w + x])) inside.push(L[y * w + x]);
    const paperMed = median(inside);
    let ink = 0, area = 0;
    // print = clearly off the paper tone with paper just above and below it (a glare spot's dark corners are desk, not print)
    for (let y = Math.max(2, y0 + 1); y < Math.min(h - 2, y1); y++) for (let x = x0 + 1; x < x1; x++) {
      area++;
      const v = L[y * w + x];
      if (Math.abs(v - paperMed) > 60 && isPaperClass(L[(y - 2) * w + x]) && isPaperClass(L[(y + 2) * w + x]) && !isPaperClass(v) === !deskBright) ink++;
    }
    // not "farther" here: a solid dark thing without print on a bright desk (a phone, a wallet) is not a page seen close
    if (!area || ink / area < 0.005) return { ...base, box, boxPx, state: 'none', hint: HINTS.none };

    // cut sides: paper-like pixels in a 3 px border band, tolerant to shadow and fingers (desk median +/- 25)
    const deskMed = median(ring.filter((v) => !isPaperClass(v)));
    const paperish = (v) => (deskBright ? v < deskMed - 25 : v > deskMed + 25);
    const band = (fn) => { let k = 0, m = 0; fn((v) => { m++; if (paperish(v)) k++; }); return m ? k / m : 0; };
    const side = {
      left: band((f) => { for (let y = 0; y < h; y++) for (let x = 0; x < STRIP; x++) f(L[y * w + x]); }) > STRIP_SHARE,
      right: band((f) => { for (let y = 0; y < h; y++) for (let x = w - STRIP; x < w; x++) f(L[y * w + x]); }) > STRIP_SHARE,
      top: band((f) => { for (let y = 0; y < STRIP; y++) for (let x = 0; x < w; x++) f(L[y * w + x]); }) > STRIP_SHARE,
      bottom: band((f) => { for (let y = h - STRIP; y < h; y++) for (let x = 0; x < w; x++) f(L[y * w + x]); }) > STRIP_SHARE,
    };
    if (front) [side.left, side.right] = [side.right, side.left];
    if ((side.left && side.right) || (side.top && side.bottom)) return { ...base, box, boxPx, state: 'far', hint: HINTS.far };
    if (side.left || side.right || side.top || side.bottom) return { ...base, box, boxPx, state: 'cut', dir: side, hint: moveHint(side) };
    if (Math.max(box.w, box.h) < NEAR_SIDE) return { ...base, box, boxPx, state: 'near', hint: HINTS.near };
    return { ...base, box, boxPx, state: 'ok', hint: HINTS.ok, paper: paperMed };
  }

  // sharpness of a full-resolution center crop: the weaker of horizontal and vertical gradient variance,
  // so a sideways shake (sharp vertically, smeared horizontally) still counts as blurred.
  // paper: the sheet's brightness (analyzeFrame). Edge strength grows with the square of contrast, so a page in a dim
  // room, or one the camera exposes gray, is measured as if it were as bright as PAPER_REF.
  function sharpness(data, w, h, paper = PAPER_REF) {
    // a 3x3 average first: sensor noise mostly cancels, printed strokes several pixels wide keep their edges
    const raw = luma(data, w * h), L = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let sum = 0, c = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const yy = y + dy, xx = x + dx;
        if (yy >= 0 && yy < h && xx >= 0 && xx < w) { sum += raw[yy * w + xx]; c++; }
      }
      L[y * w + x] = sum / c;
    }
    let sx = 0, sx2 = 0, nx = 0, sy = 0, sy2 = 0, ny = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (x + 1 < w) { const g = L[i + 1] - L[i]; sx += g; sx2 += g * g; nx++; }
      if (y + 1 < h) { const g = L[i + w] - L[i]; sy += g; sy2 += g * g; ny++; }
    }
    const vx = nx ? sx2 / nx - (sx / nx) ** 2 : 0, vy = ny ? sy2 / ny - (sy / ny) ** 2 : 0;
    return Math.round(Math.min(vx, vy) * (PAPER_REF / Math.min(PAPER_REF, Math.max(80, paper))) ** 2);
  }

  // Shoot after four good frames in a row whose sheet box moved 2 px or less (in the small frame), about one second.
  // Nobody waits forever: also after eight (two seconds) all good from a drifting hand, or good or soft from a phone
  // held still (4 px), since small print, a blank middle or glare can read as soft; the reading decides then.
  function readyToShoot(history) {
    const moved = (rs) => Math.max(...['x0', 'x1', 'y0', 'y1'].map((k) => { const v = rs.map((r) => r.boxPx[k]); return Math.max(...v) - Math.min(...v); }));
    const all = (rs, n, states) => rs.length === n && rs.every((r) => states.includes(r.state) && r.boxPx);
    const last = history.slice(-4), long = history.slice(-HISTORY);
    if (all(last, 4, ['ok']) && moved(last) <= 2) return true;
    return all(long, HISTORY, ['ok']) || (all(long, HISTORY, ['ok', 'blur']) && moved(long) <= 4);
  }

  // What "사진 찍기" does: the in-app camera; with no getUserMedia, the file input right away (still inside the tap);
  // after a refusal or failure, a separate button, because opening the file input later may be blocked by the browser
  function cameraPlan({ hasGetUserMedia, failed = false }) {
    if (!hasGetUserMedia) return 'file-now';
    return failed ? 'fallback-button' : 'camera';
  }

  Object.assign(globalThis, {
    onsoriAnalyzeFrame: analyzeFrame, onsoriSharpness: sharpness, onsoriReadyToShoot: readyToShoot,
    onsoriCameraPlan: cameraPlan, onsoriSharpMin: SHARP_MIN, onsoriHistory: HISTORY,
  });
})();
