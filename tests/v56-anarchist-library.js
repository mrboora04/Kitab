// The Anarchist Library from the store: opens on its lists, small pages fill up, each book has its EPUB.
const { SOURCES, APP } = require('./helpers');
const { chromium } = require('playwright'); const fs = require('fs');
const def = JSON.parse(fs.readFileSync(SOURCES + '/sources/anarchist-library.json', 'utf8'));
const page1 = fs.readFileSync(__dirname + '/fixtures/anarchist-new.xml', 'utf8');
(async () => {
  const b = await chromium.launch(); const page = await (await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })).newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.addInitScript(({ def, page1 }) => { localStorage.clear(); localStorage.setItem('er.repos', '[]');
    localStorage.setItem('er.ext', JSON.stringify({ 'anarchist-library': { def, repo: 'x', at: Date.now() } }));
    window.__asked = [];
    window.Android = { listBooks() { return '[]'; }, canSpeak() { return false; }, setKeepScreenOn() {}, setBrightness() {}, setVolumeKeys() {}, setFullscreen() {}, setBarColor() {}, stopSpeaking() {}, setSecure() {}, appVersion() { return 0; },
      httpGet(id, url) { __asked.push(url); const n = (/\/new\/(\d+)/.exec(url) || [, '1'])[1];
        setTimeout(() => App.onHttp({ id, status: 200, url, body: page1.replace(/<id>/g, '<id>p' + n + '-').replace(/<title>(?!The Anarchist)/g, '<title>p' + n + ' ') }), 30); } };
  }, { def, page1 });
  const fails = []; const ok = (c, w) => { console.log((c ? 'PASS ' : 'FAIL ') + w); if (!c) fails.push(w); };
  await page.goto(APP); await page.waitForTimeout(400);
  await page.click('#navbar [data-tab=browse]'); await page.waitForTimeout(300);
  await page.click('[data-btab=sources]'); await page.waitForTimeout(200);
  await page.click('#sourceList [data-src="ext:anarchist-library"] .src-text'); await page.waitForTimeout(1500);
  const tabs = await page.evaluate(() => [...document.querySelectorAll('#feedTabs .chip, #feedTabs button')].map((x) => x.textContent.trim()));
  ok(tabs.slice(0, 3).join() === 'New,A–Z,History', 'opens on its lists: ' + tabs.join(', '));
  const n = await page.evaluate(() => document.querySelectorAll('#feedList .gbook').length);
  ok(n >= 8, 'five books a page: the next pages come at once (' + n + ' books)');
  const f = await page.evaluate(() => Browse.stack[Browse.stack.length - 1].feed.entries[0].formats.map((x) => x.format + ' ' + x.url));
  ok(/^EPUB https:\/\/theanarchistlibrary\.org\/library\/.+\.epub$/.test(f[0] || ''), 'each book has its EPUB: ' + f[0]);
  ok(!errs.length, 'no errors ' + errs.join('|'));
  await b.close(); process.exitCode = fails.length ? 1 : 0;
})();
