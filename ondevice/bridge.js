// On-device bridge, injected by the native shell before the page's own scripts. public/ and api/ stay untouched:
// the page's POST /api/analyze is answered here — photo -> native read -> pipeline -> native model -> assemble().
// The photo and the text never leave the device, and nothing of the paper is kept on window.
globalThis.process = { env: {} }; // api/analyze.js reads process.env when it loads
window.onsoriOnDevice = true;
try { localStorage.setItem('onsori.send', 'agreed'); } catch {} // the consent screen is about sending the photo away: nothing is sent
(() => {
  // The one place that knows the platform. iPhone/Mac: WKScriptMessageHandlerWithReply returns a promise.
  // Galaxy: a WebMessageListener only carries strings, so each call gets an id and its reply is matched back.
  const waiting = new Map();
  let seq = 0;
  if (window.OnsoriNative) {
    window.OnsoriNative.onmessage = (e) => {
      const { id, result, error } = JSON.parse(e.data);
      const w = waiting.get(id);
      if (!w) return;
      waiting.delete(id);
      if (error) w.reject(new Error(error)); else w.resolve(result);
    };
  }
  function native(name, payload) {
    const apple = window.webkit?.messageHandlers?.[name];
    if (apple) return apple.postMessage(payload);
    if (!window.OnsoriNative) return Promise.reject(new Error('no native shell'));
    return new Promise((resolve, reject) => {
      const id = ++seq;
      waiting.set(id, { resolve, reject });
      window.OnsoriNative.postMessage(JSON.stringify({ id, name, payload }));
    });
  }

  const net = window.fetch.bind(window);
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  // A cancel or the page's 55 s timeout answers at once, like a real fetch, even while Vision or the model is still busy
  const orAbort = (work, signal) => (signal ? Promise.race([work, new Promise((_, reject) => {
    const stop = () => reject(new DOMException('aborted', 'AbortError'));
    if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
  })]) : work);
  // absolute URLs: an injected script has no base address for import()
  const brain = () => Promise.all(['/_od/api/analyze.js', '/_od/pipeline.js'].map((p) => import(new URL(p, location.href).href)));
  window.__od = { ms: {} }; // timings only, for the shell's self-check
  let toldRulesOnly = false; // a phone without its model says so with the first reading only, not on every result
  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    if (url.pathname !== '/api/analyze') return net(input, init);
    try {
      const t0 = performance.now();
      const { image } = JSON.parse(init.body);
      const read = await orAbort(native('read', { image }), init.signal); // { lines: [{ text, conf, c: [[x,y]x4] }], tableRows: ["name | value"], ms }
      const [{ assemble, todaySeoul }, { prepare, toX, INSTRUCTIONS }] = await brain();
      const p = prepare(read.lines, todaySeoul(), read.tableRows || []);
      // a refusal or a missing model is not an error: the rules carry on alone
      const ask = () => native('llm', { instructions: INSTRUCTIONS, prompt: p.prompt, props: p.props }).catch((e) => ({ error: String(e) }));
      const llm = p.chars >= 8 ? await orAbort(ask(), init.signal) : null;
      const x = toX(p, llm?.answer ?? null, { twoKey: true });
      window.__od = { ms: { ocr: read.ms, llm: llm?.ms ?? null, total: Math.round(performance.now() - t0) }, model: llm ? (llm.answer ? 'answered' : 'rules-only') : 'skipped' };
      // why: a missing model (not a refusal of one photo) weakens every reading, and the reader should know it once
      const rulesOnly = llm?.error === 'unavailable' && !toldRulesOnly;
      if (rulesOnly) toldRulesOnly = true;
      return json(200, { ...assemble(x, null, todaySeoul()), ...(rulesOnly && { rulesOnly }) });
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      window.__od = { ms: {}, failed: e.name || 'Error' }; // the kind only: a message could carry text of the paper
      return json(502, { error: '서류를 읽지 못했어요. 잠시 후 다시 해 주세요.' });
    }
  };
})();
