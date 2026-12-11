// 1.48: book covers from libraries go through the phone's cover cache (/cover?u=...), so a cover seen once shows at
// once and offline next time. Without the cache (an older app) covers load as before. A cover that cannot be fetched
// still falls back to Kitab's own cover with the title.
const { chromium } = require('playwright'); const fs = require('fs');
const { SOURCES, APP } = require('./helpers');
const ia = JSON.parse(fs.readFileSync(SOURCES + '/sources/internet-archive.json', 'utf8'));
const run = async (b, withCache) => {
  const page = await (await b.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true })).newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  const asked = [];
  await page.route(/\/cover\?u=/, (r) => { asked.push(r.request().url()); const u = decodeURIComponent(r.request().url().split('u=')[1]);
    return /missing/.test(u) ? r.fulfill({ status: 404, body: '' }) : r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="#36a"/></svg>' }); });
  await page.route(/archive\.org\/services\/img/, (r) => { asked.push(r.request().url()); return r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"/>' }); });
  await page.addInitScript(({ ia, withCache }) => { localStorage.clear(); localStorage.setItem('er.repos', '[]');
    localStorage.setItem('er.ext', JSON.stringify({ 'internet-archive': { def: ia, repo: 'x', at: Date.now() } }));
    window.Android = { listBooks() { return '[]'; }, canSpeak() { return false; }, setKeepScreenOn() {}, setBrightness() {}, setVolumeKeys() {}, setFullscreen() {}, setBarColor() {}, stopSpeaking() {}, setSecure() {}, appVersion() { return 0; },
      httpGet(id, url) { const body = /advancedsearch/.test(url) ? JSON.stringify({ response: { numFound: 2, docs: [{ identifier: 'goodytwoshoes00newyiala', title: 'Goody Two-Shoes' }, { identifier: 'missingcover00x', title: 'A book whose cover is gone' }] } }) : '';
        setTimeout(() => App.onHttp({ id, status: body ? 200 : 404, url, body }), 30); } };
    if (withCache) window.Android.canCacheCovers = () => true;
  }, { ia, withCache });
  await page.goto(APP); await page.waitForTimeout(400);
  await page.click('#navbar [data-tab=browse]'); await page.waitForTimeout(200);
  await page.click('[data-btab=sources]'); await page.waitForTimeout(200);
  await page.click('#sourceList [data-src="ext:internet-archive"] .src-text'); await page.waitForTimeout(1500);
  const books = await page.evaluate(() => [...document.querySelectorAll('#feedList .gbook')].map((g) => ({ title: g.querySelector('.cap b').textContent, src: (g.querySelector('.cover img') || {}).getAttribute ? g.querySelector('.cover img').getAttribute('src') : '', drawn: g.querySelector('.cover').classList.contains('noimg') })));
  await page.close();
  return { books, asked, errs };
};
(async () => {
  const b = await chromium.launch();
  const fails = []; const ok = (c, w) => { console.log((c ? 'PASS ' : 'FAIL ') + w); if (!c) fails.push(w); };
  let r = await run(b, true);
  const goody = r.books.find((x) => /Goody/.test(x.title)), gone = r.books.find((x) => /gone/.test(x.title));
  ok(goody && /^\/cover\?u=https%3A%2F%2Farchive\.org%2Fservices%2Fimg%2Fgoodytwoshoes00newyiala$/.test(goody.src), 'on a phone, a cover is asked through the cover cache: ' + (goody && goody.src));
  ok(!r.asked.some((u) => /archive\.org\/services/.test(u)), 'the page never fetches the library\'s picture itself (the phone does, once)');
  ok(gone && gone.drawn, 'a cover the phone cannot fetch: Kitab\'s own cover with the title');
  ok(!r.errs.length, 'no errors ' + r.errs.join('|'));
  r = await run(b, false);
  ok(r.books.some((x) => /^https:\/\/archive\.org\/services\/img\//.test(x.src || '')), 'without the cache (older app), covers load straight from the library as before');
  await b.close(); process.exitCode = fails.length ? 1 : 0;
})();
