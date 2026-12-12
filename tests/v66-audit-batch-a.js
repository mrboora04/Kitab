// 1.53: from the audit. Wikisource descriptions without the page number and repeated header; toasts read aloud;
// selected buttons say so to TalkBack; search boxes have names; a Hindi title is marked Hindi; accent colours pass
// WCAG AA (4.5:1) in the light themes; buttons are big enough to tap.
const { chromium } = require('playwright'); const fs = require('fs');
const { SOURCES, APP } = require('./helpers');
const ws = JSON.parse(fs.readFileSync(SOURCES + '/sources/wikisource.json', 'utf8'));
(async () => {
  const b = await chromium.launch(); const page = await (await b.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true })).newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.addInitScript(() => {
    localStorage.clear(); localStorage.setItem('er.repos', '[]');
    window.Android = { listBooks() { return '[]'; }, canSpeak() { return false; }, setKeepScreenOn() {}, setBrightness() {}, setVolumeKeys() {}, setFullscreen() {}, setBarColor() {}, stopSpeaking() {}, setSecure() {}, appVersion() { return 0; },
      httpGet(id, url) { setTimeout(() => App.onHttp({ id, status: 404, url, body: '' }), 20); } };
  });
  const fails = []; const ok = (c, w) => { console.log((c ? 'PASS ' : 'FAIL ') + w); if (!c) fails.push(w); };
  await page.goto(APP); await page.waitForTimeout(400);

  // Wikisource: the snippet up to the page number, not the header repeated after it
  const snippet = '<span class="searchmatch">Mardi</span>: and a Voyage Thither (1849) by Herman Melville 180234Mardi: and a Voyage Thither1849Herman Melville <span class="searchmatch">MARDI</span>: AND A VOYAGE THITHER';
  const e = await page.evaluate(({ def, snippet }) => Sources.jsonEntry(def, def.search.map, { pageid: 180234, title: 'Mardi', snippet }), { def: ws, snippet });
  ok(e.summary === 'Mardi: and a Voyage Thither (1849) by Herman Melville', 'Wikisource description is clean: ' + JSON.stringify(e.summary));
  const e2 = await page.evaluate(({ def }) => Sources.jsonEntry(def, def.search.map, { pageid: 7768, title: 'Typee', snippet: 'In a prefatory note to Mardi (1849), Melville declares' }), { def: ws });
  ok(/prefatory note/.test(e2.summary), 'a snippet without the page number is kept whole');

  // TalkBack
  ok(await page.getAttribute('#toast', 'role') === 'status' && await page.getAttribute('#toast', 'aria-live') === 'polite', 'toasts are read aloud (role=status)');
  ok(await page.evaluate(() => ['libQuery', 'globalQuery', 'feedQuery', 'dlgPass'].every((i) => document.getElementById(i).getAttribute('aria-label'))), 'every search box and the password box has a name');
  ok(await page.evaluate(() => { const on = document.querySelector('.seg[data-setting=flow] button.on'); const off = document.querySelector('.seg[data-setting=flow] button:not(.on)'); return on.getAttribute('aria-pressed') === 'true' && off.getAttribute('aria-pressed') === 'false'; }), 'the selected option says it is selected (aria-pressed), not only by colour');
  ok(await page.evaluate(() => document.querySelector('#themeSwatches button.on').getAttribute('aria-pressed') === 'true'), 'and the selected theme');
  const hi = await page.evaluate(() => { const d = document.createElement('div'); d.innerHTML = Browse.rowHtml({ title: 'गोदान', authors: ['प्रेमचंद'], formats: [], _src: { def: { lang: 'hi' } } }, 0); return d.firstElementChild.getAttribute('lang'); });
  ok(hi === 'hi', 'a Hindi book is marked lang="hi" so TalkBack reads it in Hindi');

  // accent contrast in the light themes (text in the accent colour, and white text on an accent button)
  const bad = await page.evaluate(() => {
    const lum = (c) => { const [r, g, bb] = c.match(/\d+/g).slice(0, 3).map((x) => { x = x / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * bb; };
    const cr = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const probe = document.createElement('div'); document.body.appendChild(probe);
    const col = (v) => { probe.style.color = `var(${v})`; return getComputedStyle(probe).color; };
    const out = [];
    for (const theme of ['paper', 'sepia', 'mint']) for (const accent of ['ember', 'ocean', 'forest', 'grape', 'rose', 'sunny']) {
      document.body.dataset.theme = theme; document.body.dataset.accent = accent;
      const a = col('--accent'), fg = col('--accent-fg');
      for (const bg of ['--bg', '--panel']) { const r = cr(a, col(bg)); if (r < 4.5) out.push(`${theme}/${accent} on ${bg} ${r.toFixed(2)}`); }
      const r = cr(fg, a); if (r < 4.5) out.push(`${theme}/${accent} button text ${r.toFixed(2)}`);
    }
    probe.remove(); return out;
  });
  ok(!bad.length, 'accent colours pass 4.5:1 in paper, sepia and mint ' + bad.join(', '));
  await page.evaluate(() => App.applySettings());

  // tap areas
  await page.click('#navbar [data-tab=more]'); await page.waitForTimeout(300);
  const sizes = await page.evaluate(() => {
    const seg = document.querySelector('#pane-more .seg[data-setting=ui] button').getBoundingClientRect().height;
    const sw = document.querySelector('#themeSwatches2 button'); sw.scrollIntoView({ block: 'center' }); const r = sw.getBoundingClientRect();
    const edge = document.elementFromPoint(r.left + r.width / 2, r.bottom + 4);
    return { seg, swatchEdge: edge === sw };
  });
  ok(sizes.seg >= 42, 'option buttons are at least 42px tall: ' + sizes.seg);
  ok(sizes.swatchEdge, 'a theme swatch also answers a tap just outside its circle');

  ok(!errs.length, 'no errors ' + errs.join('|'));
  await b.close(); process.exitCode = fails.length ? 1 : 0;
})();
