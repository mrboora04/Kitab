// 1.42: Unglue.it from the store: opens on its own lists along the top (Popular, New, Fiction...), and can be searched.
const { SOURCES, APP } = require('./helpers');
const { chromium } = require('playwright'); const fs = require('fs');
const def = JSON.parse(fs.readFileSync(SOURCES + '/sources/unglue-it.json', 'utf8'));
const feed = fs.readFileSync(__dirname + '/fixtures/unglue-new.xml', 'utf8');
(async () => {
  const b = await chromium.launch(); const page = await (await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })).newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.addInitScript(({ def, feed }) => { localStorage.clear(); localStorage.setItem('er.repos', '[]');
    localStorage.setItem('er.ext', JSON.stringify({ 'unglue-it': { def, repo: 'x', at: Date.now() } }));
    window.__asked = [];
    window.Android = { listBooks() { return '[]'; }, canSpeak() { return false; }, setKeepScreenOn() {}, setBrightness() {}, setVolumeKeys() {}, setFullscreen() {}, setBarColor() {}, stopSpeaking() {}, setSecure() {}, appVersion() { return 0; },
      httpGet(id, url) { __asked.push(url); const u = new URL(url); setTimeout(() => App.onHttp({ id, status: u.host === 'unglue.it' ? 200 : 404, url, body: u.host === 'unglue.it' ? feed.replace(/<id>/g, '<id>' + encodeURIComponent(url)) : '' }), 30); } };
  }, { def, feed });
  const fails = []; const ok = (c, w) => { console.log((c ? 'PASS ' : 'FAIL ') + w); if (!c) fails.push(w); };
  await page.goto(APP); await page.waitForTimeout(400);
  await page.click('#navbar [data-tab=browse]'); await page.waitForTimeout(300);
  await page.click('[data-btab=sources]'); await page.waitForTimeout(200);
  await page.click('#sourceList [data-src="ext:unglue-it"]'); await page.waitForTimeout(1500);
  const tabs = await page.evaluate(() => [...document.querySelectorAll('#feedTabs button, #feedTabs .chip')].map((x) => x.textContent.trim()));
  ok(tabs.slice(0, 4).join() === 'Popular,New,Fiction,Children', 'it opens on its own lists along the top: ' + tabs.join(', '));
  ok((await page.$$('#feedList .gbook')).length >= 8 && !(await page.$('#feedList .nav.tile')), 'Popular shows books straight away, no tiles');
  await page.screenshot({ path: 'shots/v54-unglue.png' });
  await page.evaluate(() => Browse.switchTab(2)); await page.waitForTimeout(800);
  ok(await page.evaluate(() => __asked.some((u) => /kw\.Fiction/.test(u))), 'Fiction asks Unglue.it for fiction');
  await page.fill('#feedQuery', 'frankenstein'); await page.keyboard.press('Enter'); await page.waitForTimeout(800);
  ok(await page.evaluate(() => __asked.some((u) => /api\/opds\/search\/\?q=frankenstein/.test(u))), 'searching it asks Unglue.it\'s search');
  ok(!errs.length, 'no errors ' + errs.join('|'));
  await b.close(); process.exitCode = fails.length ? 1 : 0;
})();
