'use strict';
/*
 * Three readers share one small interface used by app.js:
 *   open(loc)            show the book at a saved location (or the start)
 *   next() / prev()      turn a page (or scroll a screen)
 *   goTo(loc)            jump to a location from location(), toc() or a bookmark
 *   goToProgress(f)      jump to a fraction 0..1 of the book
 *   location()           { loc, progress, label, chapter } for the current position
 *   toc()                [{ label, level, loc }]
 *   visibleText()        text on screen, for read-aloud
 *   search(q, hit, progress, alive)   find q in the whole book: hit({ loc, label, text, s, e, order }) per match
 *   apply(settings)      re-layout after a settings change
 *   destroy()
 * They call app.onRelocated() whenever the position changes and app.onTap(xFraction)
 * on a tap that is not a text selection.
 */

const FONTS = {
  serif: '"Noto Serif", Georgia, "Times New Roman", serif',
  sans: 'Roboto, "Noto Sans", system-ui, sans-serif',
  mono: '"Roboto Mono", "Droid Sans Mono", "Courier New", monospace',
};
FONTS.casual = '"Coming Soon", casual, "Comic Neue", "Comic Sans MS", cursive';
FONTS.book = FONTS.serif;

pdfjsLib.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js';
// useWorkerFetch: false keeps all loading on the page, where the app's request handler sees it.
/** Load a PDF in pieces (the app serves byte ranges) instead of reading the whole file first. */

/**
 * Opens a PDF. Every network read happens on the main page (a phone's web view only serves the app's files there,
 * not to pdf.js's background worker). A small book is read whole. A big one is read in pieces, so it opens at once;
 * if that does not work on this phone, or stalls, the whole file is read instead, which always worked.
 */
async function openPdf(url) {
  const whole = async () => {
    const res = await fetch(url + (url.includes('?') ? '&' : '?') + 'plain=1');
    if (!res.ok) throw new Error('This book file is missing from the phone. Remove it from the library and add it again.');
    const data = new Uint8Array(await res.arrayBuffer());
    return pdfjsLib.getDocument(Object.assign({ data }, PDF_OPTS)).promise;
  };
  let task = null;
  try {
    const first = await fetch(url, { headers: { Range: 'bytes=0-262143' } });
    const m = first.status === 206 && /\/(\d+)\s*$/.exec(first.headers.get('Content-Range') || '');
    if (!m) {                                                  // pieces are not served: this answer is the whole file
      if (first.status !== 200) throw new Error('not served');
      return pdfjsLib.getDocument(Object.assign({ data: new Uint8Array(await first.arrayBuffer()) }, PDF_OPTS)).promise;
    }
    const total = Number(m[1]);
    const head = new Uint8Array(await first.arrayBuffer());
    if (total < 24e6) return await whole();                    // small: reading it all is quick
    const transport = new pdfjsLib.PDFDataRangeTransport(total, head);
    transport.requestDataRange = (begin, end) => {
      fetch(url, { headers: { Range: `bytes=${begin}-${end - 1}` } })
        .then((r) => { if (r.status !== 206 && r.status !== 200) throw new Error('piece failed'); return r.arrayBuffer(); })
        .then((buf) => transport.onDataRange(begin, new Uint8Array(buf)))
        .catch(() => { /* the watchdog below falls back to the whole file */ });
    };
    task = pdfjsLib.getDocument(Object.assign({ range: transport, length: total, disableAutoFetch: true, disableStream: true }, PDF_OPTS));
    return await Promise.race([
      (async () => {
        const doc = await task.promise;
        const page = await doc.getPage(1);
        await page.getOperatorList();                          // proves the pieces really arrive
        return doc;
      })(),
      new Promise((_, bad) => setTimeout(() => bad(new Error('slow')), 10000)),
    ]);
  } catch (e) {
    try { if (task) task.destroy(); } catch (x) { /* already gone */ }
    return whole();
  }
}

// isEvalSupported: false closes CVE-2024-4367 in pdf.js 3.x (a crafted font could run code in the app)
const PDF_OPTS = { cMapUrl: 'lib/cmaps/', cMapPacked: true, standardFontDataUrl: 'lib/standard_fonts/', useWorkerFetch: false, isEvalSupported: false };

/** PDF pages drawn by Android itself (much faster than pdf.js); a book Android cannot draw falls back to pdf.js. */
const NativePdf = {
  fails: new Map(),                 // book -> pages Android could not draw (in this opening of the book)
  reset(key) { this.fails.delete(key); },
  ok(key) {
    try { return !!(key && window.Android && Android.canRenderPdf && Android.canRenderPdf() && (this.fails.get(key) || 0) < 3); } catch (e) { return false; }
  },
  /** Page n of book `key`, `w` pixels wide, as a loaded <img>; null when Android could not draw it. */
  image(key, n, w) {
    return new Promise((resolve) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = () => { this.fails.set(key, (this.fails.get(key) || 0) + 1); resolve(null); };   // pdf.js draws this page; three failures: the whole book
      img.src = `render/${encodeURIComponent(key)}?p=${n}&w=${Math.max(64, Math.min(2400, Math.round(w)))}`;
    });
  },
};

/** A page drawn into a canvas of the viewport's size: by Android when it can, else by pdf.js. */
/**
 * Quiet: the background scan of a book waits while you touch the screen or a page is being drawn, so turning,
 * scrolling and jumping answer at once. Pages you are looking at are never held back.
 */
const Quiet = {
  at: 0,
  drawing: 0,
  touch() { this.at = Date.now(); },
  async wait(ms) {
    ms = ms || 700;
    for (let i = 0; i < 40 && (this.drawing > 0 || Date.now() - this.at < ms); i++) {     // never more than about 10 s
      await new Promise((r) => setTimeout(r, Math.max(60, Math.min(250, ms - (Date.now() - this.at)))));
    }
  },
};
['touchstart', 'touchmove', 'pointerdown', 'wheel', 'keydown'].forEach((t) => document.addEventListener(t, () => Quiet.touch(), { passive: true, capture: true }));

/**
 * Printed page numbers. A scanned book often prints its own numbers (106) on a page that is the 133rd in the file.
 * The PDF may say so itself (page labels); otherwise the numbers the scanner reads at the top or bottom of the pages
 * tell how far apart the two are. Kitab then shows "p. 106 (133 of 232)", and search results say "p. 106".
 */
const PrintedPages = {
  async fromPdf(pdf) {
    try {
      const l = await pdf.getPageLabels();
      if (l && l.length === pdf.numPages && l.some((x, i) => x && x !== String(i + 1))) return l;
    } catch (e) { /* none */ }
    return null;
  },

  /** The number printed alone on the first or last line of a scanned page, from the words the scanner kept. */
  numberOn(saved) {
    const m = saved && /<!--W:(\[.*?\])-->/s.exec(saved);
    if (!m) return null;
    let words;
    try { words = JSON.parse(m[1]); } catch (e) { return null; }
    if (words.length < 3) return null;
    const mid = (w) => (w[2] + w[4]) / 2, h = (w) => w[4] - w[2];
    const top = Math.min(...words.map(mid)), bottom = Math.max(...words.map(mid));
    const found = [];
    for (const w of words) {
      if (!/^\d{1,4}$/.test(w[0])) continue;
      const band = Math.max(8, h(w));
      if (Math.abs(mid(w) - top) <= band || Math.abs(mid(w) - bottom) <= band) found.push(Number(w[0]));
    }
    return found.length === 1 ? found[0] : null;
  },

  /** How far the file's page numbers run ahead of the printed ones, when enough scanned pages agree; else null. */
  guess(book, total) {
    const votes = new Map();
    let seen = 0;
    for (let n = 1; n <= total; n++) {
      const v = this.numberOn(ScanStore.get(book, n));
      if (v == null || v > n + 5) continue;
      seen++;
      votes.set(n - v, (votes.get(n - v) || 0) + 1);
    }
    let best = null, count = 0;
    for (const [off, c] of votes) if (c > count) { best = off; count = c; }
    return count >= 3 && count * 2 >= seen ? best : null;
  },

  /** The printed number of page n, or null when it is the same as n or not known. */
  of(meta, n) {
    if (!meta) return null;
    let p = null;
    if (meta.pageLabels) p = meta.pageLabels[n - 1] || null;
    else if (meta.pageOffset) p = n - meta.pageOffset >= 1 ? String(n - meta.pageOffset) : null;
    return p && p !== String(n) ? p : null;
  },

  /** "p. 106 (133 of 232)" or "Page 133 of 232". */
  where(meta, n, total) { const p = this.of(meta, n); return p ? `p. ${p} (${n} of ${total})` : `Page ${n} of ${total}`; },
  /** "p. 106" or "Page 133", for search results. */
  short(meta, n) { const p = this.of(meta, n); return p ? `p. ${p}` : `Page ${n}`; },
};

async function pageCanvas(page, vp, key) {
  const c = document.createElement('canvas');
  c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  if (NativePdf.ok(key)) {
    const img = await NativePdf.image(key, page.pageNumber, c.width);
    if (img) { ctx.drawImage(img, 0, 0, c.width, c.height); return c; }
  }
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  return c;
}

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** Text of a DOM range with a pause after headings and paragraphs, for text-to-speech. */
function rangeText(range) {
  const frag = range.cloneContents();
  frag.querySelectorAll('p, div, li, h1, h2, h3, h4, h5, h6, blockquote, tr, br').forEach((el) => el.after('\n'));
  return frag.textContent.replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '.\n').replace(/([.!?:;,])\./g, '$1').replace(/^\.\n/, '').trim();
}
const hasSelection = () => { const s = window.getSelection(); return s && String(s).trim().length > 0; };

/** Wraps a reader's content in the bordered "page" whose look comes from CSS (settings: page frame, line length). */
function makeFrame(stage, inner) {
  const frame = document.createElement('div');
  frame.className = 'page-frame';
  frame.appendChild(inner);
  stage.appendChild(frame);
  return frame;
}

/** Horizontal swipes turn pages; taps go to app.onTap. */
function attachGestures(el, app, canSwipe, opt) {
  opt = opt || {};
  let sx = 0, sy = 0, st = 0, multi = false;
  el.addEventListener('touchstart', (e) => {
    if (e.touches.length > 1) multi = true;
    else { multi = false; const t = e.changedTouches[0]; sx = t.clientX; sy = t.clientY; st = Date.now(); }
  }, { passive: true });
  el.addEventListener('touchend', (e) => {
    if (multi) return;                                // the end of a pinch is not a swipe
    const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
    if (canSwipe() && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - st < 800) {
      app.onSwipe(dx < 0 ? 1 : -1);
    }
  }, { passive: true });
  // with a double tap (zoom), a single tap waits a moment to be sure it is not the first of two
  let last = null, timer = 0;
  el.addEventListener('click', (e) => {
    if ((hasSelection() && !app.hlMode) || e.target.closest('a, button, input')) return;
    // zoomed in, a tap near an edge must not turn the page under you: it shows or hides the bars
    const tap = () => app.onTap(opt.zoomed && opt.zoomed() ? 0.5 : e.clientX / window.innerWidth, e);
    if (!opt.dbl) return tap();
    if (last && Date.now() - last.at < 320 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 40) {
      clearTimeout(timer); last = null;
      return opt.dbl(e.clientX, e.clientY);
    }
    last = { at: Date.now(), x: e.clientX, y: e.clientY };
    clearTimeout(timer);
    timer = setTimeout(() => { last = null; tap(); }, 260);
  });
}

/* Zoom for pages that are pictures (scanned pages read online, comics): pinch to zoom, drag to move around,
 * double-tap to zoom in on a spot and again to fit. Only the page zooms, never the app. A new page starts fitted.
 * page(): the page element on screen now (or null where zoom does not apply, such as the Scroll layout). */
class PictureZoom {
  constructor(el, page) {
    this.el = el;
    this.page = page;
    this.s = 1; this.x = 0; this.y = 0; this.on = null;
    let pinch = null, pan = null;
    const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const mid = (t) => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
    el.addEventListener('touchstart', (e) => {
      const p = this.current();
      if (!p) return;
      if (e.touches.length === 2) { pinch = { d: dist(e.touches), s: this.s, x: this.x, y: this.y, m: mid(e.touches) }; pan = null; }
      else if (e.touches.length === 1 && this.s > 1) pan = { cx: e.touches[0].clientX, cy: e.touches[0].clientY, x: this.x, y: this.y };
    }, { passive: true });
    el.addEventListener('touchmove', (e) => {
      if (pinch && e.touches.length === 2) {
        e.preventDefault();
        const m = mid(e.touches), k = clamp(pinch.s * dist(e.touches) / pinch.d, 1, 5) / pinch.s;
        const r = this.el.getBoundingClientRect(), ox = pinch.m.x - r.left - r.width / 2, oy = pinch.m.y - r.top - r.height / 2;
        // the spot under the fingers stays under them while they spread
        this.set(pinch.s * k, ox - (ox - pinch.x) * k + (m.x - pinch.m.x), oy - (oy - pinch.y) * k + (m.y - pinch.m.y));
      } else if (pan && e.touches.length === 1) {
        e.preventDefault();
        this.set(this.s, pan.x + e.touches[0].clientX - pan.cx, pan.y + e.touches[0].clientY - pan.cy);
      }
    }, { passive: false });
    el.addEventListener('touchend', (e) => {
      if (e.touches.length < 2) pinch = null;
      if (!e.touches.length) { pan = null; if (this.s < 1.05) this.set(1, 0, 0); }
    }, { passive: true });
  }

  /** The page now on screen; a different page than last time starts fitted. */
  current() {
    const p = this.page();
    if (p !== this.on) { this.on = p; this.s = 1; this.x = 0; this.y = 0; }
    return p;
  }

  get zoomed() { return !!this.current() && this.s > 1; }

  set(s, x, y) {
    const p = this.current();
    if (!p) return;
    this.s = clamp(s, 1, 5);
    // keep the page covering the screen: it cannot be pushed off further than its own overflow
    const w = p.offsetWidth * (this.s - 1) / 2 + Math.max(0, (p.offsetWidth * this.s - this.el.clientWidth) / 2 - p.offsetWidth * (this.s - 1) / 2);
    const h = p.offsetHeight * (this.s - 1) / 2 + Math.max(0, (p.offsetHeight * this.s - this.el.clientHeight) / 2 - p.offsetHeight * (this.s - 1) / 2);
    this.x = this.s > 1 ? clamp(x, -w, w) : 0;
    this.y = this.s > 1 ? clamp(y, -h, h) : 0;
    p.style.transform = this.s > 1 ? `translate(${this.x}px, ${this.y}px) scale(${this.s})` : '';
    p.classList.toggle('pz-on', this.s > 1);
  }

  /** Double tap: zoom in on that spot, or back to fit. */
  toggle(cx, cy) {
    if (!this.current()) return;
    if (this.s > 1) return this.set(1, 0, 0);
    const r = this.el.getBoundingClientRect(), k = 2.5;
    const ox = cx - r.left - r.width / 2, oy = cy - r.top - r.height / 2;
    this.set(k, -ox * (k - 1), -oy * (k - 1));
  }
}

/* Pinch on a PDF: the pages stretch under the fingers, and when the fingers lift the page is drawn again at that
 * size, so the text stays sharp. commit(factor) does the drawing. */
function attachPdfPinch(el, commit) {
  let pinch = null;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  el.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
      const r = el.getBoundingClientRect();
      pinch = { d: dist(e.touches), k: 1 };
      el.style.transformOrigin = `${(e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left}px ${(e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top}px`;
    }
  }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    pinch.k = dist(e.touches) / pinch.d;
    el.style.transform = `scale(${pinch.k})`;
  }, { passive: false });
  el.addEventListener('touchend', (e) => {
    if (!pinch || e.touches.length >= 2) return;
    const k = pinch.k;
    pinch = null;
    el.style.transform = '';
    if (Math.abs(k - 1) > 0.08) commit(k);
  }, { passive: true });
}

/* ======================================================================
 * TextReader: TXT files and the "Text only" view of PDFs.
 * The book is split into sections (chunks of HTML) so long books stay fast.
 * A location is { s: section, c: character offset in that section }.
 * ==================================================================== */
class TextReader {
  constructor(stage, app, source) {
    this.app = app;
    this.src = source;            // { count, weights[], load(i) -> html, toc[], pdf? }
    this.s = 0;
    this.page = 0;
    this.pages = 1;
    this.GAP = 48;
    this.wrap = document.createElement('div');
    this.tv = document.createElement('div');
    this.tv.className = 'tv';
    this.wrap.appendChild(this.tv);
    this.frame = makeFrame(stage, this.wrap);
    attachGestures(this.frame, app, () => this.paged);
    this.tv.addEventListener('click', (e) => {   // a link inside the book (a note, the contents): go there
      const a = e.target.closest('a[href^="#"]');
      if (!a) return;
      e.preventDefault();
      e.stopPropagation();
      const id = decodeURIComponent(a.getAttribute('href').slice(1));
      const here = this.tv.querySelector('#' + CSS.escape(id));
      const s = here ? Number(here.closest('.sec').dataset.s) : this.src.where ? this.src.where(id) : -1;
      if (s >= 0) this.show(s, { anchor: id });
    }, true);
    this.tv.addEventListener('click', (e) => {   // "Try again" on a page that could not be scanned
      const b = e.target.closest('[data-retry]');
      if (!b) return;
      e.stopPropagation();
      if (this.src.forget) this.src.forget(this.s);
      this.show(this.s, { c: 0 });
    });
    this.wrap.addEventListener('scroll', () => {
      if (this.paged) return;
      this.fill();                                   // keep the parts above and below loaded: one long scroll
      clearTimeout(this._st);
      this._st = setTimeout(() => app.onRelocated(), 120);
    });
    this._resize = () => this.relayout();
    window.addEventListener('resize', this._resize);
    const total = source.weights.reduce((a, b) => a + b, 0) || 1;
    this.before = source.weights.map((_, i) => source.weights.slice(0, i).reduce((a, b) => a + b, 0) / total);
    this.share = source.weights.map((w) => w / total);
  }

  get paged() { return this.app.settings.flow === 'paged'; }

  async open(loc) {
    this.setMode();
    await this.show(loc && loc.s || 0, loc || {});
  }

  setMode() {
    this.wrap.className = 'tv-wrap ' + (this.paged ? 'paged' : 'scroll');
    this.frame.className = 'page-frame ' + (this.paged ? 'paged' : 'scroll');
  }

  /* A book is split into parts ("sections"). Paged mode shows one part; scroll mode strings several together. */
  secHtml(s, html) {
    return `<div class="sec" data-s="${s}">${html || '<p class="notice">This part has no text.</p>'}\n<div class="sec-end"></div></div>`;
  }

  async show(s, at) {
    s = clamp(s, 0, this.src.count - 1);
    const token = (this._token = {});
    const loading = this.src.load(s);
    const SLOW = {};
    // A page that still has to be scanned shows its picture at once; the text replaces it when ready.
    const wait = !this.src.ready || this.src.ready(s) ? 5000 : 300;
    let html = await Promise.race([loading, new Promise((r) => setTimeout(() => r(SLOW), wait))]);
    if (token !== this._token) return;
    if (html === SLOW) {
      // Taking long: show the page picture now, swap in the text when it is ready. Nothing is blocked.
      const preview = this.src.preview ? await this.src.preview(s, at && at.page) : '';
      if (token !== this._token) return;
      this.s = s;
      this._wantPage = at && at.page;               // until the text is in, this is the page you are on
      this.tv.innerHTML = this.secHtml(s, `<div class="scan-wait"><p class="notice">📝 Turning this page into text… read the page meanwhile.</p>${preview}</div>`);
      this.secEl = this.tv.firstElementChild;
      this.layout();
      this.paged ? this.setPage(0) : (this.wrap.scrollTop = 0);
      this.app.onScanSlow && this.app.onScanSlow();
      this.app.onRelocated();
      loading.then(() => { if (token === this._token) this.show(s, at); });
      return;
    }
    this.s = s;
    this._wantPage = null;
    this.tv.innerHTML = this.secHtml(s, html);
    this.secEl = this.tv.firstElementChild;
    this.paint(this.secEl);
    this.layout();
    if (at.end) this.toEnd();
    else if (at.anchor) this.toAnchor(at.anchor);
    else this.toOffset(at.c || 0);
    if (!this.paged) await this.fill();
    this.app.onRelocated();
  }

  /** Scroll mode: load the next part before you reach the bottom, the previous one near the top, drop far ones. */
  async fill() {
    if (this.paged || this._filling || !this.tv.firstElementChild) return;
    this._filling = true;
    const token = this._token;
    try {
      const w = this.wrap;
      let last = this.tv.lastElementChild;
      while (Number(last.dataset.s) < this.src.count - 1 && w.scrollTop + w.clientHeight > w.scrollHeight - w.clientHeight * 1.5) {
        const n = Number(last.dataset.s) + 1;
        this.tv.insertAdjacentHTML('beforeend', '<p class="pmark loading-more">Loading…</p>');
        const html = await (this.src.quiet || this.src.load)(n);
        this.tv.querySelectorAll('.loading-more').forEach((e) => e.remove());
        if (token !== this._token || this.paged) return;
        this.tv.insertAdjacentHTML('beforeend', this.secHtml(n, html));
        last = this.tv.lastElementChild;
        this.paint(last);
      }
      const first = this.tv.firstElementChild;
      if (Number(first.dataset.s) > 0 && w.scrollTop < w.clientHeight * 0.75) {
        const n = Number(first.dataset.s) - 1;
        const html = await (this.src.quiet || this.src.load)(n);
        if (token !== this._token || this.paged) return;
        const before = w.scrollHeight;
        this.tv.insertAdjacentHTML('afterbegin', this.secHtml(n, html));
        this.paint(this.tv.firstElementChild);
        w.scrollTop += w.scrollHeight - before;     // keep the same words under your eyes
      }
      while (this.tv.children.length > 4) {
        const wr = w.getBoundingClientRect(), top = this.tv.firstElementChild, bottom = this.tv.lastElementChild;
        if (top.getBoundingClientRect().bottom < wr.top - w.clientHeight * 2) { const h = top.offsetHeight; top.remove(); w.scrollTop -= h; }
        else if (bottom.getBoundingClientRect().top > wr.bottom + w.clientHeight * 2) bottom.remove();
        else break;
      }
      if (!this.secEl || !this.secEl.isConnected) { this.secEl = this.tv.firstElementChild; this.s = Number(this.secEl.dataset.s); }
    } finally {
      this._filling = false;
      this.tv.querySelectorAll('.loading-more').forEach((e) => e.remove());
    }
  }

  layout() {
    if (this.paged) {
      const W = this.wrap.clientWidth, H = this.wrap.clientHeight;
      Object.assign(this.tv.style, { width: W + 'px', height: H + 'px', columnWidth: W + 'px', columnGap: this.GAP + 'px', transform: '' });
      this.pageW = W + this.GAP;
      const tvLeft = this.tv.getBoundingClientRect().left;
      const end = this.tv.querySelector('.sec-end').getBoundingClientRect().left;
      this.pages = Math.max(1, Math.floor((end - tvLeft + 1) / this.pageW) + 1);
    } else {
      Object.assign(this.tv.style, { width: '', height: '', columnWidth: '', columnGap: '', transform: '' });
    }
  }

  setPage(n) {
    this.page = clamp(n, 0, this.pages - 1);
    this.tv.style.transform = `translateX(${-this.page * this.pageW}px)`;
  }

  /* --- character offsets within the current part <-> DOM positions --- */
  textNodes(root) {
    const out = textNodesOf(root || this.secEl || this.tv);
    if (!root) this._len = out.length ? out[out.length - 1][1] + out[out.length - 1][0].length : 0;
    return out;
  }

  offsetOf(node, off) {
    for (const [n, pos] of this.textNodes()) if (n === node) return pos + off;
    return 0;
  }

  rangeAt(c) {
    const nodes = this.textNodes();
    for (let i = nodes.length - 1; i >= 0; i--) {
      const [n, pos] = nodes[i];
      if (pos <= c && n.data.trim()) {
        const r = document.createRange();
        const o = clamp(c - pos, 0, Math.max(0, n.length - 1));
        r.setStart(n, o); r.setEnd(n, Math.min(n.length, o + 1));
        return r;
      }
    }
    return null;
  }

  caretAt(x, y) {
    const r = document.caretRangeFromPoint ? document.caretRangeFromPoint(x, y) : null;
    if (r && this.tv.contains(r.startContainer) && r.startContainer.nodeType === 3) return r;
    return null;
  }

  /** Makes the part that contains `node` the current one (scroll mode has several on screen). */
  pick(node) {
    const el = node.nodeType === 3 ? node.parentElement : node;
    const sec = el && el.closest('.sec');
    if (sec && sec !== this.secEl) { this.secEl = sec; this.s = Number(sec.dataset.s); }
  }

  topRange() {
    const b = this.wrap.getBoundingClientRect();
    const top = this.paged ? b.top : Math.max(b.top, 0) + 28;
    for (let y = top + 4; y < b.bottom; y += 8) {
      for (const x of [b.left + 4, b.left + b.width / 3, b.left + b.width / 2]) {
        const r = this.caretAt(x, y);
        if (r) return r;
      }
    }
    return null;
  }

  bottomRange() {
    const b = this.wrap.getBoundingClientRect();
    for (let y = b.bottom - 4; y > b.top; y -= 8) {
      for (const x of [b.right - 4, b.right - b.width / 3, b.left + 4]) {
        const r = this.caretAt(x, y);
        if (r) return r;
      }
    }
    return null;
  }

  /** Character offset of the first word on screen. */
  topOffset() {
    const r = this.topRange();
    if (r) { this.pick(r.startContainer); return this.offsetOf(r.startContainer, r.startOffset); }
    if (this.paged) return this.page === 0 ? 0 : null;
    return null;
  }

  toOffset(c) {
    const r = this.rangeAt(c);
    if (!r) { this.paged ? this.setPage(0) : this.toRect(this.secEl.getBoundingClientRect()); return; }
    this.toRect(r.getBoundingClientRect());
  }

  toRect(rect) {
    if (this.paged) {
      this.tv.style.transform = '';
      const left = this.tv.getBoundingClientRect().left;
      this.setPage(Math.floor((rect.left - left + 2) / this.pageW));
    } else {
      this.wrap.scrollTop += rect.top - this.wrap.getBoundingClientRect().top - 30;
    }
  }

  toAnchor(id) {
    const el = this.tv.querySelector('#' + CSS.escape(id));
    if (!el) return this.toOffset(0);
    if (this.paged) this.tv.style.transform = '';
    this.toRect(el.getBoundingClientRect());
  }

  toEnd() {
    if (this.paged) this.setPage(this.pages - 1);
    else this.wrap.scrollTop += this.secEl.getBoundingClientRect().bottom - this.wrap.getBoundingClientRect().bottom;
  }

  /* --- navigation --- */
  async next() {
    if (this.paged) {
      if (this.page < this.pages - 1) { this.setPage(this.page + 1); this.app.onRelocated(); return true; }
      if (this.s < this.src.count - 1) { await this.show(this.s + 1, {}); return true; }
      return false;
    }
    const w = this.wrap;
    await this.fill();
    if (w.scrollTop + w.clientHeight < w.scrollHeight - 4) { w.scrollBy({ top: w.clientHeight - 60 }); return true; }
    return false;
  }

  async prev() {
    if (this.paged) {
      if (this.page > 0) { this.setPage(this.page - 1); this.app.onRelocated(); return true; }
      if (this.s > 0) { await this.show(this.s - 1, { end: true }); return true; }
      return false;
    }
    await this.fill();
    if (this.wrap.scrollTop > 0) { this.wrap.scrollBy({ top: -(this.wrap.clientHeight - 60) }); return true; }
    return false;
  }

  goTo(loc) { return this.show(loc.s || 0, loc); }

  goToProgress(f) {
    let s = 0;
    while (s < this.src.count - 1 && this.before[s + 1] <= f) s++;
    const inside = this.share[s] ? (f - this.before[s]) / this.share[s] : 0;
    return this.show(s, {}).then(async () => {
      if (this.paged) this.setPage(Math.round(inside * (this.pages - 1)));
      else { this.wrap.scrollTop += inside * this.secEl.offsetHeight; await this.fill(); }
      this.app.onRelocated();
    });
  }

  location() {
    if (!this.secEl) {                            // the first part is still loading
      return this._last || { loc: { s: this.s, c: 0 }, progress: this.before[this.s] || 0, label: 'Loading…', chapter: '' };
    }
    let c = this.topOffset();
    if (c == null) c = 0;
    if (this._len == null) this.textNodes();
    let inSection;
    if (this.paged) inSection = this.pages > 1 ? this.page / (this.pages - 1) : 0;
    else {
      const sr = this.secEl.getBoundingClientRect(), wr = this.wrap.getBoundingClientRect();
      inSection = clamp((wr.top + 28 - sr.top) / Math.max(1, sr.height), 0, 1);
    }
    const progress = this.before[this.s] + this.share[this.s] * inSection;
    const loc = { s: this.s, c };
    let label;
    if (this.src.pdf) {
      loc.page = this._wantPage || this.pdfPageAt(c);
      label = PrintedPages.where(this.app.meta, loc.page, this.src.pdf.numPages);
    } else {
      label = this.paged ? `Part ${this.s + 1}/${this.src.count} · page ${this.page + 1} of ${this.pages}` : `Part ${this.s + 1} of ${this.src.count}`;
    }
    return (this._last = { loc, progress, label, chapter: this.chapterAt(this.s, c, loc.page) });
  }

  pdfPageAt(c) {
    let page = this.s * this.src.perSection + 1;
    for (const m of this.secEl.querySelectorAll('.pmark[id]')) {
      const off = this.offsetOf(m.firstChild, 0);
      if (off <= c + 1) page = Number(m.id.slice(3));
    }
    return page;
  }

  chapterAt(s, c, page) {
    let label = '';
    for (const t of this.src.toc) {
      if (page != null ? t.loc.page > page : t.loc.s > s) break;
      if (page == null && t.loc.s === s && t.loc.anchor) {
        const el = this.secEl.querySelector('#' + CSS.escape(t.loc.anchor));
        if (el && el.firstChild && this.offsetOf(el.firstChild, 0) > c + 1) break;
      }
      label = t.label;
    }
    return label;
  }

  toc() { return this.src.toc; }

  async search(q, hit, progress, alive) {
    const n = this.src.count;
    for (let i = 0; i < n && alive(); i++) {
      if (this.src.ready && !this.src.ready(i)) { progress(i + 1, n); continue; }   // a scanned part with no text yet
      let html = '';
      try { html = await this.src.load(i); } catch (e) { html = ''; }
      if (!alive()) return;
      const d = inertDoc().createElement('div');
      d.innerHTML = html || '';
      const nodes = textNodesOf(d), text = nodes.map(([t]) => t.data).join('');
      const found = findAllIn(text, q);
      for (const [s, e] of found) {
        let label;
        if (this.src.pdf) {                                 // the page number from the page marks in the text
          let page = i * this.src.perSection + 1;
          for (const m of d.querySelectorAll('.pmark[id]')) {
            const r = nodes.find(([t]) => m.contains(t));
            if (r && r[1] <= s + 1) page = Number(m.id.slice(3));
          }
          label = PrintedPages.short(this.app.meta, page);
        } else label = this.src.count > 1 ? `Part ${i + 1}` : '';
        hit({ loc: { s: i, c: s }, label, text, s, e, order: i * 1e9 + s, n: e - s });
      }
      progress(i + 1, n);
      if (i % 4 === 3) await new Promise((r) => setTimeout(r));
    }
  }

  /** After a jump from search: mark the words found. */
  flash(h) {
    if (h.loc.s !== this.s) return;
    flashRange(rangeOver(this.textNodes(), h.loc.c, h.loc.c + (h.n || 1)));
  }

  async visibleText() {
    const a = this.topRange(), b = this.bottomRange();
    if (a && b && a.compareBoundaryPoints(Range.START_TO_START, b) <= 0) {
      const r = document.createRange();
      r.setStart(a.startContainer, a.startOffset);
      r.setEnd(b.startContainer, b.startOffset);
      const t = rangeText(r);
      if (t.trim()) return t;
    }
    return (this.secEl.textContent || '').slice(0, 1500).replace(/\s+/g, ' ').trim();
  }

  /* --- highlights: { id, s, a, b } character ranges inside part s --- */
  paint(sec) {
    const s = Number(sec.dataset.s);
    for (const h of this.app.highlights()) if (h.s === s && h.a != null) markRange(sec, h.a, h.b, h.id, h.c);
  }

  addMark(h) {
    const sec = this.tv.querySelector(`.sec[data-s="${h.s}"]`);
    if (sec) markRange(sec, h.a, h.b, h.id, h.c);
  }

  removeMark(id) { unmark(this.tv, id); }

  /** A tap that lands on an existing highlight: its id and where it is on screen. */
  markAt(x, y) {
    const hit = document.elementFromPoint(x, y);
    const mk = hit && hit.closest && hit.closest('mark.hl');
    if (!mk) return null;
    const r = mk.getBoundingClientRect();
    return { id: mk.dataset.h, rect: { top: r.top, bottom: r.bottom, left: r.left, right: r.right } };
  }

  /** Selects the sentence under the finger (the reader can then drag the handles to change it). */
  selectAt(x, y) {
    const r = this.caretAt(x, y);
    if (!r) return false;
    this.pick(r.startContainer);
    const block = r.startContainer.parentElement.closest('p, h2, li, blockquote');
    if (!block || !this.secEl.contains(block)) return false;
    const nodes = textNodesOf(block);
    const at = nodes.reduce((acc, [n, pos]) => (n === r.startContainer ? pos + r.startOffset : acc), 0);
    const [a, b] = sentenceAround(block.textContent, at);
    if (b <= a) return false;
    const range = document.createRange();
    for (const [n, pos] of nodes) if (a >= pos && a <= pos + n.length) { range.setStart(n, a - pos); break; }
    for (const [n, pos] of nodes) if (b >= pos && b <= pos + n.length) { range.setEnd(n, b - pos); break; }
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    return true;
  }

  /** The current selection, with where it is on screen (null when nothing is selected). */
  selectionInfo() {
    const h = this.selectionHighlight();
    if (!h) return null;
    const rg = window.getSelection().getRangeAt(0).getBoundingClientRect();
    return { h, rect: { top: rg.top, bottom: rg.bottom, left: rg.left, right: rg.right } };
  }

  clearSelection() { window.getSelection().removeAllRanges(); }

  /** The current text selection as a highlight (then the selection is cleared). */
  selectionHighlight() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
    const r = sel.getRangeAt(0);
    if (!this.tv.contains(r.startContainer) || r.startContainer.nodeType !== 3) return null;
    this.pick(r.startContainer);
    const a = this.offsetOf(r.startContainer, r.startOffset);
    const text = r.toString();
    let b = r.endContainer.nodeType === 3 && this.secEl.contains(r.endContainer) ? this.offsetOf(r.endContainer, r.endOffset) : (this.textNodes(), this._len);
    if (b <= a) return null;
    return { s: this.s, a, b, text: this.secEl.textContent.slice(a, b).replace(/\s+/g, ' ').trim() };
  }

  relayout() {
    const loc = this._last ? this._last.loc : { s: this.s };
    this.setMode();
    this.show(loc.s != null ? loc.s : this.s, loc);
  }

  apply() { this.relayout(); }

  destroy() {
    window.removeEventListener('resize', this._resize);
    this._token = null;
    this.frame.remove();
  }
}

/* ---------- small text helpers shared by the readers ---------- */
/* ---------------- searching a book ---------------- */
/** A document that never loads images or runs anything: book HTML is parsed here to be searched. */
function inertDoc() { return inertDoc.d || (inertDoc.d = document.implementation.createHTMLDocument('')); }

/** Every place q occurs in text, ignoring capitals, accents and extra spaces: [[start, end], ...] in text. */
function findAllIn(text, q) {
  const fold = (ch) => ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const want = Array.from(String(q)).map(fold).join('').replace(/\s+/g, ' ').trim();
  if (!want || !text) return [];
  let f = '';
  const at = [];                                   // at[k]: where folded character k came from in text
  for (let i = 0; i < text.length;) {
    const ch = String.fromCodePoint(text.codePointAt(i));
    let x = fold(ch);
    if (/^\s+$/.test(x)) { x = f.endsWith(' ') ? '' : ' '; }
    for (let k = 0; k < x.length; k++) { f += x[k]; at.push(i); }
    i += ch.length;
  }
  const out = [];
  for (let k = f.indexOf(want); k !== -1 && out.length < 2000; k = f.indexOf(want, k + want.length)) {
    const last = at[k + want.length - 1];
    out.push([at[k], last + String.fromCodePoint(text.codePointAt(last)).length]);
  }
  return out;
}

/** A range over characters [s, e) of the text nodes `nodes` ([[node, position], ...]). */
function rangeOver(nodes, s, e) {
  const doc = nodes.length ? nodes[0][0].ownerDocument : document;
  const r = doc.createRange();
  let started = false;
  for (const [n, pos] of nodes) {
    if (!started && s >= pos && s <= pos + n.length) { r.setStart(n, s - pos); started = true; }
    if (started && e > pos && e <= pos + n.length) { r.setEnd(n, e - pos); return r; }
  }
  return started ? r : null;
}

/** Marks a range for a moment (the words just found), where the browser can. */
function flashRange(range) {
  try {
    if (!range || !window.CSS || !CSS.highlights || typeof Highlight === 'undefined') return;
    CSS.highlights.set('found', new Highlight(range));
    clearTimeout(flashRange.t);
    flashRange.t = setTimeout(() => CSS.highlights.delete('found'), 2600);
  } catch (e) { /* not supported */ }
}

function textNodesOf(root) {
  const out = [];
  const w = (root.ownerDocument || document).createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let n, pos = 0;
  while ((n = w.nextNode())) { out.push([n, pos]); pos += n.length; }
  return out;
}

/** [start, end) of the sentence around character `at` of `text`. */
function sentenceAround(text, at) {
  let a = 0, b = text.length;
  const re = /[.!?…]["”’)\]]*\s+/g;
  let m;
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length;
    if (end <= at) a = end;
    else { b = m.index + m[0].trimEnd().length; break; }
  }
  while (a < b && /\s/.test(text[a])) a++;
  return [a, b];
}

/** Wraps characters [a, b) of `root`'s text in <mark class="hl" data-h="id">. */
function markRange(root, a, b, id, c) {
  for (const [n, pos] of textNodesOf(root)) {
    const start = Math.max(a, pos), end = Math.min(b, pos + n.length);
    if (start >= end || !n.data.slice(start - pos, end - pos).trim()) continue;
    let target = n;
    if (end < pos + n.length) target.splitText(end - pos);
    if (start > pos) target = target.splitText(start - pos);
    const m = (root.ownerDocument || document).createElement('mark');
    m.className = 'hl';
    m.dataset.h = id;
    if (c) m.dataset.c = c;
    target.parentNode.insertBefore(m, target);
    m.appendChild(target);
  }
}

function unmark(root, id) {
  root.querySelectorAll(`mark.hl[data-h="${id}"]`).forEach((m) => {
    const parent = m.parentNode;
    while (m.firstChild) parent.insertBefore(m.firstChild, m);
    m.remove();
    parent.normalize();
  });
}

/* ---------- TXT source ---------- */
async function textSource(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('This book file is missing from the phone. Remove it from the library and add it again.');
  const buf = await res.arrayBuffer();
  let text = new TextDecoder('utf-8').decode(buf);
  if ((text.match(/�/g) || []).length > text.length / 1000) text = new TextDecoder('windows-1252').decode(buf);
  text = text.replace(/\r\n?/g, '\n');

  // Paragraphs: blank-line separated, or one per line when the file has no blank lines.
  let paras = /\n\s*\n/.test(text) ? text.split(/\n\s*\n+/) : text.split('\n');
  paras = paras.map((p) => p.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean);
  const heading = /^(chapter|part|book|prologue|epilogue|introduction|preface|contents)\b.{0,60}$|^[IVXLC]{1,7}\.?$|^\d{1,3}\.?$/i;

  const sections = [], toc = [];
  let cur = [], size = 0;
  const flush = () => { if (cur.length) { sections.push(cur.join('\n')); cur = []; size = 0; } };
  for (const p of paras) {
    const isHead = p.length < 70 && heading.test(p);
    if (isHead && size > 4000) flush();
    if (isHead) {
      const id = 'h' + toc.length;
      toc.push({ label: p, level: 0, loc: { s: sections.length, anchor: id } });
      cur.push(`<h2 id="${id}">${esc(p)}</h2>`);
    } else {
      cur.push(`<p>${esc(p)}</p>`);
    }
    size += p.length;
    if (size > 40000) flush();
  }
  flush();
  if (!sections.length) sections.push('<p class="notice">This file is empty.</p>');
  return { count: sections.length, weights: sections.map((s) => s.length), load: async (i) => sections[i], toc };
}

/* ---------- PDF → reflowable text ---------- */
async function pdfPageHtml(page, n) {
  const tc = await page.getTextContent();
  const lines = [];
  let line = null;
  for (const it of tc.items) {
    if (!('str' in it)) continue;
    const x = it.transform[4], y = it.transform[5], h = Math.abs(it.transform[3]) || it.height || 10;
    if (!line || Math.abs(y - line.y) > h * 0.5) {
      line = { y, x, h, text: '', right: x };
      lines.push(line);
    }
    if (line.text && !line.text.endsWith(' ') && !it.str.startsWith(' ') && x - line.right > h * 0.15) line.text += ' ';
    line.text += it.str;
    line.right = x + (it.width || 0);
    line.h = Math.max(line.h, h);
    if (it.hasEOL) line = null;
  }
  const real = lines.filter((l) => l.text.trim());
  if (!real.length) return '';
  // drop a lone page number at the top or bottom
  const isNum = (l) => /^\s*(page\s*)?\d{1,4}\s*$/i.test(l.text);
  if (isNum(real[real.length - 1])) real.pop();
  if (real.length && isNum(real[0])) real.shift();
  if (!real.length) return '';

  const hs = real.map((l) => l.h).sort((a, b) => a - b);
  const bodyH = hs[Math.floor(hs.length / 2)];
  const gaps = [];
  for (let i = 1; i < real.length; i++) { const g = real[i - 1].y - real[i].y; if (g > 0) gaps.push(g); }
  gaps.sort((a, b) => a - b);
  const gap = gaps.length ? gaps[Math.floor(gaps.length / 2)] : bodyH * 1.2;
  const minX = Math.min(...real.map((l) => l.x));
  const maxR = Math.max(...real.map((l) => l.right));

  const out = [];
  let para = '';
  const flush = () => { if (para.trim()) out.push(`<p>${esc(para.trim())}</p>`); para = ''; };
  real.forEach((l, i) => {
    const t = l.text.replace(/\s+/g, ' ').trim();
    const prev = real[i - 1];
    if (l.h > bodyH * 1.3 && t.length < 90) { flush(); out.push(`<h2>${esc(t)}</h2>`); return; }
    const bigGap = prev && prev.y - l.y > gap * 1.45;
    const indent = l.x - minX > bodyH * 1.2;
    const prevShort = prev && prev.right < maxR - bodyH * 4 && /[.!?:"”’)]$/.test(prev.text.trim());
    if (bigGap || indent || prevShort) flush();
    if (para.endsWith('-') && /^[a-z]/.test(t)) para = para.slice(0, -1) + t;
    else para += (para ? ' ' : '') + t;
  });
  flush();
  return out.join('\n');
}

async function pdfToc(pdf, toLoc) {
  const toc = [];
  let outline = null;
  try { outline = await pdf.getOutline(); } catch (e) { /* no outline */ }
  async function walk(items, level) {
    for (const it of items || []) {
      try {
        let dest = it.dest;
        if (typeof dest === 'string') dest = await pdf.getDestination(dest);
        if (dest && dest[0] != null) {
          const idx = typeof dest[0] === 'object' ? await pdf.getPageIndex(dest[0]) : dest[0];
          toc.push({ label: it.title, level, loc: toLoc(idx + 1) });
        }
      } catch (e) { /* broken link */ }
      if (level < 2) await walk(it.items, level + 1);
    }
  }
  await walk(outline, 0);
  return toc;
}

/** True when the first pages of a PDF carry no real text, i.e. it is a scan. */
async function pdfLooksScanned(pdf) {
  // Look at pages spread through the book, not only the first ones: a library often adds a cover or a notice with
  // real text in front of a scan. It is a scan when most of the pages looked at have no real text.
  const N = pdf.numPages;
  const pick = new Set([1, 2, 3, 4, 0.2, 0.35, 0.5, 0.65, 0.8].map((x) => (x < 1 ? Math.round(x * N) : x)).filter((n) => n >= 1 && n <= N));
  let bare = 0;
  for (const i of pick) {
    const tc = await (await pdf.getPage(i)).getTextContent();
    if (tc.items.reduce((a, it) => a + (it.str || '').trim().length, 0) < 30) bare++;
  }
  return bare * 2 > pick.size;
}

/** Renders a page as a high-contrast greyscale image and reads it with OCR (results are cached on the phone). */
/**
 * Scanned text, saved for good: one small file per page inside the app (on Android), so a page is
 * scanned once and never again. In a desktop browser it falls back to localStorage.
 */
const ScanStore = {
  native() { return !!(window.Android && Android.getScan); },
  oldKey(book, n) { return `er.ocr3.${book}.${n}`; },
  get(book, n) {
    if (this.native()) {
      const v = Android.getScan(book, n);
      if (v != null) return v;
    }
    let old = null;
    try { old = localStorage.getItem(this.oldKey(book, n)); } catch (e) { /* none */ }
    if (old != null && this.native()) this.put(book, n, old);      // move older saves into the app's files
    return old;
  },
  put(book, n, html) {
    if (this.native()) {
      Android.saveScan(book, n, html);
      try { localStorage.removeItem(this.oldKey(book, n)); } catch (e) { /* fine */ }
    } else {
      try { localStorage.setItem(this.oldKey(book, n), html); } catch (e) { /* full */ }
    }
  },
  count(book) {
    if (this.native()) return Android.scanCount(book);
    try { return Object.keys(localStorage).filter((k) => k.startsWith(`er.ocr3.${book}.`)).length; } catch (e) { return 0; }
  },
  clear(book) {
    if (this.native() && Android.deleteScans) Android.deleteScans(book);
    WordStore.clearBook(book);
    try { Object.keys(localStorage).filter((k) => k.startsWith(`er.ocr3.${book}.`)).forEach((k) => localStorage.removeItem(k)); } catch (e) { /* fine */ }
  },
};

async function ocrPageHtml(pdf, n, key, onStatus, quiet, owner, force) {
  const hit = ScanStore.get(key, n);
  if (hit != null && !(force && !/<!--W:/.test(hit))) return hit;      // force: a page scanned before word positions were kept
  if (!quiet) onStatus(`Scanning page ${n} of ${pdf.numPages}…`);
  try {
    const html = await OCR.schedule(`${key}:${n}`, `page ${n}`, async (worker) => {
      const page = await pdf.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const render = async (width) => {
        const scale = Math.min(width / base.width, (width * 1.45) / base.height, 5);
        return pageCanvas(page, page.getViewport({ scale }), key);
      };
      // 1600 px wide is quick and enough for normal print. A page the scanner is unsure about (but not hopeless) gets one more
      // read from a sharper render (good scans carry detail that small print needs); the surer reading wins.
      let best = await OCR.read(await render(1600), worker);
      if (best.confidence < 72 && best.confidence >= 40) {   // below 40 it is a picture or a blank: a sharper look will not help
        const sharp = await OCR.read(await render(2600), worker);
        if (sharp.confidence > best.confidence) best = sharp;
      }
      // where the words are rides along as an invisible comment, so the original page can be selected too
      // "--" is written as -\u002d so a scanned word can never end the comment early (it is still the same JSON)
      return best.html + (best.words && best.words.length ? `<!--W:${JSON.stringify(best.words).replace(/--/g, '-\\u002d')}-->` : '');
    }, !quiet, owner);
    ScanStore.put(key, n, html);
    if (App.reader && App.reader.refreshText && App.name === key) App.reader.refreshText(n);
    return html;
  } catch (e) {
    return scanFailedHtml(n, e);                  // not saved, so it is tried again next time
  }
}

/** Where the words of a scanned page are (for selecting on the original page), kept on the phone. Separate from the page text. */
const WordStore = {
  key: (b, n) => `er.wd:${b}:${n}`,
  get(b, n) { try { const v = localStorage.getItem(this.key(b, n)); return v ? JSON.parse(v) : null; } catch (e) { return null; } },
  put(b, n, words) {
    const v = JSON.stringify(words), k = this.key(b, n);
    try { localStorage.setItem(k, v); } catch (e) {
      this.clearAll();                                  // out of room: start fresh, they are quick to make again
      try { localStorage.setItem(k, v); } catch (x) { /* give up quietly */ }
    }
  },
  clearBook(b) { try { Object.keys(localStorage).filter((k) => k.startsWith(`er.wd:${b}:`)).forEach((k) => localStorage.removeItem(k)); } catch (e) { /* ignore */ } },
  clearAll() { try { Object.keys(localStorage).filter((k) => k.startsWith('er.wd:')).forEach((k) => localStorage.removeItem(k)); } catch (e) { /* ignore */ } },
};

/** The words of one page and where they are: from the saved scan, else a quick words-only read (about half the work of a full scan). */
async function pageWords(pdf, n, key, high) {
  const hit = WordStore.get(key, n);
  if (hit) return hit;
  const saved = ScanStore.get(key, n), m = saved && /<!--W:(\[.*?\])-->/s.exec(saved);
  if (m) { try { return JSON.parse(m[1]); } catch (e) { /* read it again */ } }
  return OCR.schedule(`${key}:w${n}`, `words ${n}`, async (worker) => {
    const page = await pdf.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const c = await pageCanvas(page, page.getViewport({ scale: Math.min(1200 / base.width, 1740 / base.height) }), key);
    const { data } = await worker.recognize(c);
    const words = OCR.boxes(data, c);
    WordStore.put(key, n, words);
    return words;
  }, high, 'reader');
}

/** What a page that could not be scanned shows: the reason and Try again. */
function scanFailedHtml(n, e) {
  const reason = (e && e.reason) || 'the scanner stopped unexpectedly';
  return `<div class="scan-fail"><p><b>Couldn't scan page ${n} this time.</b><br>Reason: ${esc(reason)}. Kitab tried 3 times.</p>
    <p><button class="chip" data-retry="${n}">Try again</button></p></div>`;
}

/**
 * Text source for a PDF. With opts.ocr every page is read by OCR (scanned books);
 * otherwise the PDF's own text is used. opts.onStatus(msg|null) reports slow work.
 */
async function pdfTextSource(pdf, opts) {
  opts = opts || {};
  const onStatus = opts.onStatus || (() => {});
  const per = opts.scanned ? 1 : 6;   // scanned books: one page per part, each read by OCR as you go
  const count = Math.ceil(pdf.numPages / per);
  const cache = new Map();
  const pending = new Map();
  const toLoc = (page) => ({ s: Math.floor((page - 1) / per), anchor: 'pg-' + page, page });
  // Use the PDF's own text; a page without real text (a scan or a picture) is read with OCR instead.
  const pageHtml = async (n, status, quiet) => {
    if (!opts.scanned) {
      const html = await pdfPageHtml(await pdf.getPage(n), n);
      if (html.replace(/<[^>]+>/g, '').replace(/\s+/g, '').length >= 40) return html;
    }
    return ocrPageHtml(pdf, n, opts.key, status, quiet, 'reader');
  };
  const load = (i, silent) => {
    if (cache.has(i)) return Promise.resolve(cache.get(i));
    if (!pending.has(i)) pending.set(i, build(i, silent).finally(() => pending.delete(i)));
    else if (!silent) {                          // already being read ahead: move it to the front of the line
      for (let n = i * per + 1; n <= Math.min(pdf.numPages, (i + 1) * per); n++) OCR.promote(`${opts.key}:${n}`);
      onStatus('Scanning page…');
      return pending.get(i).finally(() => onStatus(null));
    }
    return pending.get(i);
  };
  // Read ahead only the next two parts of a scanned book, never the whole book.
  const ahead = (i) => { if (opts.scanned) for (const j of [i + 1, i + 2]) if (j < count && !cache.has(j)) load(j, true).catch(() => {}); };
  // While a page is being scanned you can already read its picture: the page you asked for, else the first two of the part.
  const previewHtml = async (i, want) => {
    const out = [];
    const from = want && want > i * per && want <= (i + 1) * per ? want : i * per + 1;
    for (let n = from; n <= Math.min(pdf.numPages, (i + 1) * per, from + 1); n++) {
      try {
        const page = await pdf.getPage(n);
        const c = await pageCanvas(page, page.getViewport({ scale: 720 / page.getViewport({ scale: 1 }).width }), opts.key);   // quick to draw
        out.push(`<img class="scan-preview" src="${c.toDataURL('image/jpeg', 0.7)}" alt="Page ${n}">`);
      } catch (e) { /* no preview */ }
    }
    return out.join('');
  };
  const build = async (i, silent) => {
    const status = silent ? () => {} : onStatus;
    const parts = [];
    let words = 0;
    try {
      for (let n = i * per + 1; n <= Math.min(pdf.numPages, (i + 1) * per); n++) {
        const html = await pageHtml(n, status, silent);
        words += html.length;
        const printed = PrintedPages.of(typeof App !== 'undefined' && App.name === opts.key ? App.meta : null, n);
        parts.push(`<div class="pmark" id="pg-${n}">— ${printed ? 'p. ' + esc(printed) : n} —</div>`, html);
      }
    } finally { status(null); }
    const hint = 'No readable text was found here. It may be a blank page or a picture — switch PDF view to Original to see it.';
    const html = words < 20 ? parts.join('\n') + `<p class="notice">${hint}</p>` : parts.join('\n');
    cache.set(i, html);
    if (cache.size > 8) cache.delete(cache.keys().next().value);
    return html;
  };
  return { count, weights: Array.from({ length: count }, (_, i) => Math.min(per, pdf.numPages - i * per)), load: (i) => load(i, false).then((h) => { if (!/scan-fail/.test(h)) ahead(i); return h; }), quiet: (i) => load(i, true),
    forget: (i) => cache.delete(i), preview: (i, want) => previewHtml(i, want),
    // true when part i can be shown at once (already saved, or a PDF with its own text)
    ready: (i) => cache.has(i) || !opts.scanned || ScanStore.get(opts.key, i * per + 1) != null,
    toc: await pdfToc(pdf, toLoc), pdf, perSection: per, toLoc };
}

/* ======================================================================
 * PdfPageReader: the PDF's original pages, rendered with PDF.js.
 * A location is { page }.
 * ==================================================================== */
class PdfPageReader {
  constructor(stage, app, pdf, outline) {
    this.app = app;
    this.pdf = pdf;
    this.outline = outline;
    this.page = 1;
    this.zoom = 1;
    this.crops = new Map();
    this.wrap = document.createElement('div');
    stage.appendChild(this.wrap);
    attachGestures(this.wrap, app, () => this.paged && this.zoom <= 1, { zoomed: () => this.zoom > 1, dbl: () => this.zoomTo(this.zoom > 1 ? 1 : 2) });
    attachPdfPinch(this.wrap, (k) => this.zoomTo(this.zoom * k));
    this.wrap.addEventListener('scroll', () => {
      if (this.paged) return;
      clearTimeout(this._st);
      this._st = setTimeout(() => this.trackScroll(), 100);
    });
    this._resize = () => this.relayout();
    window.addEventListener('resize', this._resize);
    // Press and hold: if the phone does not start a selection by itself, select the word under the finger
    const cancel = () => clearTimeout(this._lpT);
    this.wrap.addEventListener('touchstart', (e) => {
      cancel();
      if (e.touches.length !== 1) return;
      this._lp = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      this._lpT = setTimeout(() => this.longPress(), 650);
    }, { passive: true });
    this.wrap.addEventListener('touchmove', (e) => {
      const t = e.touches[0];
      if (this._lp && t && Math.hypot(t.clientX - this._lp.x, t.clientY - this._lp.y) > 12) cancel();
    }, { passive: true });
    this.wrap.addEventListener('touchend', cancel, { passive: true });
    this.wrap.addEventListener('touchcancel', cancel, { passive: true });
  }

  longPress() {
    const sel = window.getSelection();
    if (!this._lp || (sel && !sel.isCollapsed)) return;           // the phone already started a selection
    const { x, y } = this._lp;
    if (this.selectAt(x, y)) return;
    const el = document.elementFromPoint(x, y);
    const box = el && el.closest && el.closest('.pdf-page');
    if (box && box._n && !box.querySelector('.textLayer span')) this.app.ensureWords(box._n);   // no words on this page yet
  }

  /** Select mode: a tap on another word stretches the selection to it. */
  extendTo(x, y) {
    const sel = window.getSelection();
    const cur = sel && sel.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0).cloneRange() : this._lastRange;   // a tap may already have cleared it
    if (!cur) return false;
    const w = this.wordAt(x, y);
    if (!w) return false;
    const r = cur.cloneRange();
    if (w.compareBoundaryPoints(Range.START_TO_START, cur) < 0) r.setStart(w.startContainer, w.startOffset);
    if (w.compareBoundaryPoints(Range.END_TO_END, cur) > 0) r.setEnd(w.endContainer, w.endOffset);
    sel.removeAllRanges(); sel.addRange(r);
    return true;
  }

  get paged() { return this.app.settings.flow === 'paged'; }
  get trim() { return this.app.settings.pdfTrim; }

  async open(loc) {
    this.page = clamp(loc && loc.page || 1, 1, this.pdf.numPages);
    this.zoom = loc && loc.zoom || 1;
    this.first = await this.pdf.getPage(1);
    await this.build();
  }

  async build() {
    if (this.io) this.io.disconnect();
    this.wrap.innerHTML = '';
    this.wrap.className = 'pdf-wrap ' + (this.paged ? 'paged' : 'scroll') + (this.zoom > 1 ? ' zoomed' : '');
    if (this.paged) {
      await this.showPage(this.page);
    } else {
      this.wrap.insertAdjacentHTML('beforeend', '<div class="pdf-scroll-pad"></div>');
      const vp = this.first.getViewport({ scale: 1 });
      const w = (this.wrap.clientWidth - 8) * this.zoom;
      this.slots = [];
      for (let n = 1; n <= this.pdf.numPages; n++) {
        const d = document.createElement('div');
        d.className = 'pdf-page';
        d.dataset.n = n;
        d.style.width = w + 'px';
        d.style.height = (w * vp.height / vp.width) + 'px';
        this.wrap.appendChild(d);
        this.slots.push(d);
      }
      this.io = new IntersectionObserver((entries) => {
        for (const e of entries) {
          const n = Number(e.target.dataset.n);
          if (e.isIntersecting) this.renderSlot(n);
          else if (e.target.firstChild) e.target.innerHTML = '';  // free memory for far pages
        }
      }, { root: this.wrap, rootMargin: '150% 0px' });
      this.slots.forEach((s) => this.io.observe(s));
      this.slots[this.page - 1].scrollIntoView();
      this.app.onRelocated();
    }
  }

  /** Bounding box of the non-white area, as fractions of the page. */
  async cropOf(page) {
    if (!this.trim) return { x0: 0, y0: 0, x1: 1, y1: 1 };
    if (this.crops.has(page.pageNumber)) return this.crops.get(page.pageNumber);
    const c = await pageCanvas(page, page.getViewport({ scale: 200 / page.getViewport({ scale: 1 }).width }), this.app.name);
    const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
    let x0 = c.width, y0 = c.height, x1 = 0, y1 = 0;
    for (let y = 0; y < c.height; y++) {
      for (let x = 0; x < c.width; x++) {
        const i = (y * c.width + x) * 4;
        if (d[i] + d[i + 1] + d[i + 2] < 690) {
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
    }
    let crop = { x0: 0, y0: 0, x1: 1, y1: 1 };
    if (x1 - x0 > c.width * 0.2 && y1 - y0 > c.height * 0.2) {
      const px = 6 / c.width, py = 6 / c.height;
      crop = { x0: Math.max(0, x0 / c.width - px), y0: Math.max(0, y0 / c.height - py), x1: Math.min(1, x1 / c.width + px), y1: Math.min(1, y1 / c.height + py) };
    }
    this.crops.set(page.pageNumber, crop);
    return crop;
  }

  /** Renders a page into box, `fit` = 'width' or 'page'. */
  async draw(n, box, fit, quick) {
    Quiet.drawing++;
    try { return await this.drawPage(n, box, fit, quick); } finally { Quiet.drawing--; Quiet.touch(); }
  }

  /** quick: a rough picture (a third of the detail) shown at once after a jump, replaced by the sharp one. */
  async drawPage(n, box, fit, quick) {
    const page = await this.pdf.getPage(n);
    const crop = await this.cropOf(page);
    const base = page.getViewport({ scale: 1 });
    const cw = base.width * (crop.x1 - crop.x0), ch = base.height * (crop.y1 - crop.y0);
    const W = this.wrap.clientWidth - (this.paged ? 0 : 8), H = this.wrap.clientHeight;
    let scale = fit === 'page' ? Math.min(W / cw, H / ch) : W / cw;
    scale *= this.zoom;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    let rs = scale * dpr * (quick ? 0.35 : 1);
    const maxSide = 4096;
    if (cw * rs > maxSide || ch * rs > maxSide) rs = Math.min(maxSide / cw, maxSide / ch);
    box.style.width = (cw * scale) + 'px';
    box.style.height = (ch * scale) + 'px';
    if (NativePdf.ok(this.app.name)) {
      // Android draws the whole page; the box shows the trimmed part of it
      let cancelled = false;
      box._task = { cancel() { cancelled = true; } };
      const img = await NativePdf.image(this.app.name, n, base.width * rs);
      if (cancelled) return;
      if (img) {
        img.className = 'pdf-native';
        Object.assign(img.style, { position: 'absolute', left: (-crop.x0 * base.width * scale) + 'px', top: (-crop.y0 * base.height * scale) + 'px', width: (base.width * scale) + 'px', height: (base.height * scale) + 'px', maxWidth: 'none' });
        box.innerHTML = '';
        box.appendChild(img);
        return quick ? undefined : this.finishPage(n, box, page, scale, crop, base);
      }
    }
    const vp = page.getViewport({ scale: rs, offsetX: -crop.x0 * base.width * rs, offsetY: -crop.y0 * base.height * rs });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(cw * rs); canvas.height = Math.floor(ch * rs);
    box.style.width = (cw * scale) + 'px';
    box.style.height = (ch * scale) + 'px';
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    const task = page.render({ canvasContext: ctx, viewport: vp });
    box._task = task;
    try { await task.promise; } catch (e) { return; }  // cancelled
    box.innerHTML = '';
    box.appendChild(canvas);
    if (!quick) this.finishPage(n, box, page, scale, crop, base);
  }

  /** Highlights and the selectable text on top of a drawn page. */
  finishPage(n, box, page, scale, crop, base) {
    box._n = n;
    box._crop = crop;
    const hl = document.createElement('div');
    hl.className = 'hl-layer';
    box.appendChild(hl);
    for (const h of this.app.highlights()) if (h.page === n && h.rects) this.paintMark(box, h);
    this.textLayer(page, box, scale, crop, base);   // selectable text on top, filled in when ready
  }

  /** An invisible copy of the page's text over the picture, so words can be selected (born-digital PDFs). */
  async textLayer(page, box, scale, crop, base) {
    try {
      const tc = await page.getTextContent();
      if (!box.isConnected) return;
      if (!tc.items.some((i) => i.str && i.str.trim())) return this.scannedLayer(page, box, scale, crop, base);   // a scan: use the words the scanner found
      const layer = document.createElement('div');
      layer.className = 'textLayer';
      const vp = page.getViewport({ scale });
      layer.style.setProperty('--scale-factor', vp.scale);
      // the layer covers the whole page; shift it so the trimmed part lines up with the picture
      layer.style.left = (-crop.x0 * base.width * scale) + 'px';
      layer.style.top = (-crop.y0 * base.height * scale) + 'px';
      box.appendChild(layer);
      await pdfjsLib.renderTextLayer({ textContentSource: tc, container: layer, viewport: vp, textDivs: [] }).promise;
    } catch (e) { /* the page is still readable without it */ }
  }

  /** For a scanned page: invisible words placed where the scanner found them. */
  scannedLayer(page, box, scale, crop, base, given) {
    if (!box.isConnected) return;
    let words = given;
    if (!words) {
      const html = ScanStore.get(this.app.name, page.pageNumber);
      const m = html && /<!--W:(\[.*?\])-->/s.exec(html);
      if (m) { try { words = JSON.parse(m[1]); } catch (e) { words = null; } }
      if (!words) words = WordStore.get(this.app.name, page.pageNumber);
    }
    if (!words || !words.length) {                        // not known yet: get them now, and for the pages just ahead
      this.wantWords(page.pageNumber, true);
      if (this.app.meta && this.app.meta.scanned) for (const k of [page.pageNumber + 1, page.pageNumber + 2]) if (k <= this.pdf.numPages) this.wantWords(k, false);
      return;
    }
    box.querySelector('.textLayer')?.remove();
    const W = base.width * scale, H = base.height * scale;
    const layer = document.createElement('div');
    layer.className = 'textLayer scanned';
    layer.style.cssText = `width:${W}px;height:${H}px;left:${-crop.x0 * W}px;top:${-crop.y0 * H}px`;
    const spans = words.map(([t, a, b, c, d]) => {
      const sp = document.createElement('span');
      sp.textContent = t;
      sp.style.cssText = `left:${a / 10}%;top:${b / 10}%;font-size:${Math.max(4, (d - b) / 1000 * H * 0.85)}px;line-height:${(d - b) / 1000 * H}px`;
      sp._w = (c - a) / 1000 * W;
      return sp;
    });
    spans.forEach((sp) => { layer.appendChild(sp); layer.appendChild(document.createTextNode(' ')); });
    box.appendChild(layer);
    const nat = spans.map((sp) => sp.getBoundingClientRect().width);     // read all sizes first, then write
    spans.forEach((sp, i) => { if (nat[i] > 0) sp.style.transform = `scaleX(${sp._w / nat[i]})`; });
  }

  /** Gets the words of page n ready (started as soon as a page shows, and for the next two), so selecting is instant by the time you try. */
  wantWords(n, high) {
    this._ww = this._ww || {};
    if (!this._ww[n]) {
      this._ww[n] = pageWords(this.pdf, n, this.app.name, high)
        .then((words) => { this.applyWords(n, words); return words; })
        .catch(() => { delete this._ww[n]; return null; });
    } else if (high) OCR.promote(`${this.app.name}:w${n}`);
    return this._ww[n];
  }

  applyWords(n, words) {
    for (const b of this.boxes()) {
      if (b._n !== n || b.querySelector('.textLayer span')) continue;
      this.pdf.getPage(n).then((pg) => {
        const base = pg.getViewport({ scale: 1 }), c = b._crop;
        this.scannedLayer(pg, b, b.offsetWidth / (base.width * (c.x1 - c.x0)), c, base, words);
      });
    }
  }

  /** A page finished scanning while it is on screen: make its words selectable. */
  refreshText(n) {
    for (const b of this.boxes()) {
      if (b._n === n && !b.querySelector('.textLayer span')) this.pdf.getPage(n).then((pg) => {
        const base = pg.getViewport({ scale: 1 });
        const c = b._crop, cw = base.width * (c.x1 - c.x0);
        this.scannedLayer(pg, b, b.offsetWidth / cw, c, base);
      });
    }
  }

  /** Whether the page on screen has words that can be selected. */
  canSelect() { return !!this.wrap.querySelector('.textLayer span'); }

  boxes() { return [...this.wrap.querySelectorAll('.pdf-page')].filter((b) => b._n); }

  /* --- highlights on a PDF page: { id, page, rects: [{ x, y, w, h }] as fractions of the whole page } --- */
  paintMark(box, h) {
    const layer = box.querySelector('.hl-layer');
    const c = box._crop, cw = c.x1 - c.x0, ch = c.y1 - c.y0;
    if (!layer) return;
    for (const r of h.rects) {
      const d = document.createElement('i');
      d.className = 'hl-r';
      d.dataset.h = h.id;
      if (h.c) d.dataset.c = h.c;
      d.style.left = ((r.x - c.x0) / cw * 100) + '%'; d.style.top = ((r.y - c.y0) / ch * 100) + '%';
      d.style.width = (r.w / cw * 100) + '%'; d.style.height = (r.h / ch * 100) + '%';
      layer.appendChild(d);
    }
  }

  addMark(h) { for (const b of this.boxes()) if (b._n === h.page) this.paintMark(b, h); }

  removeMark(id) { this.wrap.querySelectorAll(`.hl-r[data-h="${id}"]`).forEach((d) => d.remove()); }

  /** A tap that lands on an existing highlight: its id and where it is on screen. */
  markAt(x, y) {
    for (const d of this.wrap.querySelectorAll('.hl-r')) {
      const r = d.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return { id: d.dataset.h, rect: { top: r.top, bottom: r.bottom, left: r.left, right: r.right } };
    }
    return null;
  }

  /** The word under a point on the page's text layer, as a range (null when there is none). */
  wordAt(x, y) {
    const r = document.caretRangeFromPoint ? document.caretRangeFromPoint(x, y) : null;
    if (!r || r.startContainer.nodeType !== 3 || !r.startContainer.parentElement.closest('.textLayer')) return null;
    const t = r.startContainer.data;
    let a = r.startOffset, b = r.startOffset;
    while (a > 0 && /[\w'’-]/.test(t[a - 1])) a--;
    while (b < t.length && /[\w'’-]/.test(t[b])) b++;
    if (b <= a) return null;
    const range = document.createRange();
    range.setStart(r.startContainer, a); range.setEnd(r.startContainer, b);
    return range;
  }

  /** Selects the word under the finger (the reader can then drag the handles). */
  selectAt(x, y) {
    const range = this.wordAt(x, y);
    if (!range) return false;
    const sel = window.getSelection();
    sel.removeAllRanges(); sel.addRange(range);
    return true;
  }

  /** The current selection as a highlight, with where it is on screen. */
  selectionInfo() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
    const range = sel.getRangeAt(0);
    const el = range.startContainer.nodeType === 3 ? range.startContainer.parentElement : range.startContainer;
    const layer = el && el.closest && el.closest('.textLayer');
    if (!layer) return null;
    const box = layer.parentElement, bb = box.getBoundingClientRect(), c = box._crop;
    const cw = c.x1 - c.x0, ch = c.y1 - c.y0;
    const rects = [];
    for (const r of range.getClientRects()) {
      if (r.width < 2 || r.height < 2) continue;
      rects.push({ x: c.x0 + (r.left - bb.left) / bb.width * cw, y: c.y0 + (r.top - bb.top) / bb.height * ch, w: r.width / bb.width * cw, h: r.height / bb.height * ch });
    }
    const text = sel.toString().replace(/\s+/g, ' ').trim();
    if (!rects.length || !text) return null;
    this._lastRange = range.cloneRange();
    const rr = range.getBoundingClientRect();
    return { h: { page: box._n, rects, text }, rect: { top: rr.top, bottom: rr.bottom, left: rr.left, right: rr.right } };
  }

  clearSelection() { window.getSelection().removeAllRanges(); }

  async showPage(n, jump) {
    this.page = clamp(n, 1, this.pdf.numPages);
    if (this.cur && this.cur._task) this.cur._task.cancel();
    const box = document.createElement('div');
    box.className = 'pdf-page';
    const token = (this._token = {});
    if (jump && this.zoom <= 1) {                  // a jump far away: a rough picture at once, so the slider answers
      const rough = document.createElement('div');
      rough.className = 'pdf-page rough';
      await this.draw(this.page, rough, 'page', true);
      if (token !== this._token) return;
      this.wrap.innerHTML = '';
      this.wrap.appendChild(rough);
      this.cur = rough;
      this.app.onRelocated();
    }
    await this.draw(this.page, box, 'page');
    if (token !== this._token) return;
    this.wrap.innerHTML = '';
    this.wrap.appendChild(box);
    if (this.zoom > 1) {   // start at the top-left of the page; the padding lets you push it anywhere
      this.wrap.scrollTop = box.offsetTop - 16;
      this.wrap.scrollLeft = box.offsetLeft - 16;
    } else { this.wrap.scrollTop = 0; this.wrap.scrollLeft = 0; }
    this.cur = box;
    this.app.onRelocated();
  }

  async renderSlot(n) {
    const slot = this.slots[n - 1];
    if (slot.firstChild || slot._busy) return;
    slot._busy = true;
    await this.draw(n, slot, 'width');
    slot._busy = false;
  }

  trackScroll() {
    const top = this.wrap.getBoundingClientRect().top + this.wrap.clientHeight / 3;
    for (const s of this.slots) {
      const r = s.getBoundingClientRect();
      if (r.bottom >= top) { this.page = Number(s.dataset.n); break; }
    }
    this.app.onRelocated();
  }

  async next() {
    if (this.paged) {
      if (this.page >= this.pdf.numPages) return false;
      await this.showPage(this.page + 1); return true;
    }
    const w = this.wrap;
    if (w.scrollTop + w.clientHeight >= w.scrollHeight - 4) return false;
    w.scrollBy({ top: w.clientHeight - 60 }); return true;
  }

  async prev() {
    if (this.paged) {
      if (this.page <= 1) return false;
      await this.showPage(this.page - 1); return true;
    }
    if (this.wrap.scrollTop <= 0) return false;
    this.wrap.scrollBy({ top: -(this.wrap.clientHeight - 60) }); return true;
  }

  async goTo(loc) {
    const n = clamp(loc.page || 1, 1, this.pdf.numPages);
    if (this.paged) await this.showPage(n, Math.abs(n - this.page) > 1);
    else { this.page = n; this.slots[n - 1].scrollIntoView(); this.app.onRelocated(); }
  }

  goToProgress(f) { return this.goTo({ page: Math.round(f * (this.pdf.numPages - 1)) + 1 }); }

  location() {
    const n = this.pdf.numPages;
    return { loc: { page: this.page, zoom: this.zoom }, progress: n > 1 ? (this.page - 1) / (n - 1) : 0, label: PrintedPages.where(this.app.meta, this.page, n), chapter: this.chapterAt(this.page) };
  }

  chapterAt(page) {
    let label = '';
    for (const t of this.outline) if (t.loc.page <= page) label = t.label;
    return label;
  }

  toc() { return this.outline.map((t) => ({ label: t.label, level: t.level, loc: { page: t.loc.page } })); }

  async search(q, hit, progress, alive) {
    const total = this.pdf.numPages;
    for (let n = 1; n <= total && alive(); n++) {
      let text = '';
      const saved = ScanStore.get(this.app.name, n);                 // a scanned page that already has its text
      if (saved) { const d = inertDoc().createElement('div'); d.innerHTML = saved; text = d.textContent; }
      else {
        try {
          const tc = await (await this.pdf.getPage(n)).getTextContent();
          text = tc.items.map((it) => it.str + (it.hasEOL ? '\n' : '')).join(' ');
        } catch (e) { text = ''; }
      }
      if (!alive()) return;
      for (const [s, e] of findAllIn(text, q)) hit({ loc: { page: n }, label: PrintedPages.short(this.app.meta, n), text, s, e, order: n * 1e7 + s });
      progress(n, total);
      if (n % 8 === 0) await new Promise((r) => setTimeout(r));
    }
  }

  async visibleText() {
    const page = await this.pdf.getPage(this.page);
    const html = await pdfPageHtml(page, this.page);
    const d = document.createElement('div');
    d.innerHTML = html;
    return Array.from(d.children).map((e) => e.textContent).join('\n');
  }

  setZoom(z) {
    this.zoom = clamp(Math.round(z * 4) / 4, 1, 4);
    this.build();
  }

  /** A pinch or a double tap: the new size, and the Aa label follows. */
  zoomTo(z) {
    const before = this.zoom;
    this.setZoom(z);
    if (this.zoom !== before) { const l = document.getElementById('zoomLabel'); if (l) l.textContent = Math.round(this.zoom * 100) + '%'; this.app.onRelocated && this.app.onRelocated(); }
  }

  relayout() { this.crops.clear(); this.build(); }
  apply() { this.relayout(); }

  destroy() {
    window.removeEventListener('resize', this._resize);
    if (this.io) this.io.disconnect();
    this._token = null;
    this.wrap.remove();
  }
}

/* ======================================================================
 * EpubReader: EPUB books through epub.js. A location is { cfi }.
 * ==================================================================== */
class EpubReader {
  constructor(stage, app, url, name) {
    this.app = app;
    this.url = url;
    this.name = name;
    this.wrap = document.createElement('div');
    this.frame = makeFrame(stage, this.wrap);
    this._resize = () => { clearTimeout(this._rt); this._rt = setTimeout(() => this.relayout(), 250); };
    window.addEventListener('resize', this._resize);
  }

  get paged() { return this.app.settings.flow === 'paged'; }

  async open(loc) {
    const res = await fetch(this.url);
    if (!res.ok) throw new Error('This book file is missing from the phone. Remove it from the library and add it again.');
    const buf = await res.arrayBuffer();
    this.book = ePub(buf);
    // a damaged file must say so, not leave the screen on "Opening…"
    await Promise.race([this.book.ready, new Promise((_, bad) => setTimeout(() => bad(new Error('This book could not be read. The file may be damaged.')), 30000))]);
    const meta = this.book.packaging.metadata || {};
    this.title = meta.title;
    this.author = meta.creator;
    const flat = [];
    const walk = (items, level) => (items || []).forEach((t) => {
      flat.push({ label: (t.label || '').trim(), level, loc: { href: t.href } });
      if (level < 2) walk(t.subitems, level + 1);
    });
    walk(this.book.navigation.toc, 0);
    this.tocItems = flat;
    // the first page has 30 s too: a book the reader cannot lay out says so instead of "Opening…" for ever
    await Promise.race([this.render(loc && loc.cfi), new Promise((_, bad) => setTimeout(() => bad(new Error('This book could not be shown. The file may be damaged.')), 30000))]);
    this.prepareLocations();
  }

  /** Page-accurate percentages need a scan of the whole book; done once in the background and cached. */
  async prepareLocations() {
    const key = 'er.locs.' + this.name;
    let saved = null;
    try { saved = localStorage.getItem(key); } catch (e) { /* ignore */ }
    if (saved) {
      try { this.book.locations.load(saved); } catch (e) { saved = null; try { localStorage.removeItem(key); } catch (x) { /* ignore */ } }
    }
    if (!saved) {
      await this.book.locations.generate(1200);
      try { localStorage.setItem(key, this.book.locations.save()); } catch (e) { /* storage full */ }
    }
    this.locsReady = true;
    if (this.rendition) this.app.onRelocated();
  }

  css() {
    const s = this.app.settings, t = getComputedStyle(document.body);
    const fg = t.getPropertyValue('--fg').trim(), accent = t.getPropertyValue('--accent').trim();
    const dark = ['dusk', 'night'].includes(s.theme);
    const font = s.font === 'book' ? '' : `font-family: ${FONTS[s.font]} !important;`;
    return `
      html, body { background: transparent !important; }
      body { color: ${fg} !important; font-size: ${s.fontSize}px !important; line-height: ${s.lineHeight} !important;
             -webkit-hyphens: none; hyphens: none; ${font}
             ${this.paged ? '' : `padding: 28px ${s.margin}px !important; margin: 0 !important;`} }
      ${s.font === 'book' ? '' : `body *:not(pre):not(code):not(kbd) { ${font} }`}
      * { color: inherit !important; background-color: transparent !important; }
      p, li, blockquote, dd, div, span, td { line-height: inherit !important; }
      p, li, blockquote, dd { font-size: 1em !important; text-align: left !important; }
      a, a * { color: ${accent} !important; }
      img, svg, video { max-width: 100% !important; height: auto; ${dark ? 'filter: brightness(.82);' : ''} }
      ::selection { background: ${accent}55; }`;
  }

  style(contents) {
    const doc = contents.document;
    let st = doc.getElementById('er-style');
    if (!st) { st = doc.createElement('style'); st.id = 'er-style'; doc.head.appendChild(st); }
    st.textContent = this.css();
  }

  async render(cfi) {
    if (this.rendition) this.rendition.destroy();
    this.wrap.innerHTML = '';
    this.wrap.className = 'epub-wrap ' + (this.paged ? 'paged' : 'scroll');
    this.frame.className = 'page-frame ' + (this.paged ? 'paged' : 'scroll');
    const opts = this.paged
      ? { width: '100%', height: '100%', flow: 'paginated', spread: 'none', allowScriptedContent: false }
      : { width: '100%', height: '100%', flow: 'scrolled', manager: 'continuous', allowScriptedContent: false };
    const r = (this.rendition = this.book.renderTo(this.wrap, opts));
    r.hooks.content.register((c) => this.style(c));
    r.on('relocated', (l) => { this.loc = l; this.app.onRelocated(); });
    let sx = 0, sy = 0, st = 0;
    r.on('touchstart', (e) => { const t = e.changedTouches[0]; sx = t.screenX; sy = t.screenY; st = Date.now(); });
    r.on('touchend', (e) => {
      const t = e.changedTouches[0], dx = t.screenX - sx, dy = t.screenY - sy;
      if (this.paged && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - st < 800) {
        this._swiped = Date.now();
        this.app.onSwipe(dx < 0 ? 1 : -1);
      }
    });
    // Highlighter: select text, or tap a sentence; tap a highlight to remove it.
    r.on('selected', (cfiRange, contents) => {
      const sel = contents.window.getSelection();
      const text = String(sel || '').replace(/\s+/g, ' ').trim();
      if (!text || !sel.rangeCount) return;
      const rg = sel.getRangeAt(0).getBoundingClientRect();
      const fr = contents.window.frameElement.getBoundingClientRect();
      this._sel = sel;
      this.app.showHlBar({ top: rg.top + fr.top, bottom: rg.bottom + fr.top, left: rg.left + fr.left, right: rg.right + fr.left }, { h: { cfi: cfiRange, text } });
    });
    r.on('click', (e) => {
      if (Date.now() - (this._swiped || 0) < 400) return;
      if (this.app.hlBarOpen()) { this.app.hideHlBar(true); return; }
      const sel = e.view.getSelection();
      if (this.app.hlMode) { setTimeout(() => { if (Date.now() - (this._hlHit || 0) > 400) this.highlightTap(e); }, 0); return; }
      if (Date.now() - (this._hlHit || 0) < 400) return;
      if ((sel && String(sel).trim()) || e.target.closest('a')) return;
      const fr = e.view.frameElement.getBoundingClientRect();
      this.app.onTap((e.clientX + fr.left) / window.innerWidth);
    });
    await r.display(cfi || undefined);
    for (const h of this.app.highlights()) if (h.cfi) this.addMark(h);
  }

  addMark(h) {
    const accent = getComputedStyle(document.body).getPropertyValue('--accent').trim() || '#c45c34';
    try {
      const tap = (ev) => {
        this._hlHit = Date.now();
        const x = ev && ev.clientX, y = ev && ev.clientY;
        this.app.editHighlight(h.id, x != null ? { top: y - 6, bottom: y + 6, left: x, right: x } : null);
      };
      const colour = { y: '#f4d03f', g: '#6fcf75', b: '#5aaeea', p: '#ef82ad' }[h.c];
      if (h.c === 'u') this.rendition.annotations.underline(h.cfi, { id: h.id }, tap, 'hl', { stroke: accent, 'stroke-opacity': '0.9', 'stroke-width': '2px' });
      else this.rendition.annotations.highlight(h.cfi, { id: h.id }, tap, 'hl', { fill: colour || '#f4d03f', 'fill-opacity': '0.4', 'mix-blend-mode': 'multiply' });
    } catch (e) { /* a highlight from an older layout */ }
  }

  removeMark(id) {
    const h = this.app.highlights().find((x) => x.id === id);
    if (h && h.cfi) this.rendition.annotations.remove(h.cfi, h.c === 'u' ? 'underline' : 'highlight');
  }

  clearSelection() { if (this._sel) { try { this._sel.removeAllRanges(); } catch (e) { /* frame gone */ } } }

  /** Tap in highlight mode: the sentence under the finger. */
  highlightTap(e) {
    const doc = e.view.document;
    const r = doc.caretRangeFromPoint && doc.caretRangeFromPoint(e.clientX, e.clientY);
    if (!r || r.startContainer.nodeType !== 3) return;
    const block = r.startContainer.parentElement.closest('p, li, blockquote, h1, h2, h3, h4, h5, h6, div');
    if (!block) return;
    const nodes = textNodesOf(block);
    let at = 0;
    for (const [n, pos] of nodes) if (n === r.startContainer) at = pos + r.startOffset;
    const [a, b] = sentenceAround(block.textContent, at);
    if (b <= a) return;
    const range = doc.createRange();
    for (const [n, pos] of nodes) {
      if (a >= pos && a <= pos + n.length) { range.setStart(n, a - pos); break; }
    }
    for (const [n, pos] of nodes) {
      if (b >= pos && b <= pos + n.length) { range.setEnd(n, b - pos); break; }
    }
    const contents = this.rendition.getContents().find((c) => c.document === doc);
    if (!contents) return;
    const sel = doc.defaultView.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);   // the 'selected' event then shows the colour bar
  }

  next() { return this.rendition.next().then(() => true); }
  prev() { return this.rendition.prev().then(() => true); }

  goTo(loc) { return this.rendition.display(loc.cfi || loc.href); }

  goToProgress(f) {
    if (this.locsReady && this.book.locations.length()) return this.rendition.display(this.book.locations.cfiFromPercentage(f));
    const items = this.book.spine.spineItems;
    return this.rendition.display(items[Math.round(f * (items.length - 1))].href);
  }

  location() {
    const l = this.loc;
    if (!l) return { loc: {}, progress: 0, label: '', chapter: '' };
    let progress, label;
    const d = l.start.displayed;
    const inChapter = d && d.total ? ` · ${d.page}/${d.total} in chapter` : '';
    if (this.locsReady) {
      progress = this.book.locations.percentageFromCfi(l.start.cfi) || 0;
      const total = this.book.locations.length();
      label = `Page ${Math.min(total, Math.floor(progress * total) + 1)} of ${total}${inChapter}`;
    } else {
      const items = this.book.spine.spineItems.length;
      progress = l.start.index / Math.max(1, items);
      label = (d && d.total ? `Page ${d.page} of ${d.total} in chapter` : '') + ' · counting pages…';
    }
    return { loc: { cfi: l.start.cfi }, progress, label, chapter: this.chapterAt(l.start.href) };
  }

  chapterAt(href) {
    const base = (h) => (h || '').split('#')[0].split('/').pop();
    let best = '';
    for (const t of this.tocItems) if (base(t.loc.href) === base(href)) { best = t.label; break; }
    return best;
  }

  toc() { return this.tocItems; }

  /** The chapter name for a part of the book, from the table of contents. */
  labelForHref(href, i) {
    const base = (h) => String(h || '').split('#')[0].replace(/^.*\//, '');
    const t = this.tocItems.find((x) => base(x.loc.href) === base(href));
    return t ? t.label : `Section ${i + 1}`;
  }

  async search(q, hit, progress, alive) {
    const items = this.book.spine.spineItems;
    for (let i = 0; i < items.length && alive(); i++) {
      const item = items[i];
      try {
        await item.load(this.book.load.bind(this.book));
        const doc = item.document, body = doc && (doc.body || doc.documentElement);
        if (body && alive()) {
          const nodes = textNodesOf(body), text = nodes.map(([t]) => t.data).join('');
          const found = findAllIn(text, q);
          const label = found.length ? this.labelForHref(item.href, i) : '';
          for (const [s, e] of found) {
            const r = rangeOver(nodes, s, e);
            let cfi = '';
            try { cfi = r ? item.cfiFromRange(r) : ''; } catch (err) { cfi = ''; }
            hit({ loc: cfi ? { cfi } : { href: item.href }, label, text, s, e, order: i * 1e9 + s });
          }
        }
      } catch (e) { /* a part that cannot be read is skipped */ }
      try { item.unload(); } catch (e) { /* already unloaded */ }
      progress(i + 1, items.length);
    }
  }

  flash(h) {
    if (!h.loc.cfi || !this.rendition) return;
    try {
      this.rendition.annotations.highlight(h.loc.cfi, {}, null, 'er-found', { fill: '#ffd54a', 'fill-opacity': '0.55' });
      setTimeout(() => { try { this.rendition.annotations.remove(h.loc.cfi, 'highlight'); } catch (e) { /* gone */ } }, 2600);
    } catch (e) { /* not on screen */ }
  }

  async visibleText() {
    const l = this.loc;
    if (!l) return '';
    try {
      const a = this.rendition.getRange(l.start.cfi), b = this.rendition.getRange(l.end.cfi);
      if (a && b && a.startContainer.ownerDocument === b.startContainer.ownerDocument) {
        const r = a.startContainer.ownerDocument.createRange();
        r.setStart(a.startContainer, a.startOffset);
        r.setEnd(b.endContainer, b.endOffset);
        return rangeText(r);
      }
      if (a) {
        const doc = a.startContainer.ownerDocument, r = doc.createRange();
        r.setStart(a.startContainer, a.startOffset);
        r.setEndAfter(doc.body.lastChild || doc.body);
        return rangeText(r).slice(0, 2500);
      }
    } catch (e) { /* fall through */ }
    return '';
  }

  async cover() {
    try {
      const url = await this.book.coverUrl();
      return url || null;
    } catch (e) { return null; }
  }

  relayout() {
    if (!this.rendition) return;
    const cfi = this.loc && this.loc.start.cfi;
    return this.render(cfi);
  }

  apply() { return this.relayout(); }

  destroy() {
    window.removeEventListener('resize', this._resize);
    if (this.rendition) this.rendition.destroy();
    if (this.book) this.book.destroy();
    this.frame.remove();
  }
}


/* ======================================================================
 * ScanOnlineReader: a scanned book read online, page by page, from its IIIF page list
 * (the Internet Archive publishes one for every book). Each page is a picture sized to the screen; the
 * library's own OCR words lie over it, invisible, so text can be selected, looked up and read aloud.
 * Nothing is downloaded but the pages you look at. A location is { page }.
 * ==================================================================== */
class ScanOnlineReader {
  constructor(stage, app, url, hosts) {
    this.app = app;
    this.url = url;
    // pictures and words are only fetched from the sites the source declared (or the page list's own site)
    let own = '';
    try { own = new URL(url).hostname; } catch (e) { own = ''; }
    this.hosts = (hosts && hosts.length ? hosts : []).concat(own ? [own] : []);
    this.n = 1;
    this.pages = [];
    this.words = new Map();
    this.wrap = document.createElement('div');
    this.wrap.className = 'scan-online';
    stage.appendChild(this.wrap);
    this.pz = new PictureZoom(this.wrap, () => (this.paged ? this.wrap.querySelector('.so-page') : null));
    attachGestures(this.wrap, app, () => this.paged && !this.pz.zoomed, { zoomed: () => this.pz.zoomed, dbl: (x, y) => this.pz.toggle(x, y) });
    this.wrap.addEventListener('scroll', () => this.onScroll(), { passive: true });
    this._resize = () => this.relayout();
    window.addEventListener('resize', this._resize);
  }

  get paged() { return this.app.settings.flow !== 'scroll'; }

  static label(l) {
    if (!l) return '';
    if (typeof l === 'string') return l;
    const v = Object.values(l)[0];
    return Array.isArray(v) ? String(v[0] || '') : String(v || '');
  }

  /** Opens at once on the saved page; the page list (sizes, page numbers, words) arrives in the background. */
  async open(loc) {
    this.n = Math.max(1, loc && loc.page || 1);
    // an Internet Archive book can show any page straight away, before its page list is ready
    const m = /^https:\/\/iiif\.archive\.org\/iiif\/(?:3\/)?([^/]+)\/manifest\.json$/.exec(this.url);
    this.ia = m ? decodeURIComponent(m[1]) : '';
    // a book Google scanned begins with Google's usage notice: open on the book itself
    if (!(loc && loc.page) && /goog$/.test(this.ia)) this.n = 2;
    if (this.ia) {
      this.show();
      this.listing = this.loadList().catch(() => null);
      return;
    }
    this.wrap.innerHTML = '<div class="so-wait"><div class="spinner"></div></div>';
    await this.loadList();                              // other libraries: their page list is needed first
  }

  async loadList() {
    const r = await Opds.fetchText(this.url);
    let m;
    try { m = JSON.parse(r.body); } catch (e) { throw new Error('The library did not send the pages of this book'); }
    const canvases = m.items || (m.sequences && m.sequences[0] && m.sequences[0].canvases) || [];
    const pages = canvases.map((c) => {
      const anno = c.items && c.items[0] && c.items[0].items && c.items[0].items[0];
      const body = anno && anno.body;
      const svc = body && body.service && body.service[0];
      const v2 = c.images && c.images[0] && c.images[0].resource;          // IIIF version 2
      return {
        w: Number(c.width) || 1000, h: Number(c.height) || 1500, label: ScanOnlineReader.label(c.label),
        svc: (svc && (svc.id || svc['@id'])) || (v2 && v2.service && v2.service['@id']) || '',
        img: (body && body.id) || (v2 && v2['@id']) || '',
        text: (c.annotations && c.annotations[0] && c.annotations[0].id) || '',
      };
    }).map((p) => Object.assign(p, {
      svc: this.allowed(p.svc) ? p.svc : '', img: this.allowed(p.img) ? p.img : '', text: this.allowed(p.text) ? p.text : '',
    })).filter((p) => p.svc || p.img);
    if (!pages.length) throw new Error('This book has no pages to show');
    if (!this.wrap.isConnected) return;               // closed meanwhile
    this.pages = pages;
    this.title = ScanOnlineReader.label(m.label);
    this.n = clamp(this.n, 1, pages.length);
    // now the page has its exact size, its page number and its words
    this.show();                                        // the same page again, now from the page list
    this.app.onRelocated();
  }

  allowed(u) {
    let h;
    try { const x = new URL(u); if (x.protocol !== 'https:') return false; h = x.hostname; } catch (e) { return false; }
    return this.hosts.some((d) => (d.startsWith('*.') ? h === d.slice(2) || h.endsWith(d.slice(1)) : h === d));
  }

  scaleFor(p) {
    const W = this.wrap.clientWidth || window.innerWidth, H = this.wrap.clientHeight || window.innerHeight;
    return Math.min((W - 8) / p.w, (H - 8) / p.h);
  }

  imageUrl(p, width) {
    const w = Math.min(1600, Math.max(400, Math.round(width)));
    return p.svc ? `${p.svc}/full/${w},/0/default.jpg` : p.img;
  }

  /** The page fitted to the screen, with its words laid over it once they arrive. */
  show() {
    if (!this.pages.length) return this.showDirect();
    if (!this.paged) return this.showScroll();
    this.wrap.classList.remove('scroll');
    this.boxes = null;
    const p = this.pages[this.n - 1];
    const W = this.wrap.clientWidth || window.innerWidth, H = this.wrap.clientHeight || window.innerHeight;
    const scale = Math.min((W - 8) / p.w, (H - 8) / p.h);
    const box = document.createElement('div');
    box.className = 'so-page';
    box.style.width = Math.round(p.w * scale) + 'px';
    box.style.height = Math.round(p.h * scale) + 'px';
    box._n = this.n;
    const dpr = window.devicePixelRatio || 1;
    box.innerHTML = `<div class="so-wait"><div class="spinner"></div></div><img alt="" draggable="false"><div class="so-text"></div>`;
    const img = box.querySelector('img');
    this.loadPage(box, img, this.imageUrl(p, p.w * scale * dpr));
    this.wrap.innerHTML = '';
    this.wrap.appendChild(box);
    this.cur = box;
    this.layWords(this.n, box, scale);
    // the next pages wait in the browser's cache, so turning is instant
    for (const k of [1, 2]) {
      const q = this.pages[this.n - 1 + k];
      if (q) { const s2 = Math.min((W - 8) / q.w, (H - 8) / q.h); new Image().src = this.imageUrl(q, q.w * s2 * dpr); }
    }
    this.app.onRelocated();
  }

  /** Scroll layout: every page one under the other, the width of the screen; pictures load as they come near. */
  showScroll() {
    const W = this.wrap.clientWidth || window.innerWidth, dpr = window.devicePixelRatio || 1;
    this.wrap.classList.add('scroll');
    this.wrap.innerHTML = '';
    if (this._io) this._io.disconnect();
    this._io = new IntersectionObserver((seen) => seen.forEach((e) => { if (e.isIntersecting) this.fillBox(e.target); }), { root: this.wrap, rootMargin: '1200px 0px' });
    this.boxes = this.pages.map((p, i) => {
      const scale = (W - 8) / p.w;
      const box = document.createElement('div');
      box.className = 'so-page';
      box.style.width = Math.round(p.w * scale) + 'px';
      box.style.height = Math.round(p.h * scale) + 'px';
      box._n = i + 1; box._scale = scale; box._w = p.w * scale * dpr;
      box.innerHTML = '<div class="so-wait"><div class="spinner"></div></div><img alt="" draggable="false"><div class="so-text"></div>';
      this.wrap.appendChild(box);
      this._io.observe(box);
      return box;
    });
    this.cur = this.boxes[this.n - 1];
    this._scrolling = true;                     // the jump below is not the reader scrolling
    this.wrap.scrollTop = this.cur ? this.cur.offsetTop - 4 : 0;
    requestAnimationFrame(() => { this._scrolling = false; });
    this.app.onRelocated();
  }

  fillBox(box) {
    if (box._filled) return;
    box._filled = true;
    const p = this.pages[box._n - 1], img = box.querySelector('img');
    this.loadPage(box, img, this.imageUrl(p, box._w));
    this.layWords(box._n, box, box._scale);
  }

  /** A page picture: a library that is slow or busy often answers on the next try, so a page that fails is asked
   *  again twice (after 1.5 and 4 seconds) before it says so; then a tap on the page tries once more. */
  loadPage(box, img, url, tries = 0) {
    img.onload = () => box.classList.add('loaded');
    img.onerror = () => {
      if (!box.isConnected) return;
      if (tries < 2) { setTimeout(() => { if (box.isConnected) this.loadPage(box, img, url, tries + 1); }, tries ? 4000 : 1500); return; }
      const wait = box.querySelector('.so-wait');
      wait.innerHTML = '<p>This page did not load.<br><button class="btn so-retry">Try again</button></p>';
      wait.querySelector('.so-retry').onclick = (e) => {
        e.stopPropagation();
        wait.innerHTML = '<div class="spinner"></div>';
        this.loadPage(box, img, url, 2);
      };
    };
    img.removeAttribute('src');
    img.src = url;
  }

  /** Scrolling: the page at the top third of the screen is the page you are on. */
  onScroll() {
    if (this.paged || !this.boxes || this._scrolling) return;
    if (this._sraf) return;
    this._sraf = requestAnimationFrame(() => {
      this._sraf = 0;
      const y = this.wrap.scrollTop + this.wrap.clientHeight / 3;
      let k = this.n;
      while (k < this.boxes.length && this.boxes[k].offsetTop <= y) k++;
      while (k > 1 && this.boxes[k - 1].offsetTop > y) k--;
      if (k !== this.n) { this.n = k; this.cur = this.boxes[k - 1]; this.app.onRelocated(); }
    });
  }

  /** Scroll layout: go to page n. */
  scrollToPage(n) {
    this.n = clamp(n, 1, this.boxes.length);
    this.cur = this.boxes[this.n - 1];
    this._scrolling = true;
    this.wrap.scrollTop = this.cur.offsetTop - 4;
    requestAnimationFrame(() => { this._scrolling = false; });
    this.app.onRelocated();
  }

  /** Before the page list arrives: the Internet Archive's own picture of page n, sized when it loads. */
  showDirect() {
    this.wrap.classList.remove('scroll');
    this.boxes = null;
    const W = this.wrap.clientWidth || window.innerWidth, H = this.wrap.clientHeight || window.innerHeight;
    const dpr = window.devicePixelRatio || 1;
    const url = (n) => `https://archive.org/download/${encodeURIComponent(this.ia)}/page/n${n - 1}_w${Math.min(1600, Math.round((W - 8) * dpr))}.jpg`;
    const box = document.createElement('div');
    box.className = 'so-page';
    box._n = this.n; box._direct = true;
    box.style.width = Math.round(Math.min(W - 8, (H - 8) * 2 / 3)) + 'px';
    box.style.height = Math.round(Math.min(H - 8, (W - 8) * 3 / 2)) + 'px';
    box.innerHTML = '<div class="so-wait"><div class="spinner"></div></div><img alt="" draggable="false"><div class="so-text"></div>';
    const img = box.querySelector('img');
    img.onload = () => {
      const s = Math.min((W - 8) / img.naturalWidth, (H - 8) / img.naturalHeight);
      box.style.width = Math.round(img.naturalWidth * s) + 'px';
      box.style.height = Math.round(img.naturalHeight * s) + 'px';
      box.classList.add('loaded');
    };
    img.onerror = () => {
      if (this.n > 1 && this.cur === box) { this.end = this.n - 1; this.n--; this.showDirect(); return; }   // past the last page
      box.querySelector('.so-wait').innerHTML = '<p>This page did not load. Check your internet connection, then turn the page again.</p>';
    };
    img.src = url(this.n);
    this.wrap.innerHTML = '';
    this.wrap.appendChild(box);
    this.cur = box;
    new Image().src = url(this.n + 1);                  // the next page waits in the cache
    this.app.onRelocated();
  }

  /** The library's OCR words for page n: [{ t, x, y, w, h }] in the page's own pixels. */
  async wordsOf(n) {
    if (this.words.has(n)) return this.words.get(n);
    const p = this.pages[n - 1];
    let list = [];
    if (p && /^https:/.test(p.text)) {
      try {
        const d = JSON.parse((await Opds.fetchText(p.text)).body);
        list = (d.items || d.resources || []).map((a) => {
          const body = a.body || a.resource || {};
          const t = String(body.value || body.chars || '').trim();
          const m = /xywh=(\d+),(\d+),(\d+),(\d+)/.exec(typeof a.target === 'string' ? a.target : a.on || '');
          return t && m ? { t, x: +m[1], y: +m[2], w: +m[3], h: +m[4] } : null;
        }).filter(Boolean);
      } catch (e) { list = []; }
    }
    this.words.set(n, list);
    return list;
  }

  async layWords(n, box, scale) {
    const list = await this.wordsOf(n);
    if (!box.isConnected) return;
    box.querySelector('.so-text').innerHTML = list.map((w) =>
      `<span style="left:${(w.x * scale).toFixed(1)}px;top:${(w.y * scale).toFixed(1)}px;width:${(w.w * scale).toFixed(1)}px;height:${(w.h * scale).toFixed(1)}px;font-size:${(w.h * scale * 0.9).toFixed(1)}px">${esc(w.t)} </span>`).join('');
    this.markFound(box);
  }

  get total() { return this.pages.length || this.end || 0; }
  async next() {
    if (this.total && this.n >= this.total) return false;
    if (this.boxes) {                                   // scroll layout: a screen further down
      const before = this.wrap.scrollTop;
      this.wrap.scrollTop += this.wrap.clientHeight * 0.9;
      return this.wrap.scrollTop !== before;
    }
    this.n++; this.show(); return true;
  }
  async prev() {
    if (this.boxes) { const before = this.wrap.scrollTop; this.wrap.scrollTop -= this.wrap.clientHeight * 0.9; return this.wrap.scrollTop !== before; }
    if (this.n <= 1) return false; this.n--; this.show(); return true;
  }
  async goTo(loc) {
    const n = Math.max(1, loc && loc.page || 1);
    if (this.boxes) return this.scrollToPage(n);
    this.n = this.total ? Math.min(n, this.total) : n; this.show();
  }
  goToProgress(f) { return this.total ? this.goTo({ page: Math.round(f * (this.total - 1)) + 1 }) : Promise.resolve(); }

  location() {
    if (!this.pages.length) return { loc: { page: this.n }, progress: 0, label: `Page ${this.n}`, chapter: '' };
    const total = this.pages.length, p = this.pages[this.n - 1] || {};
    const printed = p.label && p.label !== String(this.n) && /^[\divxlcIVXLC]{1,8}$/.test(p.label) ? ` (p. ${p.label})` : '';
    return { loc: { page: this.n }, progress: total > 1 ? (this.n - 1) / (total - 1) : 0, label: `Page ${this.n} of ${total}${printed}`, chapter: '' };
  }

  toc() { return []; }
  async visibleText() { return (await this.wordsOf(this.n)).map((w) => w.t).join(' '); }

  /** Searches the library's OCR words, page by page (four pages at a time, in the background). */
  async search(q, hit, progress, alive) {
    if (!this.pages.length && this.listing) await this.listing;      // the page list first
    if (!this.pages.length) throw new Error('the pages of this book are still loading');
    const total = this.pages.length;
    let next = 1, done = 0;
    const worker = async () => {
      while (alive() && next <= total) {
        const n = next++;
        const words = await this.wordsOf(n);
        if (!alive()) return;
        const text = words.map((w) => w.t).join(' ');
        const p = this.pages[n - 1];
        const printed = p.label && p.label !== String(n) && /^[\divxlcIVXLC]{1,8}$/.test(p.label) ? ` (p. ${p.label})` : '';
        for (const [s, e] of findAllIn(text, q)) hit({ loc: { page: n }, label: `Page ${n}${printed}`, text, s, e, order: n * 1e7 + s });
        progress(++done, total);
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
  }

  /** After a jump from search: mark the words found on the page. */
  flash(h) { this._flash = h; const box = this.boxes ? this.boxes[h.loc.page - 1] : this.cur; if (box && box._n === h.loc.page && box.querySelector('.so-text span')) this.markFound(box); }

  markFound(box) {
    const h = this._flash;
    if (!h || box._n !== h.loc.page) return;
    let pos = 0;
    for (const sp of box.querySelectorAll('.so-text span')) {
      const len = sp.textContent.length - 1;                  // each word span ends with a space
      if (pos < h.e && pos + len > h.s) sp.classList.add('found');
      pos += len + 1;
    }
    clearTimeout(this._ft);
    this._ft = setTimeout(() => { box.querySelectorAll('.so-text .found').forEach((x) => x.classList.remove('found')); this._flash = null; }, 2600);
  }
  clearSelection() { const s = window.getSelection(); if (s) s.removeAllRanges(); }
  apply() { this.relayout(); }
  relayout() { if (this.pages.length) this.show(); }

  destroy() {
    window.removeEventListener('resize', this._resize);
    if (this._io) this._io.disconnect();
    this.wrap.remove();
  }
}
