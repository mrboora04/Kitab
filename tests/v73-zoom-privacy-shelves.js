// 1.55 (issues #4, #6, kitab-sources #14): pinch and double-tap zoom on PDF pages and on comic pages; a single tap
// still turns the page; More › Privacy opens what Kitab sends and the credits; the version comes from the app;
// shelves drop books whose tags do not belong (a novel under Science).
const { chromium } = require('playwright');
const { APP } = require('./helpers');
const { makePdf } = require('./pdfmaker');
const JSZip = require('../assets/lib/jszip.min.js');
const PNG = (w, h) => {
  const zlib = require('zlib');
  const crc = (buf) => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } c = 0xffffffff; for (const b of buf) c = t[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h, 200); for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
};
const fails = []; const ok = (c, w) => { console.log((c ? 'PASS ' : 'FAIL ') + w); if (!c) fails.push(w); };

(async () => {
  const zip = new JSZip();
  for (const n of [1, 2, 3]) zip.file(`p${n}.png`, PNG(300 + n, 450));
  const files = { 'Moon.cbz': await zip.generateAsync({ type: 'nodebuffer' }), 'Doc.pdf': makePdf(5, { text: (n) => 'Page ' + n + ' has some real words on it, enough to count as text.' }) };
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true }); const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await ctx.route(/\/books\//, (r) => { const n = decodeURIComponent(r.request().url().split('/books/')[1].split('?')[0]); r.fulfill({ status: 200, contentType: 'application/octet-stream', body: files[n] }); });
  await page.addInitScript((names) => {
    localStorage.clear(); localStorage.setItem('er.repos', '[]'); localStorage.setItem('er.seenHelp', 'true');
    window.Android = { listBooks() { return JSON.stringify(names.map((name, i) => ({ name, size: 1, added: i }))); }, canSpeak() { return false; }, setKeepScreenOn() {}, setBrightness() {}, setVolumeKeys() {}, setFullscreen() {}, setBarColor() {}, stopSpeaking() {}, setSecure() {}, appVersion() { return 66; }, appVersionName() { return '1.55'; },
      httpGet(id, url) { setTimeout(() => App.onHttp({ id, status: 404, url, body: '' }), 20); } };
  }, Object.keys(files));
  await page.goto(APP); await page.waitForTimeout(500);
  await page.addStyleTag({ content: '#toast{opacity:0!important}' });
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  async function pinch(cx, cy, from, to) {
    await touch('touchStart', [[cx - from, cy], [cx + from, cy]]);
    for (let i = 1; i <= 6; i++) { const d = from + (to - from) * i / 6; await touch('touchMove', [[cx - d, cy], [cx + d, cy]]); await page.waitForTimeout(20); }
    await touch('touchEnd', []);
    await page.waitForTimeout(400);
  }
  const dbl = async (x, y) => { await page.mouse.click(x, y); await page.waitForTimeout(60); await page.mouse.click(x, y); await page.waitForTimeout(400); };

  // the comic, page by page
  await page.evaluate(() => { App.settings.flow = 'paged'; });
  await page.evaluate(() => App.openBook('Moon.cbz')); await page.waitForTimeout(1500);
  ok(await page.evaluate(() => App.reader instanceof ComicReader && App.reader.location().loc.page === 1), 'the comic opens on page 1');
  await dbl(206, 400);
  ok(await page.evaluate(() => App.reader.pz.zoomed && /scale\(2\.5\)/.test(document.querySelector('#stage .so-page').style.transform)), 'a double tap zooms the comic page in');
  ok(await page.evaluate(() => App.reader.location().loc.page === 1), 'and does not turn the page');
  await page.mouse.click(395, 400); await page.waitForTimeout(500);
  ok(await page.evaluate(() => App.reader.location().loc.page === 1), 'zoomed in, a tap at the edge does not turn the page');
  await dbl(206, 400);
  ok(await page.evaluate(() => !App.reader.pz.zoomed && !document.querySelector('#stage .so-page').style.transform), 'a second double tap fits the page again');
  await pinch(206, 400, 40, 110);
  const s = await page.evaluate(() => App.reader.pz.s);
  ok(s > 2 && s < 3.2, `spreading two fingers zooms the comic page (${s.toFixed(2)}x)`);
  await page.evaluate(() => App.toggleUi(false));
  await page.evaluate(() => App.turn(1)); await page.waitForTimeout(500);
  ok(await page.evaluate(() => App.reader.location().loc.page === 2 && !App.reader.pz.zoomed), 'the next page starts fitted');
  await page.evaluate(() => App.toggleUi(false)); await page.waitForTimeout(200);
  await page.mouse.click(395, 400); await page.waitForTimeout(600);
  ok(await page.evaluate(() => App.reader.location().loc.page === 3), 'not zoomed, a single tap at the edge still turns the page');
  await page.evaluate(() => App.closeBook()); await page.waitForTimeout(400);

  // a PDF: the page is drawn again at the new size (sharp text)
  await page.evaluate(() => App.openBook('Doc.pdf')); await page.waitForTimeout(1800);
  ok(await page.evaluate(() => App.reader instanceof PdfPageReader && App.reader.zoom === 1), 'the PDF opens fitted');
  await dbl(206, 400); await page.waitForTimeout(600);
  ok(await page.evaluate(() => App.reader.zoom === 2 && App.reader.wrap.classList.contains('zoomed')), 'a double tap draws the PDF page at 200%');
  ok(await page.evaluate(() => $('#zoomLabel').textContent === '200%'), 'and Aa shows 200%');
  await dbl(206, 400); await page.waitForTimeout(600);
  ok(await page.evaluate(() => App.reader.zoom === 1), 'a second double tap fits it again');
  await pinch(206, 400, 50, 90); await page.waitForTimeout(600);
  const z = await page.evaluate(() => App.reader.zoom);
  ok(z >= 1.5 && z <= 2, `a pinch on the PDF draws it larger (${z * 100}%)`);
  ok(await page.evaluate(() => !App.reader.wrap.style.transform), 'with nothing left stretched after the fingers lift');
  await page.evaluate(() => App.closeBook()); await page.waitForTimeout(400);

  // More › Privacy
  await page.evaluate(() => App.showTab('more')); await page.waitForTimeout(300);
  ok(/Kitab 1\.55/.test(await page.textContent('#appVersionName')), 'More shows the version the app itself reports');
  await page.click('#openPrivacy'); await page.waitForTimeout(300);
  const priv = await page.textContent('#infoBody');
  ok(!(await page.evaluate(() => $('#infoSheet').classList.contains('hidden'))) && /Wiktionary/.test(priv) && /Install apps/.test(priv) && /GitHub/.test(priv), 'Privacy opens what Kitab sends, and to whom');
  await page.click('#infoClose');
  await page.click('#openCredits'); await page.waitForTimeout(300);
  const cred = await page.textContent('#infoBody');
  ok(/PDF\.js/.test(cred) && /epub\.js/.test(cred) && /Tesseract/.test(cred) && /Project Gutenberg/.test(cred), 'Credits names the libraries inside and the book sources');
  await page.screenshot({ path: 'shots/v73-credits.png' });
  await page.click('#infoClose');

  // shelf tag rules
  const fit = await page.evaluate(() => {
    const sh = { tags: { avoid: ['fiction', 'poetry'] } }, kids = { tags: { need: ['juvenile', 'children'] } };
    return [
      Browse.tagFits(sh, { tags: ['Science -- Fiction'] }),
      Browse.tagFits(sh, { tags: ['Astronomy', 'Physics'] }),
      Browse.tagFits(sh, { tags: [] }),
      Browse.tagFits(sh, { tags: ['Nonfiction'] }),
      Browse.tagFits(kids, { tags: ["Children's literature"] }),
      Browse.tagFits(kids, { tags: ['Tragedies'] }),
      Browse.tagFits({}, { tags: ['Fiction'] }),
    ].join();
  });
  ok(fit === 'false,true,true,true,true,false,true', `shelf tag rules: avoid, need, whole words, books without tags stay (${fit})`);

  ok(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await b.close();
  if (fails.length) { console.log(fails.length + ' FAILED'); process.exit(1); }
  console.log('ALL PASS');
})();
