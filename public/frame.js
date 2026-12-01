// Camera framing check on a small RGBA frame, done on the device; a classic script (sets a global) shared with npm test.
(() => {
  const DARK_MEAN = 55; // average luma below this: too dark to read
  // Laplacian variance inside the paper below this: blurred. Fake-camera measurement on the bill sample at 640x480:
  // Gaussian blur 4 -> 118, 3 -> 276, 2 -> 728, 1 -> 1958, sharp -> 3224, so 400 rejects 3+ and keeps readable 2
  const BLUR_VAR = 400;
  const NEAR_AREA = 0.22; // paper box smaller than this share of the frame: move closer
  const EDGE = 2; // px from the frame border that counts as "touching"

  const HINTS = {
    dark: '너무 어두워요. 밝은 곳으로 옮겨 주세요',
    none: '서류가 보이지 않아요. 휴대폰을 서류 위로 가져가 주세요',
    far: '조금 멀리',
    near: '조금 더 가까이',
    blur: '흔들렸어요. 잠시 멈춰 주세요',
    ok: '좋아요. 그대로 있어 주세요',
  };

  // front: the frame comes from a user-facing camera, so image left is the user's right
  function analyzeFrame(data, w, h, { front = false } = {}) {
    const n = w * h;
    const L = new Float32Array(n);
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const v = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
      L[i] = v; sum += v;
    }
    const mean = sum / n;
    let sq = 0;
    for (let i = 0; i < n; i++) sq += (L[i] - mean) ** 2;
    const std = Math.sqrt(sq / n);
    const base = { brightness: Math.round(mean), sharpness: 0, box: null };
    if (mean < DARK_MEAN) return { ...base, state: 'dark', hint: HINTS.dark };

    // paper = clearly brighter than the scene; a frame that is almost all bright paper is "too close"
    const t = Math.max(120, mean + 0.5 * std);
    let bright = 0;
    for (let i = 0; i < n; i++) if (L[i] > 140) bright++;
    const fullPage = bright / n > 0.9;
    const xs = [], ys = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (fullPage ? L[y * w + x] > 140 : L[y * w + x] > t) { xs.push(x); ys.push(y); }
    if (xs.length < n * 0.03) return { ...base, state: 'none', hint: HINTS.none };
    // 1st-99th percentile box resists stray bright pixels (glare, a lamp)
    const pick = (a, q) => { a.sort((p, r) => p - r); return a[Math.min(a.length - 1, Math.floor(q * a.length))]; };
    const x0 = pick(xs.slice(), 0.01), x1 = pick(xs.slice(), 0.99), y0 = pick(ys.slice(), 0.01), y1 = pick(ys.slice(), 0.99);
    const box = { x: x0 / w, y: y0 / h, w: (x1 - x0 + 1) / w, h: (y1 - y0 + 1) / h };
    const fill = xs.length / ((x1 - x0 + 1) * (y1 - y0 + 1));
    if (fill < 0.45) return { ...base, box, state: 'none', hint: HINTS.none }; // scattered highlights, not a sheet

    let left = x0 <= EDGE, right = x1 >= w - 1 - EDGE;
    const top = y0 <= EDGE, bottom = y1 >= h - 1 - EDGE;
    if (front) [left, right] = [right, left];
    // touching opposite borders (or the whole frame): the sheet is larger than the view
    if ((left && right) || (top && bottom)) return { ...base, box, state: 'far', hint: HINTS.far };
    if (left || right || top || bottom) {
      // the cut side is where the phone has to go (back camera: image left is the user's left, top is the far edge)
      const dir = `${left ? '왼쪽' : right ? '오른쪽' : ''}${(left || right) && (top || bottom) ? ' ' : ''}${top ? '위' : bottom ? '아래' : ''}`;
      return { ...base, box, state: 'cut', dir: { left, right, top, bottom }, hint: `휴대폰을 ${dir}${/쪽$/.test(dir) ? '으로' : '로'}` }; // 왼쪽으로, 위로
    }
    if (box.w * box.h < NEAR_AREA) return { ...base, box, state: 'near', hint: HINTS.near };

    // sharpness: Laplacian variance inside the sheet (printed text gives strong edges when in focus)
    const ix0 = Math.max(1, x0 + 2), ix1 = Math.min(w - 2, x1 - 2), iy0 = Math.max(1, y0 + 2), iy1 = Math.min(h - 2, y1 - 2);
    let ls = 0, ls2 = 0, m = 0;
    for (let y = iy0; y <= iy1; y++) for (let x = ix0; x <= ix1; x++) {
      const i = y * w + x;
      const lap = 4 * L[i] - L[i - 1] - L[i + 1] - L[i - w] - L[i + w];
      ls += lap; ls2 += lap * lap; m++;
    }
    const sharpness = m ? ls2 / m - (ls / m) ** 2 : 0;
    if (sharpness < BLUR_VAR) return { ...base, box, sharpness: Math.round(sharpness), state: 'blur', hint: HINTS.blur };
    return { ...base, box, sharpness: Math.round(sharpness), state: 'ok', hint: HINTS.ok };
  }

  // What "사진 찍기" does: the in-app camera; with no getUserMedia, the file input right away (still inside the tap);
  // after a refusal or failure, a separate button, because opening the file input later may be blocked by the browser
  function cameraPlan({ hasGetUserMedia, failed = false }) {
    if (!hasGetUserMedia) return 'file-now';
    return failed ? 'fallback-button' : 'camera';
  }

  globalThis.onsoriAnalyzeFrame = analyzeFrame;
  globalThis.onsoriCameraPlan = cameraPlan;
})();
