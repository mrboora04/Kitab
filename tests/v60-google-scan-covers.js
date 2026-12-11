// 1.47: a book scanned by Google (its archive.org id ends in "goog") has Google's notice page as its first page;
// Kitab draws its own cover with the title instead of showing that white page. Other scans keep their cover.
const { chromium } = require('playwright'); const fs = require('fs');
const { SOURCES, APP } = require('./helpers');
const ia = JSON.parse(fs.readFileSync(SOURCES + '/sources/internet-archive.json', 'utf8'));
(async () => {
  const b = await chromium.launch(); const page = await (await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })).newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.route(/archive\.org\/services\/img/, (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="#a33"/></svg>' }));
  await page.addInitScript((ia) => { localStorage.clear(); localStorage.setItem('er.repos', '[]');
    localStorage.setItem('er.ext', JSON.stringify({ 'internet-archive': { def: ia, repo: 'x', at: Date.now() } }));
    window.Android = { listBooks() { return '[]'; }, canSpeak() { return false; }, setKeepScreenOn() {}, setBrightness() {}, setVolumeKeys() {}, setFullscreen() {}, setBarColor() {}, stopSpeaking() {}, setSecure() {}, appVersion() { return 0; },
      httpGet(id, url) { const body = /advancedsearch/.test(url) ? JSON.stringify({ response: { numFound: 2, docs: [
        { identifier: 'adictionaryinhi00unkngoog', title: 'A dictionary in Hindi and English' },
        { identifier: 'goodytwoshoes00newyiala', title: 'Goody Two-Shoes' }] } }) : '';
        setTimeout(() => App.onHttp({ id, status: body ? 200 : 404, url, body }), 30); } };
  }, ia);
  const fails = []; const ok = (c, w) => { console.log((c ? 'PASS ' : 'FAIL ') + w); if (!c) fails.push(w); };
  await page.goto(APP); await page.waitForTimeout(400);
  await page.click('#navbar [data-tab=browse]'); await page.waitForTimeout(200);
  await page.click('[data-btab=sources]'); await page.waitForTimeout(200);
  await page.click('#sourceList [data-src="ext:internet-archive"] .src-text'); await page.waitForTimeout(1200);
  const books = await page.evaluate(() => [...document.querySelectorAll('#feedList .gbook')].map((g) => ({ title: g.querySelector('.cap b').textContent, img: !!g.querySelector('.cover img'), drawn: g.querySelector('.cover').classList.contains('noimg'), gt: (g.querySelector('.gt') || {}).textContent })));
  const google = books.find((x) => /Hindi/.test(x.title)), other = books.find((x) => /Goody/.test(x.title));
  ok(google && !google.img && google.drawn && /dictionary in Hindi/.test(google.gt), 'a Google scan gets Kitab\'s cover with its title, not Google\'s white notice page');
  ok(other && other.img, 'another scan keeps its own cover');
  await page.screenshot({ path: 'shots/v60-google-covers.png' });
  ok(!errs.length, 'no errors ' + errs.join('|'));
  await b.close(); process.exitCode = fails.length ? 1 : 0;
})();
