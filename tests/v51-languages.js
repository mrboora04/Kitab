// 1.39: languages are chosen once (several allowed). Browse, shelves and search follow them; no chip rows.
const { SOURCES, APP } = require('./helpers');
const { chromium } = require('playwright'); const fs = require('fs');
const R = SOURCES + '/';
const NEW = 'https://raw.githubusercontent.com/mrboora04/kitab-sources/main/';
const files = { [NEW + 'index.json']: fs.readFileSync(R + 'index.json', 'utf8'), [NEW + 'shelves.json']: fs.readFileSync(R + 'shelves.json', 'utf8'),
  [NEW + 'status.json']: JSON.stringify({ checkedAt: new Date().toISOString(), sources: {} }) };
for (const f of fs.readdirSync(R + 'sources')) files[NEW + 'sources/' + f] = fs.readFileSync(R + 'sources/' + f, 'utf8');
(async () => {
  const b = await chromium.launch(); const page = await (await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })).newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.addInitScript(({ files }) => {
    if (!sessionStorage.getItem('started')) { localStorage.clear(); localStorage.setItem('er.lang', '"hi"'); localStorage.setItem('er.ext', JSON.stringify({ 'internet-archive': { def: JSON.parse(files['https://raw.githubusercontent.com/mrboora04/kitab-sources/main/sources/internet-archive.json']), repo: 'https://raw.githubusercontent.com/mrboora04/kitab-sources/main/index.json', at: Date.now() } })); sessionStorage.setItem('started', '1'); }
    window.__asked = [];
    const many = (n, f) => Array.from({ length: n }, (_, i) => f(i + 1));
    window.Android = { listBooks() { return '[]'; }, canSpeak() { return false; }, setKeepScreenOn() {}, setBrightness() {}, setVolumeKeys() {}, setFullscreen() {}, setBarColor() {}, stopSpeaking() {}, setSecure() {}, appVersion() { return 0; },
      httpGet(id, url) { __asked.push(url); const u = new URL(url); let body = files[url];
        const lang = /language%3A%28?(\w+)|language:\(?(\w+)/i.exec(decodeURIComponent(url));
        const tag = lang ? (lang[1] || lang[2]) : (u.searchParams.get('languages') || 'any');
        if (!body) {
          if (u.host === 'gutendex.com') body = JSON.stringify({ count: 5, next: null, results: many(5, (i) => ({ id: i, title: `Gutenberg ${tag} ${u.searchParams.get('search') || u.searchParams.get('topic') || u.searchParams.get('sort')} ${i}`, authors: [], formats: {} })) });
          else if (u.pathname === '/advancedsearch.php') body = JSON.stringify({ response: { numFound: 5, docs: many(5, (i) => ({ identifier: tag + i, title: `Scan ${tag} ${i}` })) } });
          else if (u.host === 'openlibrary.org') body = JSON.stringify({ numFound: 3, docs: many(3, (i) => ({ key: '/works/OL' + i + 'W', title: 'OL ' + tag + ' ' + i, ia: ['x' + i] })) });
          else if (u.host === 'openstax.org') body = JSON.stringify({ meta: { total_count: 2 }, items: many(2, (i) => ({ id: i, title: 'Textbook ' + i })) });
          else if (/wikisource\.org$/.test(u.host)) body = JSON.stringify({ query: { searchinfo: { totalhits: 2 }, search: many(2, (i) => ({ pageid: i, title: u.host.slice(0, 2) + ' history book ' + i })) } });
        }
        setTimeout(() => App.onHttp({ id, status: body ? 200 : 404, url, body: body || '' }), 25); } };
  }, { files });
  const fails = []; const ok = (c, w) => { console.log((c ? 'PASS ' : 'FAIL ') + w); if (!c) fails.push(w); };
  await page.goto(APP); await page.waitForTimeout(400);
  await page.addStyleTag({ content: '#toast{opacity:0!important}' });
  ok(await page.evaluate(() => Browse.langs.join()) === 'hi', 'the language picked in an older version is kept (Hindi)');
  await page.click('#navbar [data-tab=browse]'); await page.waitForTimeout(500);
  ok(!(await page.$('.langbar')) && /Books in Hindi/.test(await page.textContent('#sourceView .langpick')), 'no chip row; a quiet line says "Books in Hindi"');
  // choose English and Hindi: English first (main), then Hindi
  await page.click('#sourceView .langpick'); await page.waitForSelector('#dialog:not(.hidden) .langlist');
  await page.click('.langlist [data-l=hi]');           // Hindi off
  await page.click('.langlist [data-l=en]');           // English on (main)
  await page.click('.langlist [data-l=hi]');           // Hindi on
  ok(/English\s*· main/.test(await page.textContent('.langlist')), 'the first language turned on is marked main');
  await page.screenshot({ path: 'shots/v51-picker.png' });
  await page.click('#dlgOk'); await page.waitForTimeout(2500);
  ok(await page.evaluate(() => JSON.stringify(store.get('er.langs'))) === '["en","hi"]', 'English and Hindi are remembered');
  ok(/Books in English, Hindi/.test(await page.textContent('#sourceView .langpick')), 'Browse says "Books in English, Hindi"');
  const shelves = await page.evaluate(() => [...document.querySelectorAll('#shelves .bshelf')].map((s) => s.querySelector('h3').textContent));
  ok(shelves[0] === 'In Hindi', 'a Hindi shelf comes first, then the English shelves: ' + shelves.join(', '));
  const hiShelf = await page.evaluate(() => [...document.querySelectorAll('#shelves .bshelf')][0].textContent);
  ok(/Scan hin/.test(hiShelf), 'the Hindi shelf has Hindi books');
  const second = await page.evaluate(() => [...document.querySelectorAll('#shelves .bshelf')][1].textContent);
  ok(/eng|en /.test(second) && !/hin/.test(second), 'the next shelf is in English');
  await page.screenshot({ path: 'shots/v51-browse.png' });
  // search: a library with both languages is asked in each; a German-only library is not asked
  await page.evaluate(() => { __asked.length = 0; });
  await page.fill('#globalQuery', 'history'); await page.keyboard.press('Enter'); await page.waitForTimeout(1800);
  const asked = await page.evaluate(() => __asked);
  const iaAsks = asked.filter((u) => u.includes('advancedsearch'));
  ok(iaAsks.length === 2 && iaAsks.some((u) => /eng/.test(decodeURIComponent(u))) && iaAsks.some((u) => /hin/.test(decodeURIComponent(u))), 'Free Scanned Books is searched in English and in Hindi');
  ok(!asked.some((u) => /de\.wikisource/.test(u)), 'a German-only library is not searched');
  const ia = await page.evaluate(() => { const g = [...document.querySelectorAll('.sgroup')].find((x) => /Free Scanned/.test(x.textContent)); return g ? [...g.querySelectorAll('.cap b')].map((x) => x.textContent) : []; });
  ok(ia.some((t) => /eng/.test(t)) && ia.some((t) => /hin/.test(t)), 'its row has both: ' + ia.slice(0, 4).join(', ') + '…');
  ok(!(await page.$('#feedLangs')), 'no language chips on the search page either');
  // More: the same choice
  await page.evaluate(() => Browse.back());
  await page.click('#navbar [data-tab=more]'); await page.waitForTimeout(300);
  ok(/English, Hindi/.test(await page.textContent('.langpick-now')), 'More → Languages shows English, Hindi');
  // after a restart, still English and Hindi
  await page.reload(); await page.waitForTimeout(500);
  ok(await page.evaluate(() => Browse.langs.join()) === 'en,hi', 'still English and Hindi after the app restarts');
  ok(!errs.length, 'no errors ' + errs.join('|'));
  await b.close(); process.exitCode = fails.length ? 1 : 0;
})();
