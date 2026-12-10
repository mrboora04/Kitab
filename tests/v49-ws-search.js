// 1.36: Wikisource search leaves out single chapters ("Book/Chapter 3"); a label on a plain cover does not hide the title.
const { SOURCES, APP } = require('./helpers');
const { chromium } = require('playwright'); const fs = require('fs');
const ws = JSON.parse(fs.readFileSync(SOURCES + '/sources/wikisource.json', 'utf8'));
(async () => {
  const b = await chromium.launch(); const page = await (await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })).newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.addInitScript((ws) => { localStorage.clear(); localStorage.setItem('er.repos', '[]');
    localStorage.setItem('er.ext', JSON.stringify({ wikisource: { def: ws, repo: 'x', at: Date.now() } }));
    window.__asked = [];
    window.Android = { listBooks() { return '[]'; }, canSpeak() { return false; }, setKeepScreenOn() {}, setBrightness() {}, setVolumeKeys() {}, setFullscreen() {}, setBarColor() {}, stopSpeaking() {}, setSecure() {}, appVersion() { return 0; },
      httpGet(id, url) { __asked.push(url); const u = new URL(url); let body = '';
        if (/wikisource/.test(u.host)) { const off = Number(u.searchParams.get('sroffset') || 0);
          const titles = off === 0 ? ['Frankenstein/Chapter 1', 'Frankenstein, or the Modern Prometheus (1818)', 'History of Oregon Literature/Chapter 23', 'The Last Man (Shelley)', 'Etymological Dictionary of the Gaelic Language/R']
            : off === 50 ? ['A/1', 'B/2', 'C/3'] : ['Valperga'];
          body = JSON.stringify({ query: { searchinfo: { totalhits: 160 }, search: titles.map((t, i) => ({ pageid: off + i, title: t, snippet: '' })) } }); }
        else body = JSON.stringify({ count: 0, results: [], response: { numFound: 0, docs: [] }, docs: [], numFound: 0, items: [] });
        setTimeout(() => App.onHttp({ id, status: 200, url, body }), 30); } }; }, ws);
  const fails = []; const ok = (c, w) => { console.log((c ? 'PASS ' : 'FAIL ') + w); if (!c) fails.push(w); };
  await page.goto(APP); await page.waitForTimeout(400);
  await page.addStyleTag({ content: '#toast{opacity:0!important}' });
  await page.evaluate(() => { delete Sources.installed.wikisource.def.search.match; });   // chapters first, on their own
  const f = await page.evaluate(() => Sources.load('ext:wikisource?op=search&q=frankenstein&page=1'));
  ok(f.entries.map((e) => e.title).join('|') === 'Frankenstein, or the Modern Prometheus (1818)|The Last Man (Shelley)', 'chapters ("…/Chapter 1") are left out: ' + f.entries.map((e) => e.title).join(', '));
  ok(await page.evaluate(() => __asked.some((u) => /srlimit=50/.test(u))), 'it asks for 50 results at a time');
  const f2 = await page.evaluate((n) => Sources.load(n), f.next);
  ok(f2.entries.length === 0 && !!f2.next, 'a page that was all chapters still leads to the next page');
  const f3 = await page.evaluate((n) => Sources.load(n), f2.next);
  ok(f3.entries.map((e) => e.title).join() === 'Valperga', 'which has books again');
  const g = await page.evaluate(() => { Sources.installed.wikisource.def.search.match = 'title';
    return ['The Bell Jar', 'Caroline\'s Dixieland Recipes', 'The Bells and the Jars', 'Bellamy Jarrow'].map((t) => Sources.titleHas(t, 'The Bell Jar')); });
  ok(g.join() === 'true,false,true,false', 'a search for "The Bell Jar" keeps only titles with both words (not "Bellamy Jarrow"): ' + g.join());
  const m = await page.evaluate(() => Sources.load('ext:wikisource?op=search&q=frankenstein&page=1'));
  ok(m.entries.map((e) => e.title).join() === 'Frankenstein, or the Modern Prometheus (1818)', 'with "match": "title", a book that only mentions the word in its text is left out: ' + m.entries.map((e) => e.title).join(', '));
  await page.click('#navbar [data-tab=browse]'); await page.waitForTimeout(300);
  await page.fill('#globalQuery', 'frankenstein'); await page.keyboard.press('Enter'); await page.waitForTimeout(2000);
  const pos = await page.evaluate(() => { const box = document.createElement('div'); box.className = 'shelf-row'; box.innerHTML = Browse.rowHtml({ title: 'History of Oregon Literature', authors: [], formats: [], _sourceName: 'Wikisource' }, 0); document.querySelector('#feedList').prepend(box); const c = box.querySelector('.gbook .cover.badged'); if (!c) return null; const bd = c.querySelector('.badge').getBoundingClientRect(), t = c.querySelector('.gt').getBoundingClientRect(); return { badgeBottom: Math.round(bd.bottom), titleTop: Math.round(t.top), titles: [...document.querySelectorAll('#feedList .gbook .cap b')].map((x) => x.textContent) }; });
  ok(pos && pos.titleTop >= pos.badgeBottom, 'the title on a plain cover starts under the library label: ' + JSON.stringify(pos));
  await page.screenshot({ path: 'shots/v49-search.png' });
  ok(!errs.length, 'no errors ' + errs.join('|'));
  await b.close(); process.exitCode = fails.length ? 1 : 0;
})();
