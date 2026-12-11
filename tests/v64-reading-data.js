// 1.51: your reading data. Export: one file with positions, highlights, history, sources, settings (not caches, not
// saved passwords). Import: brings it back after asking. Storage full: caches go first, then Kitab says so.
const { chromium } = require('playwright');
const { APP } = require('./helpers');
(async () => {
  const b = await chromium.launch(); const page = await (await b.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true })).newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('s')) {
      localStorage.clear(); localStorage.setItem('er.repos', '[]');
      localStorage.setItem('er.book.Pride and Prejudice.epub', JSON.stringify({ title: 'Pride and Prejudice', progress: 0.42, loc: { cfi: 'epubcfi(/6/8)' }, highlights: [{ id: 'h1', text: 'It is a truth universally acknowledged', c: 'y' }] }));
      localStorage.setItem('er.settings', JSON.stringify({ theme: 'sepia', fontSize: 20 }));
      localStorage.setItem('er.shelf.popular', '{"cache":1}'); localStorage.setItem('er.locs.Pride and Prejudice.epub', '["x"]');
      localStorage.setItem('er.auth', '{"secret":"password"}');
      sessionStorage.setItem('s', '1');
    }
    window.__saved = null;
    window.Android = { listBooks() { return JSON.stringify([{ name: 'Pride and Prejudice.epub', size: 1, added: 1 }]); }, canSpeak() { return false; }, setKeepScreenOn() {}, setBrightness() {}, setVolumeKeys() {}, setFullscreen() {}, setBarColor() {}, stopSpeaking() {}, setSecure() {}, appVersion() { return 0; },
      saveBackup(name, text) { window.__saved = { name, text }; setTimeout(() => App.onBackupSaved(true), 50); }, pickBackup() { setTimeout(() => App.onBackupPicked(window.__pick), 50); },
      httpGet(id, url) { setTimeout(() => App.onHttp({ id, status: 404, url, body: '' }), 20); } };
  });
  const fails = []; const ok = (c, w) => { console.log((c ? 'PASS ' : 'FAIL ') + w); if (!c) fails.push(w); };
  await page.goto(APP); await page.waitForTimeout(500);
  await page.click('#navbar [data-tab=more]'); await page.waitForTimeout(300);
  ok(await page.isVisible('#exportData') && await page.isVisible('#importData'), 'More has Your reading data: Export and Import');
  await page.click('#exportData'); await page.waitForTimeout(300);
  const saved = await page.evaluate(() => window.__saved);
  const file = saved && JSON.parse(saved.text);
  ok(saved && /^Kitab reading data \d{4}-\d\d-\d\d\.json$/.test(saved.name), 'it is saved as one file you choose a place for: ' + (saved && saved.name));
  ok(file && file.kitab === 'reading-data' && /universally acknowledged/.test(file.data['er.book.Pride and Prejudice.epub']) && /sepia/.test(file.data['er.settings']), 'it has the book\'s position and highlights, and your settings');
  ok(file && !file.data['er.shelf.popular'] && !file.data['er.locs.Pride and Prejudice.epub'] && !file.data['er.auth'], 'not caches Kitab can make again, and never a saved catalog password');
  ok(/Saved: the reading data of 1 book/.test(await page.textContent('#toast')), 'and Kitab says what it saved');
  // a new phone (or cleared data): bring it back
  await page.evaluate((t) => { window.__pick = t; localStorage.removeItem('er.book.Pride and Prejudice.epub'); localStorage.setItem('er.settings', '{"theme":"paper"}'); }, saved.text);
  await page.click('#importData'); await page.waitForSelector('#dialog:not(.hidden)');
  ok(/1 book/.test(await page.textContent('#dlgMsg')), 'Import asks first, saying what it brings back: ' + (await page.textContent('#dlgMsg')).slice(0, 80));
  await Promise.all([page.waitForEvent('load'), page.click('#dlgOk')]); await page.waitForTimeout(500);
  const back = await page.evaluate(() => ({ book: localStorage.getItem('er.book.Pride and Prejudice.epub'), settings: localStorage.getItem('er.settings') }));
  ok(/universally acknowledged/.test(back.book || '') && /sepia/.test(back.settings || ''), 'after Import the highlights, position and settings are back (and Kitab restarts with them)');
  // not a Kitab file
  await page.evaluate(() => App.onBackupPicked('{"hello":1}')); await page.waitForTimeout(200);
  ok(/not a file of Kitab reading data/.test(await page.textContent('#toast')), 'another file is refused, nothing changed');
  // storage full: caches go first and the save works
  const r = await page.evaluate(() => {
    const real = Storage.prototype.setItem; let full = true;
    Storage.prototype.setItem = function (k, v) { if (full && k === 'er.book.X') { full = false; throw new DOMException('full', 'QuotaExceededError'); } return real.call(this, k, v); };
    localStorage.setItem('er.shelf.a', '1'); localStorage.setItem('er.locs.b', '1');
    const saved = store.set('er.book.X', { title: 'X' });
    const cachesGone = !localStorage.getItem('er.shelf.a') && !localStorage.getItem('er.locs.b');
    Storage.prototype.setItem = function (k, v) { if (k === 'er.book.Y') throw new DOMException('full', 'QuotaExceededError'); return real.call(this, k, v); };
    const saved2 = store.set('er.book.Y', { title: 'Y' });
    Storage.prototype.setItem = real;
    return { saved, cachesGone, x: !!localStorage.getItem('er.book.X'), saved2 };
  });
  await page.waitForTimeout(200);
  ok(r.saved && r.cachesGone && r.x, 'storage full: the caches Kitab can make again go, and the reading data is saved');
  ok(r.saved2 === false && /space on this phone is full/.test(await page.textContent('#toast')), 'still full: Kitab says so instead of losing it quietly');
  ok(!errs.length, 'no errors ' + errs.join('|'));
  await b.close(); process.exitCode = fails.length ? 1 : 0;
})();
