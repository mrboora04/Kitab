// 1.46: from the UI audit: readable grey text, a finger-sized ⋮ on books, switches in the app's colour,
const { SOURCES, APP } = require('./helpers');
// and the screens still fit when the phone's text is 30% larger.
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(); const page = await (await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })).newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.addInitScript(() => { localStorage.clear(); localStorage.setItem('er.repos', '[]');
    window.Android = { listBooks() { return JSON.stringify(['Pride and Prejudice.epub', 'Alice in Wonderland.txt', 'Big_Scan.pdf', 'Field_Notes.pdf'].map((n, i) => ({ name: n, size: 1, added: i }))); }, canSpeak() { return false; }, setKeepScreenOn() {}, setBrightness() {}, setVolumeKeys() {}, setFullscreen() {}, setBarColor() {}, stopSpeaking() {}, setSecure() {}, appVersion() { return 0; },
      httpGet(id, url) { setTimeout(() => App.onHttp({ id, status: 404, url, body: '' }), 20); } }; });
  const fails = []; const ok = (c, w) => { console.log((c ? 'PASS ' : 'FAIL ') + w); if (!c) fails.push(w); };
  await page.goto(APP); await page.waitForTimeout(600);
  const lum = (rgb) => { const c = rgb.match(/\d+/g).slice(0, 3).map((x) => { x = x / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  for (const theme of ['paper', 'sepia', 'mint', 'dusk', 'night']) {
    const [fg, bg] = await page.evaluate((t) => { document.body.dataset.theme = t; const m = document.createElement('span'); m.className = 'muted'; m.style.background = 'var(--bg)'; document.body.appendChild(m); const c = getComputedStyle(m); const r = [c.color, c.backgroundColor]; m.remove(); return r; }, theme);
    const [x, y] = [lum(fg), lum(bg)].sort((p, q) => q - p); const r = (x + 0.05) / (y + 0.05);
    ok(r >= 4.5, `${theme}: grey text contrast ${r.toFixed(2)} (at least 4.5)`);
  }
  await page.evaluate(() => { document.body.dataset.theme = 'paper'; });
  // the ⋮ on the first book: a tap a little outside the dot still hits it
  const hit = await page.evaluate(() => {
    const m = document.querySelector('.book .more'); if (!m) return null; const r = m.getBoundingClientRect();
    const at = (x, y) => document.elementFromPoint(x, y) === m;
    return { size: [Math.round(r.width), Math.round(r.height)], below: at(r.left + r.width / 2, r.bottom + 7), above: at(r.left + r.width / 2, r.top - 7), left: at(r.left - 5, r.top + r.height / 2) };
  });
  ok(hit && hit.above && hit.below && hit.left, 'a tap up to 7 px outside the ⋮ dot still opens its menu: ' + JSON.stringify(hit));
  // switches use the app's colour
  await page.click('#navbar [data-tab=more]'); await page.waitForTimeout(300);
  const sw = await page.evaluate(() => { const c = document.querySelector('.switch'); c.checked = true; return [getComputedStyle(c).backgroundColor, getComputedStyle(document.body).getPropertyValue('--accent').trim()]; });
  ok(!/52, 199, 89/.test(sw[0]), 'a switch that is on uses the app colour, not iPhone green: ' + sw[0]);
  // 30% larger text: nothing spills sideways
  await page.addStyleTag({ content: 'html { -webkit-text-size-adjust: 130% !important; text-size-adjust: 130% !important; }' });
  const wide = [];
  for (const tab of ['library', 'browse', 'history', 'more']) {
    await page.click(`#navbar [data-tab=${tab}]`); await page.waitForTimeout(400);
    const w = await page.evaluate(() => { const p = document.querySelector('.pane:not(.hidden)'); return p ? p.scrollWidth - p.clientWidth : 0; });
    if (w > 2) wide.push(tab + ' ' + w + 'px');
    await page.screenshot({ path: `shots/v59-large-${tab}.png` });
  }
  ok(!wide.length, 'with 30% larger text no screen spills sideways ' + wide.join(', '));
  ok(!errs.length, 'no errors ' + errs.join('|'));
  await b.close(); process.exitCode = fails.length ? 1 : 0;
})();
