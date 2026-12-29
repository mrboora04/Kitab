'use strict';
/*
 * Book formats: the one list of the kinds of files Kitab opens (the Android side keeps the same list in
 * Formats.java), and the readers for the formats that are not PDF or EPUB:
 *   FB2 and FB2 in a zip (FictionBook, common for free books), HTML, Markdown  -> TextReader, like a TXT book
 *   CBZ (comics: a zip of pictures)                                              -> ComicReader
 */

/** kind: which reader opens it. The longest matching ending wins (".fb2.zip" before ".zip"). */
const BOOK_FORMATS = [
  { ext: 'pdf', kind: 'pdf', label: 'PDF' },
  { ext: 'epub', kind: 'epub', label: 'EPUB' },
  { ext: 'txt', kind: 'text', label: 'TXT' },
  { ext: 'fb2', kind: 'fb2', label: 'FB2' },
  { ext: 'fb2.zip', kind: 'fb2zip', label: 'FB2' },
  { ext: 'cbz', kind: 'comic', label: 'CBZ' },
  { ext: 'html', kind: 'html', label: 'HTML' },
  { ext: 'htm', kind: 'html', label: 'HTML' },
  { ext: 'xhtml', kind: 'html', label: 'HTML' },
  { ext: 'md', kind: 'markdown', label: 'MD' },
  { ext: 'markdown', kind: 'markdown', label: 'MD' },
];

/** The format of a file name, or null when Kitab does not open it. */
function bookFormat(name) {
  const lower = String(name || '').toLowerCase();
  let best = null;
  for (const f of BOOK_FORMATS) if (lower.endsWith('.' + f.ext) && (!best || f.ext.length > best.ext.length)) best = f;
  return best;
}

/** The name without its format ending: "Leonardo.fb2.zip" -> "Leonardo". */
function stripBookExt(name) {
  const f = bookFormat(name);
  return f ? name.slice(0, -(f.ext.length + 1)) : name;
}

async function fetchBookBytes(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('This book file is missing from the phone. Remove it from the library and add it again.');
  return new Uint8Array(await res.arrayBuffer());
}

/** Text in UTF-8 unless it says otherwise (an XML or HTML file names its encoding) or does not read as UTF-8. */
function decodeText(bytes, declared) {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  const named = declared || (/encoding=["']([\w-]+)["']/i.exec(head) || /<meta[^>]+charset=["']?([\w-]+)/i.exec(head) || [])[1];
  if (named && !/^utf-?8$/i.test(named)) { try { return new TextDecoder(named.toLowerCase()).decode(bytes); } catch (e) { /* unknown name */ } }
  const text = new TextDecoder('utf-8').decode(bytes);
  if ((text.match(/\uFFFD/g) || []).length > text.length / 1000) return new TextDecoder('windows-1252').decode(bytes);
  return text;
}

/* ---------------- making a book's HTML safe to show ---------------- */

/**
 * Keeps the parts of a page that make up a book (headings, paragraphs, lists, tables, emphasis, pictures that
 * are inside the file) and drops everything else: scripts, styles, forms, frames, outside pictures, and links
 * out of the book (Kitab opens no web pages). The result is built in an inert document, so nothing runs.
 */
const SafeHtml = {
  KEEP: new Set(['p', 'br', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'em', 'i', 'strong', 'b', 'u', 's', 'del', 'ins', 'sub', 'sup', 'small', 'mark',
    'blockquote', 'pre', 'code', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'hr', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption',
    'figure', 'figcaption', 'img', 'span', 'div', 'section', 'article', 'aside', 'header', 'footer', 'main', 'nav', 'cite', 'q', 'abbr', 'a']),
  DROP: new Set(['script', 'style', 'link', 'meta', 'title', 'head', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'form', 'input',
    'button', 'select', 'textarea', 'svg', 'math', 'canvas', 'video', 'audio', 'source', 'track', 'noscript', 'template', 'base']),

  /** Copies node's children into out (an element of doc), keeping only what is allowed. */
  copy(node, out, doc) {
    for (const c of Array.from(node.childNodes)) {
      if (c.nodeType === 3) { out.appendChild(doc.createTextNode(c.data)); continue; }
      if (c.nodeType !== 1) continue;
      const tag = c.localName.toLowerCase();
      if (this.DROP.has(tag)) continue;
      if (!this.KEEP.has(tag)) { this.copy(c, out, doc); continue; }      // an unknown wrapper: keep what is inside
      let el;
      if (tag === 'a') {
        const href = c.getAttribute('href') || '';
        el = doc.createElement(/^#[\w.:-]+$/.test(href) ? 'a' : 'span');     // only jumps inside the book stay links
        if (el.localName === 'a') el.setAttribute('href', href);
      } else if (tag === 'img') {
        const src = c.getAttribute('src') || '';
        if (!/^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,/i.test(src) || /^data:image\/svg/i.test(src)) {
          const alt = c.getAttribute('alt');
          if (alt) out.appendChild(doc.createTextNode(`[${alt}]`));
          continue;
        }
        el = doc.createElement('img');
        el.setAttribute('src', src);
        el.setAttribute('alt', c.getAttribute('alt') || '');
      } else {
        el = doc.createElement(tag);
      }
      const id = c.getAttribute('id') || c.getAttribute('name');
      if (id && /^[\w.:-]{1,80}$/.test(id)) el.setAttribute('id', id);
      for (const a of ['colspan', 'rowspan']) { const v = c.getAttribute(a); if (v && /^\d{1,3}$/.test(v)) el.setAttribute(a, v); }
      out.appendChild(el);
      if (tag !== 'img') this.copy(c, el, doc);
    }
  },

  /** Safe HTML of a parsed body (or any element). */
  of(root) {
    const doc = inertDoc(), box = doc.createElement('div');
    this.copy(root, box, doc);
    // words and pictures loose at the top (not in a paragraph) are gathered into paragraphs, so none are lost
    const BLOCK = /^(p|h[1-6]|blockquote|pre|ul|ol|dl|hr|table|figure|div|section|article|aside|header|footer|main|nav)$/;
    let run = null;
    for (const c of Array.from(box.childNodes)) {
      if (c.nodeType === 1 && BLOCK.test(c.localName)) { run = null; continue; }
      if (c.nodeType === 3 && !c.data.trim()) { if (run) run.appendChild(c); continue; }
      if (!run) { run = doc.createElement('p'); box.insertBefore(run, c); }
      run.appendChild(c);
    }
    return box;
  },
};

/**
 * A text source for TextReader from a block of safe HTML: split into parts at the big headings (so long books stay
 * fast), with a contents list from the headings. Same shape as textSource().
 */
function htmlSource(box, meta) {
  const sections = [], toc = [];
  let cur = [], size = 0, n = 0;
  const flush = () => { if (cur.length) { sections.push(cur.join('\n')); cur = []; size = 0; } };
  // the top-level blocks; a page that is one big wrapper is opened up so its headings can split it
  let blocks = Array.from(box.children);
  while (blocks.length === 1 && /^(div|section|article|main)$/.test(blocks[0].localName) && blocks[0].children.length > 1) blocks = Array.from(blocks[0].children);
  if (!blocks.length && box.textContent.trim()) blocks = [box];
  for (const el of blocks) {
    const head = /^h[1-3]$/.test(el.localName) ? el : null;
    const len = el.textContent.length;
    if (head && size > 3000) flush();
    if (head && head.textContent.trim()) {
      if (!head.id) head.id = 'k' + (n++);
      toc.push({ label: head.textContent.replace(/\s+/g, ' ').trim().slice(0, 120), level: Number(head.localName[1]) - 1 > 1 ? 2 : Number(head.localName[1]) - 1, loc: { s: sections.length, anchor: head.id } });
    }
    cur.push(el.outerHTML);
    size += len;
    if (size > 40000) flush();
  }
  flush();
  if (!sections.length) sections.push('<p class="notice">This file is empty.</p>');
  // a jump to an anchor in another part: the part it is in
  const where = (id) => sections.findIndex((h) => h.includes(`id="${id}"`));
  return Object.assign({ count: sections.length, weights: sections.map((s) => s.length), load: async (i) => sections[i], toc, where }, meta || {});
}

/* ---------------- HTML ---------------- */

async function htmlBookSource(url) {
  const text = decodeText(await fetchBookBytes(url));
  const d = new DOMParser().parseFromString(text, 'text/html');
  const title = (d.querySelector('title') || {}).textContent || '';
  const author = (d.querySelector('meta[name=author]') || { getAttribute: () => '' }).getAttribute('content') || '';
  return htmlSource(SafeHtml.of(d.body || d.documentElement), { title: title.trim(), author: author.trim() });
}

/* ---------------- Markdown ---------------- */

/** Markdown to HTML: headings, paragraphs, lists, quotes, code, rules, emphasis. Raw HTML in it is shown as text. */
function markdownToHtml(md) {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  const inline = (s) => esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (m, alt) => (alt ? `[${alt}]` : ''))
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, '<strong>$2</strong>')
    .replace(/(^|[^\w*])\*(?=\S)(.+?)(?<=\S)\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/(^|[^\w_])_(?=\S)(.+?)(?<=\S)_(?!\w)/g, '$1<em>$2</em>')
    .replace(/~~(.+?)~~/g, '<s>$1</s>');
  let i = 0, para = [];
  const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } };
  while (i < lines.length) {
    const ln = lines[i];
    let m;
    if (/^\s*$/.test(ln)) { flushPara(); i++; continue; }
    if ((m = /^\s*(```|~~~)/.exec(ln))) {                       // fenced code
      flushPara();
      const fence = m[1], code = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence)) code.push(lines[i++]);
      i++;
      out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
      continue;
    }
    if ((m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(ln))) { flushPara(); out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); i++; continue; }
    if (i + 1 < lines.length && para.length === 0 && /^\s*(=+|-+)\s*$/.test(lines[i + 1]) && ln.trim() && !/^\s*[-*+]\s/.test(ln)) {   // Title\n=====
      out.push(lines[i + 1].trim()[0] === '=' ? `<h1>${inline(ln.trim())}</h1>` : `<h2>${inline(ln.trim())}</h2>`);
      i += 2;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(ln)) { flushPara(); out.push('<hr>'); i++; continue; }
    if (/^\s*>/.test(ln)) {
      flushPara();
      const q = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ''));
      out.push(`<blockquote>${markdownToHtml(q.join('\n'))}</blockquote>`);
      continue;
    }
    if ((m = /^\s*([-*+]|\d{1,9}[.)])\s+/.exec(ln))) {
      flushPara();
      const ordered = /\d/.test(m[1]), items = [];
      while (i < lines.length && /^\s*([-*+]|\d{1,9}[.)])\s+/.test(lines[i])) {
        let item = lines[i++].replace(/^\s*([-*+]|\d{1,9}[.)])\s+/, '');
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*+]|\d{1,9}[.)])\s+/.test(lines[i])) item += ' ' + lines[i++].trim();
        items.push(`<li>${inline(item)}</li>`);
      }
      out.push(ordered ? `<ol>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`);
      continue;
    }
    if (/^( {4}|\t)/.test(ln) && !para.length) {                // indented code
      const code = [];
      while (i < lines.length && (/^( {4}|\t)/.test(lines[i]) || !lines[i].trim())) code.push(lines[i++].replace(/^( {4}|\t)/, ''));
      out.push(`<pre><code>${esc(code.join('\n').replace(/\n+$/, ''))}</code></pre>`);
      continue;
    }
    para.push(ln.trim());
    i++;
  }
  flushPara();
  return out.join('\n');
}

async function markdownBookSource(url) {
  const md = decodeText(await fetchBookBytes(url));
  const doc = inertDoc(), box = doc.createElement('div');
  box.innerHTML = markdownToHtml(md);              // made only of escaped text and the tags above
  const h1 = box.querySelector('h1');
  return htmlSource(box, { title: h1 ? h1.textContent.trim() : '' });
}

/* ---------------- FB2 (FictionBook) ---------------- */

/** An FB2 book: its sections become parts, its titles the contents, its pictures and notes are kept. */
function fb2Source(bytes) {
  const xml = decodeText(bytes);
  const d = new DOMParser().parseFromString(xml, 'application/xml');
  if (d.querySelector('parsererror') || !d.documentElement || d.documentElement.localName !== 'FictionBook') throw new Error('This FB2 file is damaged');
  const kids = (el, name) => Array.from(el ? el.children : []).filter((c) => c.localName === name);
  const one = (el, path) => { let x = el; for (const p of path.split('/')) { x = x && kids(x, p)[0]; } return x || null; };
  const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
  const href = (el) => (el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || el.getAttribute('l:href') || el.getAttribute('xlink:href') || el.getAttribute('href') || '');

  // pictures are stored inside the file, as base64
  const pics = new Map();
  for (const b of kids(d.documentElement, 'binary')) {
    const type = (b.getAttribute('content-type') || '').toLowerCase();
    if (/^image\/(png|jpe?g|gif|webp)$/.test(type)) pics.set(b.getAttribute('id'), `data:${type};base64,${b.textContent.replace(/\s+/g, '')}`);
  }
  const ti = one(d.documentElement, 'description/title-info');
  const title = txt(one(ti, 'book-title'));
  const author = kids(ti, 'author').map((a) => [txt(one(a, 'first-name')), txt(one(a, 'middle-name')), txt(one(a, 'last-name'))].filter(Boolean).join(' ') || txt(one(a, 'nickname'))).filter(Boolean).join(', ');
  const coverImg = one(ti, 'coverpage/image');
  const cover = coverImg ? pics.get(href(coverImg).replace(/^#/, '')) || '' : '';

  const doc = inertDoc();
  const MAP = { p: 'p', emphasis: 'em', strong: 'strong', strikethrough: 's', sub: 'sub', sup: 'sup', code: 'code', subtitle: 'h4', 'text-author': 'p',
    epigraph: 'blockquote', cite: 'blockquote', poem: 'div', stanza: 'div', v: 'p', table: 'table', tr: 'tr', td: 'td', th: 'th', annotation: 'div' };
  let n = 0;
  const toc = [];
  // turns FB2 elements into HTML elements (only the ones above; anything else keeps just its text)
  const conv = (src, out, depth, sec) => {
    for (const c of Array.from(src.childNodes)) {
      if (c.nodeType === 3) { out.appendChild(doc.createTextNode(c.data)); continue; }
      if (c.nodeType !== 1) continue;
      const name = c.localName;
      if (name === 'section') {
        const box = doc.createElement('section');
        const id = c.getAttribute('id');
        if (id && /^[\w.:-]{1,80}$/.test(id)) box.setAttribute('id', id);
        out.appendChild(box);
        conv(c, box, depth + 1, sec);
      } else if (name === 'title') {
        const h = doc.createElement(depth <= 1 ? 'h2' : 'h3');
        h.setAttribute('id', 'f' + (n++));
        h.textContent = kids(c, 'p').map((p) => p.textContent.trim()).filter(Boolean).join(' · ') || c.textContent.trim();
        out.appendChild(h);
        if (h.textContent && depth >= 1 && depth <= 2 && !sec.notes) toc.push({ label: h.textContent.slice(0, 120), level: depth - 1, anchor: h.id, sec: sec.i });
      } else if (name === 'empty-line') {
        out.appendChild(doc.createElement('br'));
      } else if (name === 'image') {
        const src = pics.get(href(c).replace(/^#/, ''));
        if (src) { const img = doc.createElement('img'); img.setAttribute('src', src); img.setAttribute('alt', c.getAttribute('alt') || ''); out.appendChild(img); }
      } else if (name === 'a') {
        const h = href(c), a = doc.createElement(/^#[\w.:-]+$/.test(h) ? 'a' : 'span');
        if (a.localName === 'a') { a.setAttribute('href', h); if (c.getAttribute('type') === 'note') { const s = doc.createElement('sup'); a.appendChild(s); conv(c, s, depth, sec); out.appendChild(a); continue; } }
        out.appendChild(a);
        conv(c, a, depth, sec);
      } else if (MAP[name]) {
        const el = doc.createElement(MAP[name]);
        if (name === 'text-author') el.setAttribute('class', 'fb2-author');
        const id = c.getAttribute('id');
        if (id && /^[\w.:-]{1,80}$/.test(id)) el.setAttribute('id', id);
        out.appendChild(el);
        conv(c, el, depth, sec);
      } else {
        conv(c, out, depth, sec);
      }
    }
  };

  // the main body first (its sections are the parts of the book), then the notes
  const bodies = kids(d.documentElement, 'body');
  const main = bodies.find((b) => !b.getAttribute('name')) || bodies[0];
  const sections = [];
  const addPart = (els, depth, notes) => {
    const sec = { i: sections.length, notes };
    const box = doc.createElement('div');
    for (const el of els) {
      if (el.localName === 'section') {
        const s = doc.createElement('section');
        const id = el.getAttribute('id');
        if (id && /^[\w.:-]{1,80}$/.test(id)) s.setAttribute('id', id);
        box.appendChild(s);
        conv(el, s, depth, sec);
      } else {
        const tmp = doc.createElement('div');
        conv({ childNodes: [el] }, tmp, 0, sec);
        while (tmp.firstChild) box.appendChild(tmp.firstChild);
      }
    }
    if (box.textContent.trim() || box.querySelector('img')) sections.push(box.innerHTML);
  };
  if (main) {
    const front = Array.from(main.children).filter((c) => c.localName !== 'section');
    const parts = kids(main, 'section');
    if (front.length) addPart(front, 0);
    // a book of one big section holding chapters: the chapters are the parts
    const chapters = parts.length === 1 && kids(parts[0], 'section').length > 1 ? null : parts;
    if (chapters) for (const s of chapters) addPart([s], 1);
    else {
      const head = Array.from(parts[0].children).filter((c) => c.localName !== 'section');
      if (head.length) addPart(head, 0);
      for (const s of kids(parts[0], 'section')) addPart([s], 1);
    }
  }
  for (const b of bodies) {
    if (b === main) continue;
    const h = doc.createElement('h2');
    h.textContent = b.getAttribute('name') === 'notes' ? 'Notes' : 'More';
    addPart([b], 1, true);
    sections[sections.length - 1] = h.outerHTML + sections[sections.length - 1];
    toc.push({ label: h.textContent, level: 0, anchor: null, sec: sections.length - 1 });
  }
  if (!sections.length) sections.push('<p class="notice">This book has no text.</p>');
  const where = (id) => sections.findIndex((h) => h.includes(`id="${id}"`));
  return {
    count: sections.length, weights: sections.map((s) => s.length), load: async (i) => sections[i], where,
    toc: toc.map((t) => ({ label: t.label, level: t.level, loc: t.anchor ? { s: t.sec, anchor: t.anchor } : { s: t.sec } })),
    title, author, cover, lang: txt(one(ti, 'lang')),
  };
}

async function fb2BookSource(url, zipped) {
  let bytes = await fetchBookBytes(url);
  if (zipped) {
    const zip = await JSZip.loadAsync(bytes);
    const entry = Object.values(zip.files).find((f) => !f.dir && /\.fb2$/i.test(f.name));
    if (!entry) throw new Error('This zip file has no FB2 book inside');
    bytes = await entry.async('uint8array');
  }
  return fb2Source(bytes);
}

/** The text source for a book that TextReader shows, by its kind. */
async function bookTextSource(url, kind) {
  if (kind === 'fb2') return fb2BookSource(url, false);
  if (kind === 'fb2zip') return fb2BookSource(url, true);
  if (kind === 'html') return htmlBookSource(url);
  if (kind === 'markdown') return markdownBookSource(url);
  return textSource(url);
}

/* ---------------- CBZ comics ---------------- */

/**
 * A comic: a zip of pictures, one per page, in the order of their names (page2 before page10). Read page by page,
 * fitted to the screen, or in one long scroll. Pictures are unpacked when they come near, and let go after.
 */
class ComicReader {
  constructor(stage, app, url) {
    this.app = app;
    this.url = url;
    this.n = 1;
    this.pages = [];
    this.urls = new Map();
    this.wrap = document.createElement('div');
    this.wrap.className = 'scan-online comic';
    stage.appendChild(this.wrap);
    this.pz = new PictureZoom(this.wrap, () => (this.paged ? this.wrap.querySelector('.so-page') : null));
    attachGestures(this.wrap, app, () => this.paged && !this.pz.zoomed, { zoomed: () => this.pz.zoomed, dbl: (x, y) => this.pz.toggle(x, y) });
    this.wrap.addEventListener('scroll', () => this.onScroll(), { passive: true });
    this._resize = () => this.show();
    window.addEventListener('resize', this._resize);
  }

  get paged() { return this.app.settings.flow !== 'scroll'; }

  async open(loc) {
    this.wrap.innerHTML = '<div class="so-wait"><div class="spinner"></div></div>';
    const zip = await JSZip.loadAsync(await fetchBookBytes(this.url));
    const nat = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    this.pages = Object.values(zip.files)
      .filter((f) => !f.dir && /\.(jpe?g|png|gif|webp|avif|bmp)$/i.test(f.name) && !/(^|\/)(__MACOSX|\.)/.test(f.name))
      .sort(nat);
    if (!this.pages.length) throw new Error('This comic has no pictures inside');
    this.title = '';
    const info = zip.file(/(^|\/)ComicInfo\.xml$/i)[0];                // the title, when the comic says
    if (info) {
      try {
        const x = new DOMParser().parseFromString(await info.async('string'), 'application/xml');
        const t = x.querySelector('Title'), s = x.querySelector('Series');
        this.title = (t && t.textContent.trim()) || (s && s.textContent.trim()) || '';
        const w = x.querySelector('Writer');
        this.author = (w && w.textContent.trim()) || '';
      } catch (e) { /* no title */ }
    }
    this.n = clamp(loc && loc.page || 1, 1, this.pages.length);
    this.show();
  }

  /** A blob address for page n (unpacked once; only pages near the one you read are kept). */
  async picture(n) {
    if (this.urls.has(n)) return this.urls.get(n);
    const p = (async () => {
      const ext = (/\.(\w+)$/.exec(this.pages[n - 1].name) || [])[1].toLowerCase();
      const type = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp' }[ext];
      return URL.createObjectURL(new Blob([await this.pages[n - 1].async('uint8array')], { type }));
    })();
    this.urls.set(n, p);
    // keep about twenty pictures: the far ones are let go
    if (this.urls.size > 20) {
      for (const [k, v] of this.urls) {
        if (Math.abs(k - this.n) > 10) { this.urls.delete(k); v.then((u) => URL.revokeObjectURL(u)); }
        if (this.urls.size <= 20) break;
      }
    }
    return p;
  }

  show() {
    if (!this.pages.length) return;
    if (!this.paged) return this.showScroll();
    this.wrap.classList.remove('scroll');
    this.boxes = null;
    const box = document.createElement('div');
    box.className = 'so-page comic-page';
    box.innerHTML = '<div class="so-wait"><div class="spinner"></div></div><img alt="" draggable="false">';
    const img = box.querySelector('img'), n = this.n;
    const W = this.wrap.clientWidth || innerWidth, H = this.wrap.clientHeight || innerHeight;
    box.style.width = (W - 8) + 'px'; box.style.height = (H - 8) + 'px';
    img.onload = () => {
      const s = Math.min((W - 8) / img.naturalWidth, (H - 8) / img.naturalHeight);
      box.style.width = Math.round(img.naturalWidth * s) + 'px';
      box.style.height = Math.round(img.naturalHeight * s) + 'px';
      box.classList.add('loaded');
    };
    this.picture(n).then((u) => { if (this.n === n && box.isConnected) img.src = u; });
    this.wrap.innerHTML = '';
    this.wrap.appendChild(box);
    for (const k of [1, 2]) if (n + k <= this.pages.length) this.picture(n + k);   // the next pages are ready when you turn
    this.app.onRelocated();
  }

  showScroll() {
    const W = this.wrap.clientWidth || innerWidth;
    this.wrap.classList.add('scroll');
    this.wrap.innerHTML = '';
    if (this._io) this._io.disconnect();
    this._io = new IntersectionObserver((seen) => seen.forEach((e) => { if (e.isIntersecting) this.fillBox(e.target); }), { root: this.wrap, rootMargin: '1500px 0px' });
    this.boxes = this.pages.map((p, i) => {
      const box = document.createElement('div');
      box.className = 'so-page comic-page';
      box.style.width = (W - 8) + 'px';
      box.style.height = Math.round((W - 8) * 1.5) + 'px';          // until the picture says its real size
      box._n = i + 1;
      box.innerHTML = '<div class="so-wait"><div class="spinner"></div></div><img alt="" draggable="false">';
      this.wrap.appendChild(box);
      this._io.observe(box);
      return box;
    });
    this.scrollToPage(this.n);
  }

  fillBox(box) {
    if (box._filled) return;
    box._filled = true;
    const img = box.querySelector('img');
    img.onload = () => {
      const before = box.offsetHeight;
      box.style.height = Math.round(box.offsetWidth * img.naturalHeight / img.naturalWidth) + 'px';
      // a page above the one you read changed height: keep your place
      if (box._n < this.n) this.wrap.scrollTop += box.offsetHeight - before;
      box.classList.add('loaded');
    };
    this.picture(box._n).then((u) => { if (box.isConnected) img.src = u; });
  }

  onScroll() {
    if (this.paged || !this.boxes || this._scrolling || this._sraf) return;
    this._sraf = requestAnimationFrame(() => {
      this._sraf = 0;
      const y = this.wrap.scrollTop + this.wrap.clientHeight / 3;
      let k = this.n;
      while (k < this.boxes.length && this.boxes[k].offsetTop <= y) k++;
      while (k > 1 && this.boxes[k - 1].offsetTop > y) k--;
      if (k !== this.n) { this.n = k; this.app.onRelocated(); }
    });
  }

  scrollToPage(n) {
    this.n = clamp(n, 1, this.pages.length);
    this._scrolling = true;
    this.wrap.scrollTop = this.boxes[this.n - 1].offsetTop - 4;
    requestAnimationFrame(() => { this._scrolling = false; });
    this.app.onRelocated();
  }

  async next() {
    if (this.boxes) { const b = this.wrap.scrollTop; this.wrap.scrollTop += this.wrap.clientHeight * 0.9; return this.wrap.scrollTop !== b; }
    if (this.n >= this.pages.length) return false;
    this.n++; this.show(); return true;
  }

  async prev() {
    if (this.boxes) { const b = this.wrap.scrollTop; this.wrap.scrollTop -= this.wrap.clientHeight * 0.9; return this.wrap.scrollTop !== b; }
    if (this.n <= 1) return false;
    this.n--; this.show(); return true;
  }

  async goTo(loc) {
    const n = clamp(loc && loc.page || 1, 1, this.pages.length || 1);
    if (this.boxes) return this.scrollToPage(n);
    this.n = n; this.show();
  }

  goToProgress(f) { return this.goTo({ page: Math.round(f * (this.pages.length - 1)) + 1 }); }

  location() {
    const total = this.pages.length || 1;
    return { loc: { page: this.n }, progress: total > 1 ? (this.n - 1) / (total - 1) : 0, label: `Page ${this.n} of ${total}`, chapter: '' };
  }

  toc() { return []; }
  async visibleText() { return ''; }
  apply() { this.show(); }

  destroy() {
    window.removeEventListener('resize', this._resize);
    if (this._io) this._io.disconnect();
    for (const p of this.urls.values()) p.then((u) => URL.revokeObjectURL(u)).catch(() => {});
    this.urls.clear();
    this.wrap.remove();
  }
}
