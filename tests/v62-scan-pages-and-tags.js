// 1.49: Google scans: no junk tags, a readable line instead of the upload note, Read now opens after Google's notice page;
// a page picture that fails is asked again (twice), then offers Try again.
const { chromium } = require('playwright'); const fs = require('fs');
const { SOURCES, APP } = require('./helpers');
const ia = JSON.parse(fs.readFileSync(SOURCES + '/sources/internet-archive.json', 'utf8'));
const N = 6;
const manifest = (id) => JSON.stringify({ items: Array.from({ length: N }, (_, i) => ({ width: 1000, height: 1500, label: { none: [String(i + 1)] },
  items: [{ items: [{ body: { id: `https://iiif.archive.org/image/iiif/3/${id}%2Fp${i + 1}.jp2/full/max/0/default.jpg`, service: [{ id: `https://iiif.archive.org/image/iiif/3/${id}%2Fp${i + 1}.jp2` }] } }] }] })) });
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 412, height: 900 }, isMobile: true, hasTouch: true }); const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  const tries = {}; let failP3Always = false;
  await ctx.route(/archive\.org/, (r) => {
    const u = r.request().url(); const m = /%2Fp(\d+)\.jp2\/full/.exec(u) || /\/page\/n(\d+)_/.exec(u);
    if (m) { const k = m[1]; tries[k] = (tries[k] || 0) + 1;
      if (k === '2' && tries[k] <= 2) return r.fulfill({ status: 503, body: '' });          // page 2 fails twice, then loads
      if (k === '5' && failP3Always) return r.fulfill({ status: 503, body: '' }); }
    return r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1500"><rect width="1000" height="1500" fill="#eed"/></svg>' });
  });
  await page.addInitScript(({ ia, man }) => { localStorage.clear(); localStorage.setItem('er.repos', '[]');
    localStorage.setItem('er.ext', JSON.stringify({ 'internet-archive': { def: ia, repo: 'x', at: Date.now() } }));
    window.Android = { listBooks() { return '[]'; }, canSpeak() { return false; }, setKeepScreenOn() {}, setBrightness() {}, setVolumeKeys() {}, setFullscreen() {}, setBarColor() {}, stopSpeaking() {}, setSecure() {}, appVersion() { return 0; },
      httpGet(id, url) { let body = '';
        if (/advancedsearch/.test(url)) body = JSON.stringify({ response: { numFound: 2, docs: [
          { identifier: 'aromanizeddict00goog', title: 'A Romanized Dictionary in English and Hindustani', subject: ['men', 'qism', 'kam', 'karne'] },
          { identifier: 'goodytwoshoes00newyiala', title: 'Goody Two-Shoes', subject: ['Orphans', 'Education'] }] } });
        else if (/metadata\/aromanizeddict00goog/.test(url)) body = JSON.stringify({ metadata: { description: 'Book digitized by Google from the library of the University of Michigan and uploaded to the Internet Archive by user tpb.' }, files: [{ name: 'x.pdf', format: 'Text PDF', size: '1000' }] });
        else if (/manifest\.json/.test(url)) body = man;
        setTimeout(() => App.onHttp({ id, status: body ? 200 : 404, url, body }), 30); } };
  }, { ia, man: manifest('aromanizeddict00goog') });
  const fails = []; const ok = (c, w) => { console.log((c ? 'PASS ' : 'FAIL ') + w); if (!c) fails.push(w); };
  await page.goto(APP); await page.waitForTimeout(400);
  await page.addStyleTag({ content: '#toast{opacity:0!important}' });
  await page.click('#navbar [data-tab=browse]'); await page.waitForTimeout(200);
  await page.click('[data-btab=sources]'); await page.waitForTimeout(200);
  await page.click('#sourceList [data-src="ext:internet-archive"] .src-text'); await page.waitForTimeout(1200);
  const tags = await page.evaluate(() => Object.fromEntries(Browse.stack[Browse.stack.length - 1].feed.entries.map((e) => [e.title.slice(0, 12), e.tags])));
  ok(tags['A Romanized '].length === 0, 'a Google scan has no junk tags (men, qism, kam...)');
  ok(tags['Goody Two-Sh'].join() === 'Orphans,Education', 'another scan keeps its subjects as tags');
  await page.click('#feedList .gbook'); await page.waitForSelector('#bookSheet.open'); await page.waitForTimeout(1200);
  const sum = await page.textContent('#sheetBody');
  ok(/Scanned by Google from the library of the University of Michigan\./.test(sum) && !/tpb|uploaded/.test(sum), 'its description is one readable line, not the upload note');
  // Read now: opens on page 2, past Google's notice; page 2 fails twice, then loads by itself
  await page.click('#readOnline'); await page.waitForTimeout(7500);
  const r = await page.evaluate(() => ({ n: App.reader.n, loaded: !!document.querySelector('.so-page.loaded'), label: App.reader.location().label }));
  ok(r.n === 2, 'Read now opens on page 2, after Google\'s notice page: ' + r.label);
  ok(r.loaded && tries['2'] === 3, `a page that fails is asked again and loads (asked ${tries['2']} times)`);
  // a page that keeps failing: Try again
  failP3Always = true;
  await page.evaluate(() => App.reader.goTo({ page: 5 })); await page.waitForTimeout(7000);   // page 5: not loaded ahead yet
  ok(await page.isVisible('.so-page .so-retry'), 'a page that keeps failing offers Try again');
  failP3Always = false;
  await page.click('.so-page .so-retry'); await page.waitForTimeout(800);
  ok(await page.evaluate(() => !!document.querySelector('.so-page.loaded')), 'Try again loads it');
  ok(!errs.length, 'no errors ' + errs.join('|'));
  await b.close(); process.exitCode = fails.length ? 1 : 0;
})();
