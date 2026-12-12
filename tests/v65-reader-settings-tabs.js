// 1.52: Aa has two tabs. Page is the same for every book; Text shows what this kind of book can change (text settings
// for an EPUB or text book, Zoom / PDF view / Trim for a PDF in its pages). Set-once switches live in More › Reading.
const { chromium } = require('playwright');
const { APP } = require('./helpers');
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true }); const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await ctx.route(/\/books\//, (r) => r.fulfill({ status: 200, contentType: 'text/plain', body: Array.from({ length: 40 }, (_, i) => 'Paragraph ' + i + ' of a plain story, long enough to fill a page of the reader.').join('\n\n') }));
  await page.addInitScript(() => {
    localStorage.clear(); localStorage.setItem('er.repos', '[]');
    window.Android = { listBooks() { return JSON.stringify([{ name: 'Story.txt', size: 1, added: 1 }]); }, canSpeak() { return false; }, setKeepScreenOn() {}, setBrightness() {}, setVolumeKeys() {}, setFullscreen() {}, setBarColor() {}, stopSpeaking() {}, setSecure() {}, appVersion() { return 0; },
      httpGet(id, url) { setTimeout(() => App.onHttp({ id, status: 404, url, body: '' }), 20); } };
  });
  const fails = []; const ok = (c, w) => { console.log((c ? 'PASS ' : 'FAIL ') + w); if (!c) fails.push(w); };
  const vis = (sel) => page.isVisible(sel);
  await page.goto(APP); await page.waitForTimeout(400);
  await page.addStyleTag({ content: '#toast{opacity:0!important}' });

  // More › Reading holds the set-once switches
  await page.click('#navbar [data-tab=more]'); await page.waitForTimeout(200);
  ok(await vis('#readingCard [data-setting=tapZones]') && await vis('#readingCard [data-setting=volumeKeys]') && await vis('#readingCard [data-setting=keepAwake]') && await vis('#readingCard [data-setting=fullscreen]'),
    'More › Reading has tap edges, volume keys, keep screen on, full screen');
  await page.click('#readingCard [data-setting=volumeKeys]');
  ok(await page.evaluate(() => App.settings.volumeKeys === false), 'a switch there changes the setting');

  // open a text book, then Aa
  await page.evaluate(() => App.openBook('Story.txt')); await page.waitForTimeout(900);
  await page.evaluate(() => App.toggleUi && App.toggleUi(true)); await page.waitForTimeout(200);
  await page.click('#settingsBtn'); await page.waitForTimeout(400);
  ok(await page.evaluate(() => $('#settingsPanel [data-stab=page]').classList.contains('on')), 'Aa opens on the Page tab');
  ok(await vis('#themeSwatches') && await vis('[data-setting=flow]') && await vis('[data-setting=brightness]') && await vis('#ttsBtn'), 'Page: theme, layout, brightness, listen');
  ok(!(await vis('[data-setting=pdfMode]')), 'an EPUB or text book has no Original pages switch (it has no pages of paper)');
  ok(!(await vis('#fontSizeVal')) && !(await vis('#settingsPanel [data-setting=tapZones]')), 'Page has no text settings, and the set-once switches are folded away');
  await page.click('#settingsPanel .more-set summary'); await page.waitForTimeout(200);
  ok(await vis('#settingsPanel [data-setting=tapZones]'), 'Page turning, screen opens in place, so you never leave the book');
  ok(await page.evaluate(() => !document.querySelector('#settingsPanel [data-setting=volumeKeys]').checked), 'and shows the same setting as More (volume keys off)');

  await page.click('#settingsPanel [data-stab=text]'); await page.waitForTimeout(200);
  ok(await vis('#fontSizeVal') && await vis('[data-setting=font]') && await vis('[data-setting=measure]') && await vis('#textPreview'), 'Text (text book): size, font, line length and a preview');
  ok(!(await vis('#themeSwatches')) && !(await vis('#zoomLabel')) && !(await vis('[data-setting=pdfMode]')), 'Text has no theme, no PDF controls');
  const before = await page.evaluate(() => getComputedStyle($('#textPreview')).fontSize);
  await page.click('[data-step=fontSize][data-d="1"]'); await page.click('[data-step=fontSize][data-d="1"]'); await page.waitForTimeout(200);
  const after = await page.evaluate(() => getComputedStyle($('#textPreview')).fontSize);
  ok(parseFloat(after) === parseFloat(before) + 2, `the preview follows text size (${before} → ${after})`);
  await page.click('[data-setting=font] [data-v=mono]'); await page.waitForTimeout(150);
  ok(/mono/i.test(await page.evaluate(() => getComputedStyle($('#textPreview')).fontFamily)), 'and the font');
  await page.screenshot({ path: 'shots/v65-text.png' });

  // closing and opening Aa again starts on Page
  await page.evaluate(() => App.closePanels()); await page.waitForTimeout(300);
  await page.evaluate(() => App.toggleUi && App.toggleUi(true)); await page.click('#settingsBtn'); await page.waitForTimeout(300);
  ok(await vis('#themeSwatches') && !(await vis('#fontSizeVal')), 'opening Aa again starts on Page');
  await page.screenshot({ path: 'shots/v65-page.png' });

  // a PDF in its pages: Text shows Zoom, PDF view, Trim, and no font settings
  await page.evaluate(() => { document.body.classList.add('is-pdf'); document.body.classList.remove('pdf-reflow'); App.settingsTab('text'); });
  ok(await vis('#zoomLabel') && await vis('[data-setting=pdfTrim]') && !(await vis('#fontSizeVal')) && !(await vis('[data-setting=pdfMode]')), 'Text (PDF, original pages): zoom and trim; no font');
  await page.evaluate(() => App.settingsTab('page'));
  ok(await vis('[data-setting=pdfMode]') && /Original pages/.test(await page.textContent('[data-setting=pdfMode]')), 'Page (PDF): Original pages / Text only is the first thing, easy to find');
  await page.evaluate(() => App.settingsTab('text'));
  await page.evaluate(() => document.body.classList.add('pdf-reflow'));
  ok(await vis('#fontSizeVal') && !(await vis('#zoomLabel')), 'Text (PDF as text only): text settings');
  await page.evaluate(() => App.settingsTab('page'));
  ok(await vis('[data-setting=pdfMode]'), 'and the way back to the original pages is on Page');
  await page.evaluate(() => document.body.classList.remove('is-pdf', 'pdf-reflow'));

  // a book read online (photos of pages): just Page, no tab bar
  await page.evaluate(() => { document.body.classList.add('is-online'); App.settingsTab('text'); });
  ok(!(await vis('#settingsPanel .set-tabs')) && await vis('#themeSwatches') && !(await vis('#fontSizeVal')), 'Read now: only the Page settings, no empty Text tab');
  await page.evaluate(() => document.body.classList.remove('is-online'));

  ok(!errs.length, 'no errors ' + errs.join('|'));
  await b.close(); process.exitCode = fails.length ? 1 : 0;
})();
