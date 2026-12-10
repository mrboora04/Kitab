// Open Book Publishers from the store: a list the store builds; shelves by topic; covers, PDF and Read now from archive.org.
const { SOURCES, APP } = require('./helpers');
const { chromium } = require('playwright'); const fs = require('fs');
const def = JSON.parse(fs.readFileSync(SOURCES + '/sources/open-book-publishers.json', 'utf8'));
const cat = fs.readFileSync(SOURCES + '/catalogs/open-book-publishers.json', 'utf8');
(async () => {
  const b = await chromium.launch(); const page = await (await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })).newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.route(/archive\.org/, (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="#ccd"/></svg>' }));
  await page.addInitScript(({ def, cat }) => { localStorage.clear(); localStorage.setItem('er.repos', '[]');
    localStorage.setItem('er.ext', JSON.stringify({ 'open-book-publishers': { def, repo: 'x', at: Date.now() } }));
    window.Android = { listBooks() { return '[]'; }, canSpeak() { return false; }, setKeepScreenOn() {}, setBrightness() {}, setVolumeKeys() {}, setFullscreen() {}, setBarColor() {}, stopSpeaking() {}, setSecure() {}, appVersion() { return 0; },
      httpGet(id, url) { setTimeout(() => App.onHttp({ id, status: /catalogs\/open-book-publishers/.test(url) ? 200 : 404, url, body: /catalogs\/open-book-publishers/.test(url) ? cat : '' }), 30); } };
  }, { def, cat });
  const fails = []; const ok = (c, w) => { console.log((c ? 'PASS ' : 'FAIL ') + w); if (!c) fails.push(w); };
  await page.goto(APP); await page.waitForTimeout(400);
  await page.addStyleTag({ content: '#toast{opacity:0!important}' });
  await page.click('#navbar [data-tab=browse]'); await page.waitForTimeout(300);
  await page.click('[data-btab=sources]'); await page.waitForTimeout(200);
  await page.click('#sourceList [data-src="ext:open-book-publishers"] .src-text'); await page.waitForTimeout(1500);
  const tabs = await page.evaluate(() => [...document.querySelectorAll('#feedTabs .chip, #feedTabs button')].map((x) => x.textContent.trim()));
  ok(tabs.join() === 'Newest,Literature,History,Philosophy,Society,Science,Arts,Education,Languages,Religion', 'opens on Newest and its topics: ' + tabs.join(', '));
  ok((await page.$$('#feedList .gbook')).length >= 12, 'Newest shows books with covers');
  await page.evaluate(() => Browse.switchTab(3)); await page.waitForTimeout(600);
  const phil = await page.evaluate(() => Browse.stack[Browse.stack.length - 1].feed.entries.slice(0, 3).map((e) => e.title));
  ok(phil.length === 3, 'Philosophy lists philosophy books: ' + phil.join(' | '));
  await page.click('#feedList .gbook'); await page.waitForSelector('#bookSheet.open');
  const sheet = await page.textContent('#sheetBody');
  ok(/Read now/.test(sheet) && /Keep PDF/.test(sheet), 'a book offers Read now (pages online) and Keep PDF');
  await page.screenshot({ path: 'shots/v57-obp-book.png' });
  await page.evaluate(() => Browse.closeSheet());
  await page.fill('#feedQuery', 'shakespeare'); await page.keyboard.press('Enter'); await page.waitForTimeout(800);
  ok((await page.$$('#feedList .gbook')).length > 0, 'searching it finds books ("shakespeare")');
  ok(!errs.length, 'no errors ' + errs.join('|'));
  await b.close(); process.exitCode = fails.length ? 1 : 0;
})();
