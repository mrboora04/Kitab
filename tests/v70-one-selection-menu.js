// 1.54: one menu over selected words: the colours, then Look up, Note, Copy and Share (the phone's own menu is kept away
// in MainActivity). It sits above the words. Share hands the words and the book's title to the phone's share sheet.
const { chromium } = require('playwright');
const { APP } = require('./helpers');
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true }); const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await ctx.route(/\/books\//, (r) => r.fulfill({ status: 200, contentType: 'text/plain', body: Array.from({ length: 40 }, (_, i) => 'Paragraph ' + i + ' of a plain story about knowledge, long enough to fill a line or two of the reader.').join('\n\n') }));
  await page.addInitScript(() => {
    localStorage.clear(); localStorage.setItem('er.repos', '[]'); localStorage.setItem('er.seenHelp', 'true');
    window.shared = [];
    window.Android = { listBooks() { return JSON.stringify([{ name: 'Story.txt', size: 1, added: 1 }]); }, canSpeak() { return false; }, setKeepScreenOn() {}, setBrightness() {}, setVolumeKeys() {}, setFullscreen() {}, setBarColor() {}, stopSpeaking() {}, setSecure() {}, appVersion() { return 0; },
      shareText(t) { window.shared.push(t); }, httpGet(id, url) { setTimeout(() => App.onHttp({ id, status: 404, url, body: '' }), 20); } };
  });
  const fails = []; const ok = (c, w) => { console.log((c ? 'PASS ' : 'FAIL ') + w); if (!c) fails.push(w); };
  await page.goto(APP); await page.waitForTimeout(400);
  await page.addStyleTag({ content: '#toast{opacity:0!important}' });
  await page.evaluate(() => App.openBook('Story.txt')); await page.waitForTimeout(900);

  // select a few words in the middle of the screen
  await page.evaluate(() => {
    const p = [...document.querySelectorAll('#stage .tv p')][6];
    const t = p.firstChild, r = document.createRange();
    r.setStart(t, 0); r.setEnd(t, 12);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  });
  await page.waitForTimeout(700);
  ok(await page.isVisible('#hlBar'), 'selecting words opens the menu');
  const acts = await page.$$eval('#hlBar .acts button', (bs) => bs.filter((x) => getComputedStyle(x).display !== 'none').map((x) => x.textContent));
  ok(acts.join(',') === 'Look up,Note,Copy,Share', `one row of actions: ${acts.join(', ')}`);
  ok(await page.$$eval('#hlBar .c', (bs) => bs.length) === 5, 'and the four colours and underline');
  const pos = await page.evaluate(() => { const bar = $('#hlBar').getBoundingClientRect(), sel = getSelection().getRangeAt(0).getBoundingClientRect(); return [bar.bottom, sel.top]; });
  ok(pos[0] <= pos[1], `it sits above the selected words (${Math.round(pos[0])} ≤ ${Math.round(pos[1])})`);
  await page.screenshot({ path: 'shots/v70-menu.png' });
  await page.click('#hlBar [data-a=share]'); await page.waitForTimeout(200);
  const shared = await page.evaluate(() => window.shared);
  ok(shared.length === 1 && /Paragraph 6/.test(shared[0]) && /Story/.test(shared[0]), `Share sends the words and the title (${shared[0]})`);
  ok(!(await page.isVisible('#hlBar')), 'and closes the menu');

  ok(!errs.length, 'no errors ' + errs.join('|'));
  await b.close(); process.exitCode = fails.length ? 1 : 0;
})();
