// 1.50: from the backend audit. Search: 5 libraries at a time, 2 at most on one website, pinned first, a library that is
// down is not asked, the same search again is answered from memory. A library that answers after Back does not open over
// you. Downloads: Cancel, and a re-download of the same book may replace its own file (any other book never).
const { chromium } = require('playwright'); const fs = require('fs');
const { SOURCES, APP } = require('./helpers');
const ids = ['internet-archive', 'digital-library-india', 'open-library', 'wikisource', 'wikisource-de', 'wikisource-fr', 'wikisource-es', 'wikisource-it', 'wikisource-pt', 'wikisource-ru', 'openstax'];
const ext = Object.fromEntries(ids.map((id) => [id, { def: JSON.parse(fs.readFileSync(SOURCES + '/sources/' + id + '.json', 'utf8')), repo: 'x', at: Date.now() }]));
(async () => {
  const b = await chromium.launch(); const page = await (await b.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true })).newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.addInitScript((ext) => { localStorage.clear(); localStorage.setItem('er.repos', '[]'); localStorage.setItem('er.ext', JSON.stringify(ext));
    localStorage.setItem('er.pins', '["ext:openstax"]');
    window.__log = []; window.__live = 0; window.__max = 0; window.__perHost = {}; window.__maxHost = {}; window.__slow = 0; window.__calls = [];
    window.Android = { listBooks() { return '[]'; }, canSpeak() { return false; }, setKeepScreenOn() {}, setBrightness() {}, setVolumeKeys() {}, setFullscreen() {}, setBarColor() {}, stopSpeaking() {}, setSecure() {}, appVersion() { return 0; },
      downloadBook(...a) { __calls.push(['downloadBook', ...a]); }, cancelDownload(id) { __calls.push(['cancel', id]); setTimeout(() => App.onDownloaded(id, null, 'Cancelled'), 50); },
      httpGet(id, url) {
        const h = new URL(url).host; __log.push(url); __live++; __max = Math.max(__max, __live); __perHost[h] = (__perHost[h] || 0) + 1; __maxHost[h] = Math.max(__maxHost[h] || 0, __perHost[h]);
        let body = JSON.stringify({ count: 1, results: [{ id: 1, title: 'history book', authors: [], formats: {} }], response: { numFound: 1, docs: [{ identifier: 'h1', title: 'history book' }] }, numFound: 1, docs: [{ key: '/works/OL1W', title: 'history book' }], query: { searchinfo: { totalhits: 1 }, search: [{ pageid: 1, title: 'A history book' }] }, items: [{ id: 1, title: 'History book' }], meta: { total_count: 1 } });
        setTimeout(() => { __live--; __perHost[h]--; App.onHttp({ id, status: 200, url, body }); }, __slow || 250);
      } };
  }, ext);
  const fails = []; const ok = (c, w) => { console.log((c ? 'PASS ' : 'FAIL ') + w); if (!c) fails.push(w); };
  await page.goto(APP); await page.waitForTimeout(500);
  await page.addStyleTag({ content: '#toast{opacity:0!important}' });
  await page.evaluate(() => { Sources.repos = [{ url: 'x' }]; Sources.indexes = { x: { sources: [], status: { checkedAt: new Date().toISOString(), sources: { 'wikisource-ru': { working: false } } } } }; Browse.setLangs([]); });
  await page.click('#navbar [data-tab=browse]'); await page.waitForTimeout(300);
  await page.evaluate(() => { __log.length = 0; __max = 0; __maxHost = {}; });
  await page.fill('#globalQuery', 'history'); await page.keyboard.press('Enter'); await page.waitForTimeout(4000);
  const s = await page.evaluate(() => ({ n: __log.length, max: __max, archive: __maxHost['archive.org'] || 0, first: __log[0], ru: __log.some((u) => /ru\.wikisource/.test(u)),
    ruRow: ([...document.querySelectorAll('.sgroup')].find((g) => /Русский/.test(g.textContent)) || {}).textContent || '' }));
  ok(s.n >= 10 && s.max <= 5, `${s.n} libraries searched, never more than 5 at once (most at once: ${s.max})`);
  ok(s.archive <= 2, `at most 2 at once on archive.org, which several libraries share (${s.archive})`);
  ok(/openstax/.test(s.first || ''), 'a pinned library is asked first: ' + (s.first || '').slice(0, 50));
  ok(!s.ru && /Not working right now/.test(s.ruRow), 'a library the daily check marks as down is not asked; its row says so');
  await page.evaluate(() => { Browse.back(); __log.length = 0; });
  await page.fill('#globalQuery', 'history'); await page.keyboard.press('Enter'); await page.waitForTimeout(800);
  ok(await page.evaluate(() => __log.length === 0), 'the same search again within minutes asks no library (answered from memory)');
  // a slow library: Back before it answers, and it does not open over you
  await page.evaluate(() => { Browse.back(); Browse.back(); __slow = 1500; });
  await page.click('[data-btab=sources]'); await page.waitForTimeout(200);
  await page.click('#sourceList [data-src="ext:openstax"] .src-text'); await page.waitForTimeout(200);
  await page.evaluate(() => Browse.back()); await page.waitForTimeout(2500);
  ok(await page.isVisible('#sourceList') && !(await page.isVisible('#feedView')), 'Back while a slow library loads: it does not open over you when it answers');
  // downloads: Cancel; replacing only its own file
  await page.evaluate(() => { __slow = 0; Browse.saved['openstax:7'] = 'Biology.pdf'; Browse.showBook({ id: 'openstax:7', title: 'Biology', authors: [], formats: [{ format: 'PDF', url: 'https://assets.openstax.org/b.pdf' }], _src: Sources.asCatalog(Sources.installed.openstax.def) }); });
  await page.waitForSelector('#bookSheet.open');
  await page.evaluate(() => { const b = document.querySelector('#sheetBody [data-dl]'); b.click(); });
  await page.waitForTimeout(200);
  const call = await page.evaluate(() => __calls.find((c) => c[0] === 'downloadBook'));
  ok(call && call[6] === 'Biology.pdf', 'a re-download says which file is this same book\'s (only that one may be replaced)');
  ok(await page.isVisible('#dlCancel'), 'a download in progress has a Cancel button');
  await page.click('#dlCancel'); await page.waitForTimeout(300);
  ok(await page.evaluate(() => __calls.some((c) => c[0] === 'cancel')) && !(await page.isVisible('#dlCancel')) && !Object.keys(await page.evaluate(() => Browse.downloads)).length, 'Cancel stops it, and the book page is back to its buttons');
  ok(!errs.length, 'no errors ' + errs.join('|'));
  await b.close(); process.exitCode = fails.length ? 1 : 0;
})();
