// ondevice/bridge.js on the Galaxy path: OnsoriNative carries strings only, so every reply is matched to its call by id.
// The bridge runs in a vm with a fake OnsoriNative; the brain and assemble() are the real files. Run: node test/bridge.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const here = new URL('.', import.meta.url);
const lines = JSON.parse(readFileSync(new URL('../ondevice/fixtures/electric_lines.json', here))); // the 전기요금 sample, as Vision read it
const files = { '/_od/api/analyze.js': '../api/analyze.js', '/_od/pipeline.js': '../ondevice/pipeline.js' };
const posted = [], stored = {};
const reply = (o) => setTimeout(() => page.OnsoriNative.onmessage({ data: JSON.stringify(o) }), 0);
const page = vm.createContext({
  URL, Response, DOMException, performance, setTimeout,
  location: { href: 'https://appassets.androidplatform.net/' },
  localStorage: { setItem: (k, v) => { stored[k] = v; } },
  fetch: async () => new Response('network'),
  OnsoriNative: {
    postMessage(s) {
      const m = JSON.parse(s);
      posted.push(m);
      if (m.name === 'llm') return reply({ id: m.id, error: 'unavailable' }); // no model: the rules read alone
      reply({ id: m.id + 100, result: { lines: [], tableRows: [], ms: 0 } }); // a stray answer to some other call comes first
      reply({ id: m.id, result: { lines, tableRows: [], ms: 1 } });
    },
  },
});
page.window = page;
new vm.Script(readFileSync(new URL('../ondevice/bridge.js', here), 'utf8'), {
  importModuleDynamically: (spec) => import(new URL(files[new URL(spec).pathname], here).href),
}).runInContext(page);

assert.equal(page.onsoriOnDevice, true);
assert.equal(stored['onsori.send'], 'agreed', 'the send-consent screen is skipped: nothing is sent');
assert.equal(await (await page.fetch('/samples/x.png')).text(), 'network', 'other requests pass through untouched');

const r = await page.fetch('/api/analyze', { method: 'POST', body: JSON.stringify({ image: 'AAAA', media_type: 'image/jpeg' }) });
assert.equal(r.status, 200);
const out = await r.json();
assert.deepEqual(posted.map((m) => [m.name, typeof m.id]), [['read', 'number'], ['llm', 'number']]);
assert.equal(posted[0].payload.image, 'AAAA');
// the stray empty answer was ignored: the bill was read from the answer with the right id
assert.deepEqual([out.amount.value, out.due.date, out.phone], [58320, '2027-03-10', '1600-0000']);
assert.equal(page.__od.model, 'rules-only');
assert.ok(!JSON.stringify(page.__od).includes('58'), 'nothing of the paper is kept on window');

// A cancel answers at once, even though the native read never replies: the page's 55 s timeout gets its error screen
page.OnsoriNative.postMessage = () => {};
const stop = new AbortController();
const cancelled = page.fetch('/api/analyze', { method: 'POST', body: JSON.stringify({ image: 'AAAA' }), signal: stop.signal });
setTimeout(() => stop.abort(), 10);
const late = setTimeout(() => assert.fail('the cancel waited for the native read'), 1000);
await assert.rejects(cancelled, { name: 'AbortError' });
clearTimeout(late);
console.log('bridge checks passed');
