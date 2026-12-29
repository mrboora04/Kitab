// 1.55: Kitab opens more kinds of books: FB2 (and FB2 in a zip), CBZ comics, HTML and Markdown, besides PDF, EPUB and TXT.
// FB2: title, author, cover, chapters in the contents, notes that jump. HTML: safe (no scripts, no links out). CBZ: pages in order.
const { chromium } = require('playwright');
const { APP } = require('./helpers');
const JSZip = require('../assets/lib/jszip.min.js');
const PNG = (w, h) => {           // a plain picture of w x h, made with zlib
  const zlib = require('zlib');
  const crc = (buf) => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } c = 0xffffffff; for (const b of buf) c = t[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h, 200); for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
};
const cover = PNG(60, 90).toString('base64');
const fb2 = `<?xml version="1.0" encoding="windows-1251"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description><title-info><author><first-name>Anton</first-name><last-name>Chekhov</last-name></author><book-title>Short Stories</book-title><lang>en</lang>
<coverpage><image l:href="#cover.png"/></coverpage></title-info></description>
<body><title><p>Short Stories</p></title>
<section id="c1"><title><p>The Lady with the Dog</p></title>${'<p>It was said that a new person had appeared on the sea-front.</p>'.repeat(40)}<p>See the note<a l:href="#n1" type="note">1</a>.</p><empty-line/><poem><stanza><v>A line of verse</v></stanza></poem></section>
<section id="c2"><title><p>The Bet</p></title>${'<p>It was a dark autumn night. The old banker was walking up and down his study.</p>'.repeat(40)}</section>
</body>
<body name="notes"><section id="n1"><title><p>1</p></title><p>The note text, far away.</p></section></body>
<binary id="cover.png" content-type="image/png">${cover}</binary>
</FictionBook>`;
// the file says windows-1251: a Cyrillic word must read right
const fb2Bytes = Buffer.from(fb2.replace('A line of verse', 'A line of verse \u0434\u0430').replace(/[\u0430-\u044f]/g, (c) => String.fromCharCode(0xe0 + c.charCodeAt(0) - 0x430)), 'latin1');
const html = `<!doctype html><html><head><title>A Web Book</title><meta name="author" content="Jane Doe"><script>window.hacked = 1</script><style>p{color:red}</style></head>
<body><h1>A Web Book</h1><p onclick="window.hacked=2">First <b>bold</b> words and <a href="https://example.com/out">a link out</a>.</p><img src="https://example.com/x.png" alt="outside picture">
<iframe src="https://example.com"></iframe><h2 id="two">Chapter Two</h2><p>More text in chapter two.</p><form><input value="x"></form></body></html>`;
const md = `# Notes on Reading\n\nSome *soft* and **strong** words, \`code\`, and a [link](https://example.com).\n\n## Lists\n\n- one\n- two\n\n1. first\n2. second\n\n> A quote\n\n\`\`\`\n<script>alert(1)</script>\n\`\`\`\n\n<b>raw html stays text</b>\n`;

(async () => {
  const zip = new JSZip();
  // page names out of order on purpose: page2 comes before page10
  for (const n of [10, 2, 1]) zip.file(`Comic/page${n}.png`, PNG(80 + n, 120));
  zip.file('ComicInfo.xml', '<?xml version="1.0"?><ComicInfo><Title>Moon Cat</Title><Writer>Ana</Writer></ComicInfo>');
  zip.file('__MACOSX/._page1.png', 'x');
  const cbz = await zip.generateAsync({ type: 'nodebuffer' });
  const fz = new JSZip(); fz.file('Chekhov.fb2', fb2Bytes);
  const fb2zip = await fz.generateAsync({ type: 'nodebuffer' });
  const files = { 'Chekhov.fb2': fb2Bytes, 'Moon.cbz': cbz, 'Web.html': Buffer.from(html), 'Notes.md': Buffer.from(md), 'Zipped.fb2.zip': fb2zip };

  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true }); const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await ctx.route(/\/books\//, (r) => { const n = decodeURIComponent(r.request().url().split('/books/')[1].split('?')[0]); r.fulfill({ status: 200, contentType: 'application/octet-stream', body: files[n] }); });
  await ctx.route(/example\.com/, (r) => { errs.push('fetched outside: ' + r.request().url()); r.abort(); });
  await page.addInitScript((names) => {
    localStorage.clear(); localStorage.setItem('er.repos', '[]'); localStorage.setItem('er.seenHelp', 'true');
    window.Android = { listBooks() { return JSON.stringify(names.map((name, i) => ({ name, size: 1, added: i }))); }, canSpeak() { return false; }, setKeepScreenOn() {}, setBrightness() {}, setVolumeKeys() {}, setFullscreen() {}, setBarColor() {}, stopSpeaking() {}, setSecure() {}, appVersion() { return 0; },
      httpGet(id, url) { setTimeout(() => App.onHttp({ id, status: 404, url, body: '' }), 20); } };
  }, Object.keys(files));
  const fails = []; const ok = (c, w) => { console.log((c ? 'PASS ' : 'FAIL ') + w); if (!c) fails.push(w); };
  await page.goto(APP); await page.waitForTimeout(500);
  await page.addStyleTag({ content: '#toast{opacity:0!important}' });

  ok(await page.evaluate(() => [bookFormat('A.fb2.zip').kind, bookFormat('b.CBZ').kind, bookFormat('c.htm').kind, bookFormat('d.md').kind, bookFormat('e.mobi')].join() === 'fb2zip,comic,html,markdown,'), 'the one list of formats knows each ending (and that MOBI is not one yet)');
  ok(await page.evaluate(() => prettyName('Short_Stories.fb2.zip')) === 'Short Stories', 'a book name loses its ending, even a double one');

  // FB2
  await page.evaluate(() => App.openBook('Chekhov.fb2')); await page.waitForTimeout(1200);
  ok(await page.evaluate(() => App.reader instanceof TextReader), 'an FB2 book opens as text you can resize');
  ok(await page.evaluate(() => App.meta.title === 'Short Stories' && App.meta.author === 'Anton Chekhov'), 'with its title and author');
  await page.waitForTimeout(500);
  ok(await page.evaluate(() => /^data:image\/jpeg/.test(App.meta.cover || '')), 'and its cover from inside the file');
  const toc = await page.evaluate(() => App.reader.toc().map((t) => t.label));
  ok(toc.includes('The Lady with the Dog') && toc.includes('The Bet') && toc.includes('Notes'), 'the contents list its chapters and the notes: ' + toc.join(', '));
  await page.evaluate(() => App.reader.goTo(App.reader.toc().find((t) => t.label === 'The Lady with the Dog').loc)); await page.waitForTimeout(400);
  ok(/sea-front/.test(await page.textContent('#stage')), 'a chapter opens from the contents');
  ok(/A line of verse да/.test(await page.evaluate(() => App.reader.tv.textContent)), 'a book in windows-1251 reads right (да)');
  await page.evaluate(() => App.reader.tv.querySelector('a[href="#n1"]').click()); await page.waitForTimeout(500);
  ok(/The note text, far away/.test(await page.textContent('#stage')), 'tapping a note number jumps to the note, in another part of the book');

  // FB2 in a zip
  await page.evaluate(() => App.closeBook()); await page.waitForTimeout(200);
  await page.evaluate(() => App.openBook('Zipped.fb2.zip')); await page.waitForTimeout(1200);
  ok(await page.evaluate(() => App.reader instanceof TextReader && App.meta.title === 'Short Stories'), 'an FB2 book in a zip opens the same way');

  // HTML
  await page.evaluate(() => App.closeBook()); await page.waitForTimeout(200);
  await page.evaluate(() => App.openBook('Web.html')); await page.waitForTimeout(1000);
  const h = await page.evaluate(() => ({ text: App.reader.tv.textContent, html: App.reader.tv.innerHTML, title: App.meta.title, author: App.meta.author, hacked: window.hacked }));
  ok(h.title === 'A Web Book' && h.author === 'Jane Doe', 'an HTML book has its page title and author');
  ok(/First bold words/.test(h.text) && /<b>bold<\/b>/.test(h.html), 'its text and emphasis show');
  ok(!h.hacked && !/<script|<style|<iframe|<form|<input|onclick|https:\/\/example/i.test(h.html), 'scripts, styles, frames, forms, outside pictures and links out are gone');
  ok(/a link out/.test(h.text) && /\[outside picture\]/.test(h.text), 'a link out keeps its words, an outside picture its description');
  ok(await page.evaluate(() => App.reader.toc().some((t) => t.label === 'Chapter Two')), 'its headings make the contents');

  // Markdown
  await page.evaluate(() => App.closeBook()); await page.waitForTimeout(200);
  await page.evaluate(() => App.openBook('Notes.md')); await page.waitForTimeout(1000);
  const m = await page.evaluate(() => ({ html: App.reader.tv.innerHTML, text: App.reader.tv.textContent, title: App.meta.title }));
  ok(m.title === 'Notes on Reading' && /<h1[^>]*>Notes on Reading/.test(m.html), 'a Markdown file: its first heading is the title');
  ok(/<em>soft<\/em>/.test(m.html) && /<strong>strong<\/strong>/.test(m.html) && /<code>code<\/code>/.test(m.html) && /<li>one<\/li>/.test(m.html) && /<ol>/.test(m.html) && /<blockquote>/.test(m.html), 'emphasis, code, lists and quotes');
  ok(!/<script|<b>raw/.test(m.html) && /<script>alert\(1\)<\/script>/.test(m.text) && /raw html stays text/.test(m.text), 'HTML written in it is shown as text, never run');

  // CBZ
  await page.evaluate(() => App.closeBook()); await page.waitForTimeout(200);
  await page.evaluate(() => App.openBook('Moon.cbz')); await page.waitForTimeout(1500);
  ok(await page.evaluate(() => App.reader instanceof ComicReader && App.reader.pages.length === 3), 'a CBZ comic opens with its 3 pages (not the Mac leftovers)');
  ok(await page.evaluate(() => App.reader.pages.map((p) => p.name.split('/').pop()).join() === 'page1.png,page2.png,page10.png'), 'in the order of their numbers: page2 before page10');
  ok(await page.evaluate(() => App.meta.title === 'Moon Cat' && App.meta.author === 'Ana'), 'with the title the comic gives');
  ok(await page.evaluate(() => { const i = document.querySelector('#stage .comic img'); return i && i.naturalWidth === 81; }), 'page 1 shows its picture');
  await page.evaluate(() => App.reader.next()); await page.waitForTimeout(400);
  ok(await page.evaluate(() => App.reader.location().loc.page === 2 && document.querySelector('#stage .comic img').naturalWidth === 82), 'turning shows page 2');
  ok(/Page 2 of 3/.test(await page.textContent('#progressLabel')), 'the slider says page 2 of 3');
  await page.evaluate(() => { App.settings.flow = 'scroll'; App.reader.apply(App.settings); }); await page.waitForTimeout(600);
  ok(await page.evaluate(() => document.querySelectorAll('#stage .comic .so-page').length === 3 && App.reader.location().loc.page === 2), 'the scroll layout shows the pages one under the other, still on page 2');
  await page.screenshot({ path: 'shots/v72-comic.png' });
  await page.evaluate(() => App.closeBook()); await page.waitForTimeout(300);
  ok(await page.evaluate(() => !!App.bookMeta('Moon.cbz').cover), 'the comic gets a cover in the library');

  // the library labels each book by its format
  await page.evaluate(() => App.renderLibrary && App.renderLibrary()); await page.waitForTimeout(300);
  ok(!errs.length, 'no errors ' + errs.join('|'));
  await b.close(); process.exitCode = fails.length ? 1 : 0;
})();
