// 1.54: Browse › Sources is one page. Your sources, then "More sources" from the source list with what each has, its
// languages and a + to add it. With languages chosen, sources without books in them are left out (one tap shows them).
// A sideways swipe moves between Shelves and Sources, and a tapped row answers the finger.
const { SOURCES, APP } = require('./helpers');
const { chromium } = require('playwright'); const fs = require('fs');
const R = SOURCES + '/sources/';
const index = JSON.parse(fs.readFileSync(SOURCES + '/index.json', 'utf8'));
// the languages of each source, as kitab-sources' build-index.mjs writes them (a store checkout older than that has none)
for (const e of index.sources) if (!e.langs) { const d = JSON.parse(fs.readFileSync(SOURCES + '/' + e.file, 'utf8')); e.langs = d.lang && d.lang !== 'multi' ? [d.lang] : Object.keys((d.langFilter && d.langFilter.values) || {}); e.blurb = d.blurb || ''; }
const ext = Object.fromEntries(['internet-archive', 'wikisource-de'].map((id) => [id, { def: JSON.parse(fs.readFileSync(R + id + '.json', 'utf8')), repo: 'https://raw.githubusercontent.com/mrboora04/kitab-sources/main/index.json', at: Date.now() }]));
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true }); const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.addInitScript((ext) => {
    localStorage.clear(); localStorage.setItem('er.ext', JSON.stringify(ext)); localStorage.setItem('er.langs', '["en"]');
    window.Android = { listBooks() { return '[]'; }, canSpeak() { return false; }, setKeepScreenOn() {}, setBrightness() {}, setVolumeKeys() {}, setFullscreen() {}, setBarColor() {}, stopSpeaking() {}, setSecure() {}, appVersion() { return 0; },
      httpGet(id, url) { setTimeout(() => App.onHttp({ id, status: 404, url, body: '' }), 20); } };
  }, ext);
  const fails = []; const ok = (c, w) => { console.log((c ? 'PASS ' : 'FAIL ') + w); if (!c) fails.push(w); };
  await page.goto(APP); await page.waitForTimeout(300);
  await page.addStyleTag({ content: '#toast{opacity:0!important}' });
  // the official list, as it is in the store checkout, served without the network
  await page.evaluate(([idx, files]) => {
    const OFF = OFFICIAL_REPO;
    Sources.repos = [{ url: OFF }];
    Sources.indexes[OFF] = Object.assign({ base: OFF, at: Date.now(), status: null, directory: [], packs: [] }, idx);
    const real = Opds.fetchText.bind(Opds);
    Opds.fetchText = async (url) => { const f = files[url.split('/main/')[1]]; return f != null ? { body: f, url } : real(url); };
  }, [index, Object.fromEntries(index.sources.map((e) => [e.file, fs.readFileSync(SOURCES + '/' + e.file, 'utf8')]))]);
  await page.click('#navbar [data-tab=browse]'); await page.waitForTimeout(300);

  // swipe left on Shelves: Sources
  const swipe = async (x0, x1, y = 700) => {
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y }] });
    for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (x1 - x0) * i / 6, y: y + 2 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(350);
  };
  await page.evaluate(() => Browse.setBtab('shelves'));
  await page.evaluate(() => { const s = document.createElement('div'); s.id = 'pad'; s.style.height = '900px'; $('#btabShelves').appendChild(s); });
  const tabsY = await page.evaluate(() => Math.round($('.btabs').getBoundingClientRect().top + 14));
  await swipe(330, 80, tabsY);
  ok(await page.evaluate(() => Browse.btab === 'sources') && await page.isVisible('#sourceList'), 'a swipe to the left on Shelves opens Sources');
  // on a shelf of covers that can still scroll, the swipe scrolls the shelf instead
  await page.evaluate(() => Browse.setBtab('shelves'));
  await page.evaluate(() => { const r = document.createElement('div'); r.id = 'wide'; r.style.cssText = 'overflow-x:auto;white-space:nowrap;position:fixed;left:0;right:0;top:300px;height:120px;z-index:99'; r.innerHTML = '<div style="display:inline-block;width:1600px;height:100px;background:#ccc"></div>'; $('#btabShelves').appendChild(r); });
  await swipe(330, 80, 350);
  ok(await page.evaluate(() => Browse.btab === 'shelves' && $('#wide').scrollLeft > 0), 'a swipe on a shelf that can still scroll scrolls the shelf');
  await page.waitForTimeout(10);
  await page.evaluate(() => { $('#wide').remove(); Browse.setBtab('sources'); });
  await swipe(80, 330, tabsY);
  ok(await page.evaluate(() => Browse.btab === 'shelves'), 'a swipe to the right goes back to Shelves');
  await page.evaluate(() => Browse.setBtab('sources'));

  const rows = await page.evaluate(() => ({ mine: [...document.querySelectorAll('#sourceList [data-src]')].map((r) => r.dataset.src), more: [...document.querySelectorAll('#sourceList [data-add]')].map((r) => r.dataset.add), heads: [...document.querySelectorAll('#sourceList .subhead')].map((h) => h.textContent) }));
  ok(rows.mine.includes('ext:internet-archive') && rows.mine.includes('ext:gutenberg'), 'your sources are listed');
  ok(!rows.mine.includes('ext:wikisource-de'), 'German Wikisource is left out: it has no English books');
  ok(rows.heads.some((h) => /More sources/.test(h)) && rows.more.includes('open-library') && rows.more.includes('wikisource'), `sources not added yet are on the same page (${rows.more.length})`);
  ok(!rows.more.includes('wikisource-fr') && !rows.more.includes('internet-archive'), 'without the French-only ones, and without the ones you have');
  const ol = await page.textContent('#sourceList [data-add="open-library"]');
  ok(/English/.test(ol), 'each says which languages it has: ' + ol.replace(/\s+/g, ' ').trim().slice(0, 90));
  const btnText = await page.textContent('#srcShowAll');
  ok(/without books in English/.test(btnText), 'a button says how many are left out: ' + btnText);
  await page.click('#srcShowAll'); await page.waitForTimeout(200);
  ok(await page.evaluate(() => !!document.querySelector('#sourceList [data-src="ext:wikisource-de"]') && !!document.querySelector('#sourceList [data-add="wikisource-fr"]')), 'one tap shows them all');
  await page.click('#srcShowAll'); await page.waitForTimeout(200);
  await page.screenshot({ path: 'shots/v71-sources.png' });

  // + adds it: it becomes one of yours
  await page.click('#sourceList [data-addbtn="open-library"]'); await page.waitForTimeout(800);
  ok(await page.evaluate(() => !!Sources.installed['open-library'] && !!document.querySelector('#sourceList [data-src="ext:open-library"]') && !document.querySelector('#sourceList [data-add="open-library"]')), '+ adds Open Library to your sources');
  // tapping a row that is not added opens it to look around
  await page.click('#sourceList [data-add="wikisource"] .src-text'); await page.waitForTimeout(800);
  ok(await page.isVisible('#feedView') && !(await page.evaluate(() => !!Sources.installed.wikisource)), 'tapping a source not added yet opens it without adding it');
  await page.evaluate(() => Browse.back()); await page.waitForTimeout(300);

  // Manage sources no longer repeats the list
  await page.click('#goExt'); await page.waitForTimeout(300);
  ok(/Manage sources/.test(await page.textContent('#extView h1')) && !(await page.evaluate(() => /Available/.test($('#extList').textContent))), 'Manage sources keeps updates and your own library, not a second list');

  // a row answers the finger
  await page.click('#extView .backlink'); await page.waitForTimeout(300);
  ok(await page.evaluate(() => getComputedStyle(document.querySelector('#sourceList .source.srow')).transitionProperty.includes('transform')), 'rows have touch feedback');

  ok(!errs.length, 'no errors ' + errs.join('|'));
  await b.close(); process.exitCode = fails.length ? 1 : 0;
})();
