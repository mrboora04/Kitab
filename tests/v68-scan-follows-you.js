// 1.54: the background scan of a scanned book starts at once, follows you when you jump to another page, and waits
// while you touch the screen, so the page you want is drawn first. A jump shows a rough picture at once, then the sharp one.
const { chromium } = require('playwright');
const { APP } = require('./helpers');
const { makePdf } = require('./pdfmaker');
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true }); const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  const pdf = makePdf(120);
  await ctx.route(/\/books\//, (r) => r.fulfill({ status: 200, contentType: 'application/pdf', body: pdf }));
  await page.addInitScript(() => {
    localStorage.clear(); localStorage.setItem('er.repos', '[]'); localStorage.setItem('er.seenHelp', 'true');
    window.Android = { listBooks() { return JSON.stringify([{ name: 'Scan.pdf', size: 1, added: 1 }]); }, canSpeak() { return false; }, setKeepScreenOn() {}, setBrightness() {}, setVolumeKeys() {}, setFullscreen() {}, setBarColor() {}, stopSpeaking() {}, setSecure() {}, appVersion() { return 0; },
      httpGet(id, url) { setTimeout(() => App.onHttp({ id, status: 404, url, body: '' }), 20); } };
  });
  const fails = []; const ok = (c, w) => { console.log((c ? 'PASS ' : 'FAIL ') + w); if (!c) fails.push(w); };
  await page.goto(APP); await page.waitForTimeout(400);
  await page.addStyleTag({ content: '#toast{opacity:0!important}' });
  await page.evaluate(() => {
    window.scanned = [];
    OCR.schedule = (key) => {
      const n = Number(key.split(':').pop().replace('w', ''));
      return new Promise((res) => setTimeout(() => { window.scanned.push(n); res(/:w\d+$/.test(key) ? [] : `<p>Words of page ${n}.</p>`); }, 120));
    };
    OCR.size = () => 1;
  });

  const t0 = Date.now();
  await page.evaluate(() => App.openBook('Scan.pdf'));
  await page.waitForFunction(() => window.scanned.length > 0, null, { timeout: 5000 });
  ok(Date.now() - t0 < 1500, `the scan starts soon after the book opens (${Date.now() - t0} ms)`);
  ok(await page.evaluate(() => window.scanned[0] === 1), 'from the page you are on (page 1)');

  // jump to page 80: the rough picture first, then the sharp one
  const rough = page.evaluate(() => new Promise((res) => {
    const seen = new Set();
    const mo = new MutationObserver(() => { document.querySelectorAll('#stage .pdf-page').forEach((p) => seen.add(p.classList.contains('rough') ? 'rough' : 'sharp')); });
    mo.observe(document.querySelector('#stage'), { childList: true, subtree: true });
    setTimeout(() => { mo.disconnect(); res([...seen]); }, 1500);
  }));
  await page.evaluate(() => App.reader.goToProgress(79 / 119));
  const kinds = await rough;
  ok(kinds.includes('rough') && kinds.includes('sharp'), `a jump shows a rough picture at once, then the sharp page (${kinds.join(', ')})`);
  ok(await page.evaluate(() => App.reader.location().loc.page === 80 && !document.querySelector('#stage .pdf-page.rough')), 'and ends on page 80, sharp');
  const at = await page.evaluate(() => window.scanned.length);
  await page.waitForTimeout(1200);
  const after = await page.evaluate((i) => window.scanned.slice(i), at);
  ok(after.length > 0 && after.every((n) => n >= 80), `after the jump the scan carries on from page 80 (${after.slice(0, 6).join(', ')}…)`);

  // a page turn next door is not a jump: no rough picture
  const turn = page.evaluate(() => new Promise((res) => {
    let r = false;
    const mo = new MutationObserver(() => { if (document.querySelector('#stage .pdf-page.rough')) r = true; });
    mo.observe(document.querySelector('#stage'), { childList: true, subtree: true });
    setTimeout(() => { mo.disconnect(); res(r); }, 800);
  }));
  await page.evaluate(() => App.reader.next());
  ok(!(await turn), 'turning one page shows it sharp straight away (no rough picture)');

  // touching the screen holds the scan back
  await page.evaluate(() => { window.holdUntil = Date.now() + 1500; window.hold = setInterval(() => Quiet.touch(), 100); setTimeout(() => clearInterval(window.hold), 1500); });
  await page.waitForTimeout(250);
  const n1 = await page.evaluate(() => window.scanned.length);
  await page.waitForTimeout(1000);
  const n2 = await page.evaluate(() => window.scanned.length);
  ok(n2 - n1 <= 1, `while you touch the screen the scan waits (${n2 - n1} pages in 1 s)`);
  await page.waitForTimeout(1500);
  ok(await page.evaluate(() => window.scanned.length) > n2, 'and carries on when you stop');

  ok(!errs.length, 'no errors ' + errs.join('|'));
  await b.close(); process.exitCode = fails.length ? 1 : 0;
})();
