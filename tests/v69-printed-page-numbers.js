// 1.54: a book that prints its own page numbers shows them: "p. 106 (133 of 232)" in the reader, "p. 106" in search.
// From the PDF's own page labels, or for a scan from the numbers the scanner reads at the foot of its pages.
const { chromium } = require('playwright');
const { APP } = require('./helpers');
const { makePdf } = require('./pdfmaker');
const fails = []; const ok = (c, w) => { console.log((c ? 'PASS ' : 'FAIL ') + w); if (!c) fails.push(w); };

async function setup(b, pdf) {
  const ctx = await b.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true }); const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await ctx.route(/\/books\//, (r) => r.fulfill({ status: 200, contentType: 'application/pdf', body: pdf }));
  await page.addInitScript(() => {
    localStorage.clear(); localStorage.setItem('er.repos', '[]'); localStorage.setItem('er.seenHelp', 'true');
    window.Android = { listBooks() { return JSON.stringify([{ name: 'Book.pdf', size: 1, added: 1 }]); }, canSpeak() { return false; }, setKeepScreenOn() {}, setBrightness() {}, setVolumeKeys() {}, setFullscreen() {}, setBarColor() {}, stopSpeaking() {}, setSecure() {}, appVersion() { return 0; },
      httpGet(id, url) { setTimeout(() => App.onHttp({ id, status: 404, url, body: '' }), 20); } };
  });
  await page.goto(APP); await page.waitForTimeout(400);
  await page.addStyleTag({ content: '#toast{opacity:0!important}' });
  return { ctx, page, errs };
}

(async () => {
  const b = await chromium.launch();

  // 1. a PDF with text and its own page labels: the 29th page is printed "1"
  {
    const { ctx, page, errs } = await setup(b, makePdf(60, { text: (n) => `Chapter text on this page of the book, about knowledge number ${n}.`, labels: { start: 29 } }));
    await page.evaluate(() => App.openBook('Book.pdf')); await page.waitForTimeout(1200);
    await page.evaluate(() => App.reader.goTo({ page: 40 })); await page.waitForTimeout(400);
    const lbl = await page.textContent('#progressLabel');
    ok(/p\. 12 \(40 of 60\)/.test(lbl), `the reader shows the printed number and the file's (${lbl})`);
    await page.evaluate(() => App.reader.goTo({ page: 3 })); await page.waitForTimeout(400);
    ok(/p\. iii \(3 of 60\)/.test(await page.textContent('#progressLabel')), 'front pages keep their roman numbers (iii)');
    const hits = [];
    await page.evaluate(() => new Promise((res) => App.reader.search('number 40', (h) => (window._h = (window._h || []).concat(h.label)), () => {}, () => true).then(res)));
    const labels = await page.evaluate(() => window._h);
    ok(labels && labels.includes('p. 12'), `search says where the book itself puts it (${labels && labels.join(', ')})`);
    ok(!errs.length, 'no errors ' + errs.join('|'));
    await ctx.close();
  }

  // 2. a scan: the scanner reads "106" at the foot of page 134 (28 pages of front matter)
  {
    const { ctx, page, errs } = await setup(b, makePdf(60));
    await page.evaluate(() => {
      OCR.schedule = (key) => {
        const n = Number(key.split(':').pop().replace('w', ''));
        const words = [['Some', 100, 80, 180, 100], ['words', 200, 80, 300, 100], ['here', 100, 500, 180, 520]];
        if (n > 28) words.push([String(n - 28), 480, 940, 520, 960]);
        return new Promise((res) => setTimeout(() => res(/:w\d+$/.test(key) ? words : `<p>Words of page ${n}.</p><!--W:${JSON.stringify(words)}-->`), 30));
      };
      OCR.size = () => 1;
    });
    await page.evaluate(() => App.openBook('Book.pdf')); await page.waitForTimeout(400);
    await page.waitForFunction(() => App.meta.scanComplete, null, { timeout: 20000 });
    ok(await page.evaluate(() => App.meta.pageOffset === 28), 'the scan works out that the printed numbers are 28 behind');
    await page.evaluate(() => App.reader.goTo({ page: 50 })); await page.waitForTimeout(400);
    const lbl = await page.textContent('#progressLabel');
    ok(/p\. 22 \(50 of 60\)/.test(lbl), `the reader shows p. 22 on the 50th page (${lbl})`);
    await page.evaluate(() => App.set('pdfMode', 'reflow')); await page.waitForTimeout(800);
    ok(/p\. 22 \(50 of 60\)/.test(await page.textContent('#progressLabel')), 'Text only too');
    ok(/— p\. 22 —/.test(await page.textContent('#stage')), 'and the page mark in the text says p. 22');
    await page.evaluate(() => App.reader.goTo({ page: 10, s: 9 })); await page.waitForTimeout(400);
    ok(/Page 10 of 60/.test(await page.textContent('#progressLabel')), 'a front page with no printed number keeps the plain page number');
    ok(!errs.length, 'no errors ' + errs.join('|'));
    await ctx.close();
  }
  await b.close(); process.exitCode = fails.length ? 1 : 0;
})();
