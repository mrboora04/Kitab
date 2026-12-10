// 1.40: an OPDS book with only unreadable files (Kindle .mobi, a web page) is not listed and never shows as a folder;
const { SOURCES, APP } = require('./helpers');
// a book with no free copy offers "Find it in other libraries".
const { chromium } = require('playwright'); const fs = require('fs');
const fiction = fs.readFileSync(__dirname + '/fixtures/unglue-fiction.xml', 'utf8');
(async () => {
  const b = await chromium.launch(); const page = await (await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })).newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.addInitScript((fiction) => { localStorage.clear(); localStorage.setItem('er.repos', '[]');
    localStorage.setItem('er.sources', JSON.stringify([{ id: 'unglue', name: 'Unglue.it Catalog', url: 'https://unglue.it/api/opds/kw.Fiction/', icon: '📗' }]));
    window.__asked = [];
    window.Android = { listBooks() { return '[]'; }, canSpeak() { return false; }, setKeepScreenOn() {}, setBrightness() {}, setVolumeKeys() {}, setFullscreen() {}, setBarColor() {}, stopSpeaking() {}, setSecure() {}, appVersion() { return 0; },
      httpGet(id, url) { __asked.push(url); const u = new URL(url); let body = '', status = 200;
        if (u.host === 'unglue.it') body = fiction.replace('</feed>', '<link rel="next" href="https://unglue.it/api/opds/kw.Fiction/?page=' + (Number(u.searchParams.get('page') || 0) + 1) + '" type="application/atom+xml;profile=opds-catalog;kind=acquisition"/></feed>').replace(/War and Peace/g, 'War and Peace p' + (u.searchParams.get('page') || 0)).replace(/<id>/g, '<id>p' + (u.searchParams.get('page') || 0) + '-');
        else if (u.host === 'gutendex.com') body = JSON.stringify({ count: 1, next: null, results: [{ id: 5200, title: 'Metamorphosis', authors: [{ name: 'Kafka, Franz' }], formats: { 'application/epub+zip': 'https://www.gutenberg.org/ebooks/5200.epub3.images' } }] });
        else status = 404;
        setTimeout(() => App.onHttp({ id, status, url, body }), 30); } }; }, fiction);
  const fails = []; const ok = (c, w) => { console.log((c ? 'PASS ' : 'FAIL ') + w); if (!c) fails.push(w); };
  await page.goto(APP); await page.waitForTimeout(400);
  await page.addStyleTag({ content: '#toast{opacity:0!important}' });
  await page.click('#navbar [data-tab=browse]'); await page.waitForTimeout(300);
  await page.click('[data-btab=sources]'); await page.waitForTimeout(200);
  await page.click('#sourceList [data-src="unglue"]'); await page.waitForTimeout(1200);
  const got = await page.evaluate(() => ({ books: [...document.querySelectorAll('#feedList .gbook .cap b')].map((x) => x.textContent), tiles: document.querySelectorAll('#feedList .nav.tile').length }));
  console.log(JSON.stringify(got));
  ok(got.tiles === 0, 'no book is drawn as a folder tile');
  ok(got.books.length >= 4 && got.books.some((t) => /Simplified/.test(t)), 'books with an EPUB are listed, and a page with only two fetches the next ones: ' + got.books.length);
  ok(!got.books.some((t) => /メイカーズ|Emma|Mrs. Dalloway|Social Contract|Afterlife|Caduta/.test(t)), 'books with only a Kindle file or a web page are left out');
  await page.screenshot({ path: 'shots/v52-unglue.png' });
  // a book with no free copy: Find it in other libraries
  await page.evaluate(() => Browse.showBook({ id: 'ol:/works/OL498556W', title: 'Metamorphosis', authors: ['Franz Kafka'], formats: [], _error: 'No free copy of this book can be downloaded', _done: true, _src: { name: 'Open Library' } }));
  await page.waitForSelector('#findElsewhere');
  ok(/No free copy/.test(await page.textContent('#sheetBody')), 'the book page says there is no free copy');
  await page.click('#findElsewhere'); await page.waitForTimeout(1200);
  ok(await page.textContent('#feedTitle') === '“Metamorphosis”', 'Find it in other libraries searches every library for it');
  const row = await page.evaluate(() => [...document.querySelectorAll('.sgroup')].map((g) => g.querySelector('h3').textContent + ': ' + [...g.querySelectorAll('.cap b')].map((x) => x.textContent).join(', ')));
  ok(row.some((r) => /Gutenberg: Metamorphosis/.test(r)), 'and finds the free copy at Project Gutenberg: ' + row.join(' | '));
  ok(!errs.length, 'no errors ' + errs.join('|'));
  await b.close(); process.exitCode = fails.length ? 1 : 0;
})();
