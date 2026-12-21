// 1.54: a scanned PDF can switch to Text only while its pages are still being scanned. It stays on the page you
// were reading: pages already scanned show their text, the others show the page picture until their text is ready.
const { chromium } = require('playwright');
const { APP } = require('./helpers');
const { makePdf } = require('./pdfmaker');
const fails = []; const ok = (c, w) => { console.log((c ? 'PASS ' : 'FAIL ') + w); if (!c) fails.push(w); };
// three books: picture pages read page by page, the same in one long scroll, and a scan whose first pages carry a library's text
const RUNS = [{ name: 'paged', flow: 'paged' }, { name: 'scroll', flow: 'scroll' }, { name: 'text cover', flow: 'paged', cover: true }];
async function run(b, R) {
  console.log('-- ' + R.name);
  const ctx = await b.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true }); const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  const pdf = makePdf(40, R.cover ? { text: (n) => (n <= 4 ? 'Digitized by a library. This notice and the cover have real text, long enough to count.' : '') } : {});
  await ctx.route(/\/books\//, (r) => r.fulfill({ status: 200, contentType: 'application/pdf', body: pdf }));
  await page.addInitScript(() => {
    localStorage.clear(); localStorage.setItem('er.repos', '[]'); localStorage.setItem('er.seenHelp', 'true');
    window.Android = { listBooks() { return JSON.stringify([{ name: 'Scan.pdf', size: 1, added: 1 }]); }, canSpeak() { return false; }, setKeepScreenOn() {}, setBrightness() {}, setVolumeKeys() {}, setFullscreen() {}, setBarColor() {}, stopSpeaking() {}, setSecure() {}, appVersion() { return 0; },
      httpGet(id, url) { setTimeout(() => App.onHttp({ id, status: 404, url, body: '' }), 20); } };
  });
  await page.goto(APP); await page.waitForTimeout(400);
  await page.addStyleTag({ content: '#toast{opacity:0!important}' });
  // a stand-in scanner: each page takes 150 ms and reads "Words of page N"
  await page.evaluate(() => {
    window.scanned = [];
    OCR.schedule = (key, label, run, high) => {
      const n = Number(key.split(':').pop().replace('w', ''));
      return new Promise((res) => setTimeout(() => { window.scanned.push(n); res(/:w\d+$/.test(key) ? [] : `<p>Words of page ${n}, read by the scanner.</p>` + '<p>A long line of scanned text that fills the page like a real book would.</p>'.repeat(30)); }, 150));
    };
    OCR.size = () => 1;
  });

  await page.evaluate((f) => { App.settings.flow = f; }, R.flow);
  await page.evaluate(() => App.openBook('Scan.pdf')); await page.waitForTimeout(1500);
  ok(await page.evaluate(() => App.meta.scanned === true), 'a PDF of pictures is seen as a scanned book');
  await page.evaluate(() => App.reader.goTo({ page: 20 })); await page.waitForTimeout(300);
  await page.evaluate(() => App.onRelocated());
  ok(await page.evaluate(() => App.reader.location().loc.page === 20), 'reading the original at page 20');
  await page.waitForTimeout(1200);       // the background scan has done a few pages from page 20 on
  const done = await page.evaluate(() => App.meta.scanDone || 0);
  ok(done > 0 && done < 40, `the scan is under way (${done} of 40)`);

  await page.evaluate(() => App.toggleUi(true)); await page.click('#settingsBtn'); await page.waitForTimeout(300);
  const btn = '.seg[data-setting="pdfMode"] button[data-v="reflow"]';
  ok(!(await page.evaluate((s) => document.querySelector(s).classList.contains('disabled'), btn)), 'Text only can be chosen while the book is being scanned');
  await page.click(btn); await page.waitForTimeout(1500);
  ok(await page.evaluate(() => App.reader instanceof TextReader), 'the book is now shown as text');
  const at = await page.evaluate(() => App.reader.location().loc.page);
  ok(at === 20, `and stays on page 20 (it is on ${at}), not page 1`);
  ok(/Words of page 20/.test(await page.textContent('#stage')), 'page 20 shows its scanned text');
  ok(await page.evaluate(() => /Page 20 of 40/.test($('#progressLabel').textContent)), 'the slider label says page 20');
  await page.screenshot({ path: `shots/v67-${R.flow}.png` });

  // the next page turn goes to page 21, and a page that is not scanned yet shows its picture, then its text
  await page.evaluate(() => App.reader.goTo({ page: 39, s: 38 })); await page.waitForTimeout(250);
  const p39 = await page.textContent('#stage');
  ok(/Words of page 39/.test(p39) || await page.isVisible('#stage .scan-preview'), 'a page not scanned yet shows its picture meanwhile');
  await page.waitForTimeout(1500);
  ok(/Words of page 39/.test(await page.textContent('#stage')), 'and then its text, without doing anything');
  ok(await page.evaluate(() => App.reader.location().loc.page === 39), 'still on page 39');

  // back to Original pages keeps the page too
  await page.evaluate(() => App.set('pdfMode', 'page')); await page.waitForTimeout(800);
  ok(await page.evaluate(() => App.reader instanceof PdfPageReader && App.reader.location().loc.page === 39), 'Original pages opens at the same page');

  // switching on a page the scan has not reached yet: its picture at once, on that page
  await page.evaluate(() => App.reader.goTo({ page: 3 })); await page.waitForTimeout(300);
  await page.evaluate(() => App.set('pdfMode', 'reflow')); await page.waitForTimeout(500);
  const p3 = await page.evaluate(() => [App.reader.location().loc.page, !!document.querySelector('#stage .scan-preview'), /Words of page 3\b/.test($('#stage').textContent)]);
  ok(p3[0] === 3 && (p3[1] || p3[2]), `Text only on a page not scanned yet: page ${p3[0]}, ${p3[2] ? 'its text' : p3[1] ? 'its picture' : 'nothing'}`);
  await page.waitForTimeout(1200);
  ok(await page.evaluate(() => /Words of page 3\b/.test($('#stage').textContent) && App.reader.location().loc.page === 3), 'then its text, still page 3');
  await page.evaluate(() => App.reader.goTo({ page: 39, s: 38 })); await page.waitForTimeout(1200);

  // closing and opening again keeps Text only
  await page.evaluate(() => App.closeBook()); await page.waitForTimeout(200);
  await page.evaluate(() => App.openBook('Scan.pdf')); await page.waitForTimeout(1500);
  ok(await page.evaluate(() => App.reader instanceof TextReader && App.reader.location().loc.page === 39), 'opening the book again: Text only, page 39');

  ok(!errs.length, 'no errors ' + errs.join('|'));
  await ctx.close();
}
(async () => {
  const b = await chromium.launch();
  for (const R of RUNS) await run(b, R);
  await b.close(); process.exitCode = fails.length ? 1 : 0;
})();
