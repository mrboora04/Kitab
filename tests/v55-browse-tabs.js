// 1.43: Browse has two tabs, Shelves and Sources. Sources are grouped by language (yours first), with a status dot and a pin.
const { SOURCES, APP } = require('./helpers');
const { chromium } = require('playwright'); const fs = require('fs');
const R = SOURCES + '/sources/';
const ext = Object.fromEntries(['internet-archive', 'open-library', 'wikisource', 'wikisource-de', 'wikisource-hi', 'digital-library-india', 'unglue-it'].map((id) => [id, { def: JSON.parse(fs.readFileSync(R + id + '.json', 'utf8')), repo: 'x', at: Date.now() }]));
(async () => {
  const b = await chromium.launch(); const page = await (await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })).newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.addInitScript((ext) => {
    if (!sessionStorage.getItem('s')) { localStorage.clear(); localStorage.setItem('er.repos', '[]'); localStorage.setItem('er.ext', JSON.stringify(ext)); localStorage.setItem('er.langs', '["en","hi"]'); sessionStorage.setItem('s', '1'); }
    window.Android = { listBooks() { return '[]'; }, canSpeak() { return false; }, setKeepScreenOn() {}, setBrightness() {}, setVolumeKeys() {}, setFullscreen() {}, setBarColor() {}, stopSpeaking() {}, setSecure() {}, appVersion() { return 0; },
      httpGet(id, url) { setTimeout(() => App.onHttp({ id, status: 404, url, body: '' }), 20); } };
  }, ext);
  const fails = []; const ok = (c, w) => { console.log((c ? 'PASS ' : 'FAIL ') + w); if (!c) fails.push(w); };
  await page.goto(APP); await page.waitForTimeout(400);
  await page.addStyleTag({ content: '#toast{opacity:0!important}' });
  await page.evaluate(() => { Sources.repos = [{ url: 'x' }]; Sources.indexes = { x: { sources: [], status: { checkedAt: new Date().toISOString(), sources: { 'wikisource-de': { working: false }, 'internet-archive': { working: true }, 'open-library': { working: null } } } } }; });
  await page.click('#navbar [data-tab=browse]'); await page.waitForTimeout(400);
  ok(await page.isVisible('#shelves') && !(await page.isVisible('#sourceList')), 'Browse opens on Shelves');
  await page.click('[data-btab=sources]'); await page.waitForTimeout(300);
  ok(!(await page.isVisible('#shelves')) && await page.isVisible('#sourceList'), 'the Sources tab shows the sources instead');
  // 1.54: a source with no books in your languages (German Wikisource) is left out until you ask for all of them
  ok(!(await page.evaluate(() => [...document.querySelectorAll('#sourceList .subhead')].some((h) => h.textContent === 'German'))), 'German is left out (your languages are English and Hindi)');
  await page.click('#srcShowAll'); await page.waitForTimeout(200);
  const g = await page.evaluate(() => [...document.querySelectorAll('#sourceList .subhead')].map((h) => h.textContent));
  ok(g[0] === 'Many languages' && g[1] === 'English' && g[2] === 'Hindi' && g.includes('German'), 'grouped by language, yours (English, Hindi) first: ' + g.join(', '));
  const dots = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#sourceList [data-src]')].map((r) => [r.dataset.src, (r.querySelector('.src-dot') || {}).className || ''])));
  ok(/ok/.test(dots['ext:internet-archive']) && /bad/.test(dots['ext:wikisource-de']) && /unk/.test(dots['ext:open-library']), 'a dot says working, not working, or could not be checked');
  await page.screenshot({ path: 'shots/v55-sources.png', fullPage: false });
  await page.click('#srcShowAll'); await page.waitForTimeout(200);
  // pin Hindi Wikisource
  await page.click('#sourceList [data-pin="ext:wikisource-hi"]'); await page.waitForTimeout(200);
  const g2 = await page.evaluate(() => ({ heads: [...document.querySelectorAll('#sourceList .subhead')].map((h) => h.textContent), first: document.querySelector('#sourceList [data-src]').dataset.src }));
  ok(g2.heads[0] === 'Pinned' && g2.first === 'ext:wikisource-hi', 'a pinned source goes to the top');
  // tapping a row opens the source; Back returns to the Sources tab
  await page.click('#sourceList [data-src="ext:unglue-it"] .src-text'); await page.waitForTimeout(600);
  ok(await page.isVisible('#feedView'), 'tapping a source opens it');
  await page.evaluate(() => Browse.back()); await page.waitForTimeout(300);
  ok(await page.isVisible('#sourceList'), 'Back returns to the Sources tab');
  await page.reload(); await page.waitForTimeout(500); await page.click('#navbar [data-tab=browse]'); await page.waitForTimeout(300);
  ok(await page.isVisible('#sourceList') && await page.evaluate(() => document.querySelector('#sourceList [data-src]').dataset.src) === 'ext:wikisource-hi', 'the tab and the pin are remembered');
  ok(!errs.length, 'no errors ' + errs.join('|'));
  await b.close(); process.exitCode = fails.length ? 1 : 0;
})();
