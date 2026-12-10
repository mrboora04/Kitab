// 1.41: OPDS covers use the full picture (not the blurry thumbnail); a site's "no cover" picture is replaced by Kitab's
const { SOURCES, APP } = require('./helpers');
// printed-looking cover; a book already in the list is not added again by Load more.
const { chromium } = require('playwright'); const fs = require('fs');
const feed = fs.readFileSync(__dirname + '/fixtures/unglue-new.xml', 'utf8');
(async () => {
  const b = await chromium.launch(); const page = await (await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })).newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.addInitScript((feed) => { localStorage.clear(); localStorage.setItem('er.repos', '[]');
    localStorage.setItem('er.sources', JSON.stringify([{ id: 'unglue', name: 'Unglue.it', url: 'https://unglue.it/api/opds/creative_commons/?order_by=newest', icon: '📗' }]));
    window.Android = { listBooks() { return '[]'; }, canSpeak() { return false; }, setKeepScreenOn() {}, setBrightness() {}, setVolumeKeys() {}, setFullscreen() {}, setBarColor() {}, stopSpeaking() {}, setSecure() {}, appVersion() { return 0; },
      httpGet(id, url) { setTimeout(() => App.onHttp({ id, status: 200, url, body: feed }), 30); } };   // every page answers the same books: all repeats
  }, feed);
  const fails = []; const ok = (c, w) => { console.log((c ? 'PASS ' : 'FAIL ') + w); if (!c) fails.push(w); };
  await page.goto(APP); await page.waitForTimeout(400);
  await page.click('#navbar [data-tab=browse]'); await page.waitForTimeout(300);
  await page.click('[data-btab=sources]'); await page.waitForTimeout(200);
  await page.click('#sourceList [data-src="unglue"]'); await page.waitForTimeout(1500);
  const v = await page.evaluate(() => { const es = Browse.stack[Browse.stack.length - 1].feed.entries; return { n: es.length, covers: es.map((e) => e.cover), titles: es.map((e) => e.title) }; });
  ok(v.covers.filter((c) => /files\.unglue\.it/.test(c)).length > 0 && !v.covers.some((c) => /thumb/.test(c)), 'covers are the full pictures, not thumbnails');
  ok(!v.covers.some((c) => /generic_cover/.test(c)), 'Unglue.it\'s "no cover" picture is not used (Kitab draws a cover with the title)');
  ok(new Set(v.titles).size === v.titles.length, `no book twice, though every page repeats them (${v.n} books)`);
  const before = v.n;
  await page.evaluate(() => Browse.more(Browse.stack[Browse.stack.length - 1])); await page.waitForTimeout(800);
  const after = await page.evaluate(() => document.querySelectorAll('#feedList .gbook').length);
  ok(after === before, 'Load more adds no repeats');
  ok(!errs.length, 'no errors ' + errs.join('|'));
  await b.close(); process.exitCode = fails.length ? 1 : 0;
})();
