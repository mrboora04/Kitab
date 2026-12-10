// LibreTexts and punctum books (lists the store builds) and Wellcome Collection (its API; needs "pick the location of a kind").
const { SOURCES, APP } = require('./helpers');
const { chromium } = require('playwright'); const fs = require('fs');
const S = SOURCES + '/';
const ids = ['libretexts', 'punctum-books', 'wellcome-collection'];
const ext = Object.fromEntries(ids.map((id) => [id, { def: JSON.parse(fs.readFileSync(S + 'sources/' + id + '.json', 'utf8')), repo: 'x', at: Date.now() }]));
const cats = { libretexts: fs.readFileSync(S + 'catalogs/libretexts.json', 'utf8'), 'punctum-books': fs.readFileSync(S + 'catalogs/punctum-books.json', 'utf8') };
const wellcome = JSON.stringify({ totalResults: 2, results: [
  { id: 'abc123', title: 'Herbal facts and thoughts', thumbnail: { url: 'https://iiif.wellcomecollection.org/thumbs/b33456252_0003.jp2/full/!200,200/0/default.jpg' }, contributors: [{ agent: { label: 'Arnold Klebs' } }],
    subjects: [{ label: 'Botany' }], identifiers: [{ identifierType: { id: 'sierra-identifier' }, value: '3345625' }, { identifierType: { id: 'sierra-system-number' }, value: 'b33456252' }],
    items: [{ locations: [{ locationType: { id: 'closed-stores' } }, { locationType: { id: 'iiif-presentation' }, url: 'https://iiif.wellcomecollection.org/presentation/v2/b33456252' }] }] }] });
(async () => {
  const b = await chromium.launch(); const page = await (await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })).newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.route(/libretexts\.org|archive\.org|wellcomecollection\.org/, (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"/>' }));
  await page.addInitScript(({ ext, cats, wellcome }) => { localStorage.clear(); localStorage.setItem('er.repos', '[]'); localStorage.setItem('er.ext', JSON.stringify(ext));
    window.__asked = [];
    window.Android = { listBooks() { return '[]'; }, canSpeak() { return false; }, setKeepScreenOn() {}, setBrightness() {}, setVolumeKeys() {}, setFullscreen() {}, setBarColor() {}, stopSpeaking() {}, setSecure() {}, appVersion() { return 0; },
      httpGet(id, url) { __asked.push(url); const m = /catalogs\/([a-z-]+)\.json/.exec(url); const body = m ? cats[m[1]] : /api\.wellcomecollection/.test(url) ? wellcome : '';
        setTimeout(() => App.onHttp({ id, status: body ? 200 : 404, url, body: body || '' }), 30); } };
  }, { ext, cats, wellcome });
  const fails = []; const ok = (c, w) => { console.log((c ? 'PASS ' : 'FAIL ') + w); if (!c) fails.push(w); };
  await page.goto(APP); await page.waitForTimeout(400);
  await page.addStyleTag({ content: '#toast{opacity:0!important}' });
  const open = async (id) => { await page.evaluate(() => { Browse.stack = []; Browse.renderSources(); }); await page.click('#navbar [data-tab=browse]'); await page.waitForTimeout(200); await page.click('[data-btab=sources]'); await page.waitForTimeout(200);
    await page.click(`#sourceList [data-src="ext:${id}"] .src-text`); await page.waitForTimeout(1500);
    return page.evaluate(() => ({ tabs: [...document.querySelectorAll('#feedTabs .chip, #feedTabs button')].map((x) => x.textContent.trim()), books: Browse.stack[Browse.stack.length - 1].feed.entries })); };
  let v = await open('libretexts');
  ok(v.tabs.slice(0, 4).join() === 'Newest,Mathematics,Chemistry,Biology' && v.books.length >= 20, 'LibreTexts: Newest and its subjects, with books: ' + v.tabs.slice(0, 6).join(', '));
  ok(v.books.every((e) => e.formats[0] && /^https:\/\/downloads\.libretexts\.org\//.test(e.formats[0].url)), 'each LibreTexts book has its PDF');
  ok(v.books.filter((e) => e.cover).length > 10, 'and covers');
  await page.evaluate(() => Browse.switchTab(2)); await page.waitForTimeout(500);
  ok(await page.evaluate(() => Browse.stack[Browse.stack.length - 1].feed.entries.length > 5), 'Chemistry has chemistry books');
  v = await open('punctum-books');
  ok(v.tabs[0] === 'Newest' && v.books.length >= 20 && v.books.every((e) => e.read && e.formats[0]), 'punctum books: books with Read now and a PDF');
  v = await open('wellcome-collection');
  const w = v.books[0] || {};
  ok(w.read === 'https://iiif.wellcomecollection.org/presentation/v2/b33456252', 'Wellcome: Read now uses its page list (' + w.read + ')');
  ok(w.formats && w.formats[0] && w.formats[0].url === 'https://iiif.wellcomecollection.org/pdf/b33456252', 'and its PDF (' + (w.formats && w.formats[0] && w.formats[0].url) + ')');
  ok(await page.evaluate(() => __asked.some((u) => /items\.locations\.license=pdm/.test(u))), 'only public-domain and Creative Commons books are asked for');
  ok(!errs.length, 'no errors ' + errs.join('|'));
  await b.close(); process.exitCode = fails.length ? 1 : 0;
})();
