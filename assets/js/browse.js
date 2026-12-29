'use strict';
/* Browse tab: free public-domain catalogs and your own OPDS catalogs (Calibre, Calibre-Web, Kavita, ...). */

const Browse = {
  custom: store.get('er.sources', []),
  stack: [],          // opened feeds, newest last: { source, url, feed, title, scroll }
  downloads: {},      // id -> { entry, pct }
  saved: store.get('er.dl', {}),   // entry id -> file name of a book downloaded from a catalog
  sheetEntry: null,
  queue: [],
  busyLoads: 0,
  io: null,
  // the languages chosen once (More → Languages): Browse and search show books in them; none = every language.
  // The first is the main one: the shelves are in it, and each other language gets its own shelf.
  langs: (() => { const l = store.get('er.langs', null); if (Array.isArray(l)) return l; const old = store.get('er.lang', ''); return old ? [old] : []; })(),
  get lang() { return this.langs[0] || ''; },
  LANGS: [['', 'All'], ['en', 'English'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['it', 'Italian'], ['pt', 'Portuguese'], ['ru', 'Russian'], ['zh', 'Chinese'], ['ja', 'Japanese'], ['ar', 'Arabic'], ['hi', 'Hindi'], ['la', 'Latin'],
    ['bn', 'Bengali'], ['pa', 'Punjabi'], ['sa', 'Sanskrit'], ['ta', 'Tamil'], ['te', 'Telugu'], ['ur', 'Urdu'], ['gu', 'Gujarati'],
    ['pl', 'Polish'], ['uk', 'Ukrainian'], ['he', 'Hebrew'], ['ko', 'Korean']],
  tab: 'home',          // home or ext (Add sources)
  btab: store.get('er.btab', 'shelves'),   // the Browse home's tab: shelves or sources
  pins: store.get('er.pins', []),          // sources pinned to the top of Sources
  // shelves on the Browse home when the source list has none of its own (kitab-sources/shelves.json overrides these)
  SHELVES: [{"id": "lang", "title": "In {language}", "byLang": {"en": {"title": "Popular in English", "mix": [{"source": "gutenberg", "list": "popular"}, {"source": "open-library", "list": "popular"}]}, "es": {"mix": [{"source": "wikisource-es", "list": "novelas"}, {"source": "openstax", "list": "es"}]}, "fr": {"mix": [{"source": "wikisource-fr", "list": "romans"}, {"source": "wikisource-fr", "list": "contes"}]}, "de": {"mix": [{"source": "wikisource-de", "list": "romane"}, {"source": "wikisource-de", "list": "maerchen"}]}, "it": {"mix": [{"source": "wikisource-it", "list": "romanzi"}, {"source": "wikisource-it", "list": "racconti"}]}, "pt": {"mix": [{"source": "wikisource-pt", "list": "romances"}, {"source": "wikisource-pt", "list": "contos"}]}, "ru": {"mix": [{"source": "wikisource-ru", "list": "romany"}, {"source": "wikisource-ru", "list": "rasskazy"}]}, "ar": {"mix": [{"source": "african-storybook", "list": "ar"}]}}}, {"id": "popular", "title": "Popular classics", "mix": [{"source": "gutenberg", "list": "popular"}, {"source": "open-library", "list": "popular"}, {"source": "internet-archive", "list": "popular"}]}, {"id": "fiction", "title": "Novels and stories", "mix": [{"source": "open-library", "list": "fiction"}, {"source": "gutenberg", "list": "fiction"}, {"source": "wikisource", "list": "novels"}]}, {"id": "scans", "title": "From the world's libraries", "about": "Scanned by public and university libraries", "mix": [{"source": "internet-archive", "list": "popular"}, {"source": "internet-archive", "list": "classics"}]}, {"id": "children", "title": "For children", "mix": [{"source": "gutenberg", "list": "children"}, {"source": "open-library", "list": "children"}, {"source": "african-storybook", "list": "en"}]}, {"id": "textbooks", "title": "Free textbooks", "mix": [{"source": "openstax", "list": "all"}]}, {"id": "poetry", "title": "Poetry", "mix": [{"source": "open-library", "list": "poetry"}, {"source": "gutenberg", "list": "poetry"}, {"source": "wikisource", "list": "poems"}]}, {"id": "history", "title": "History", "mix": [{"source": "open-library", "list": "history"}, {"source": "gutenberg", "list": "history"}]}, {"id": "science", "title": "Science", "mix": [{"source": "open-library", "list": "science"}, {"source": "gutenberg", "list": "science"}]}, {"id": "philosophy", "title": "Philosophy", "mix": [{"source": "open-library", "list": "philosophy"}]}, {"id": "plays", "title": "Plays", "mix": [{"source": "wikisource", "list": "plays"}]}],
  shelfCache: {},      // shelf key -> { entries, src, at }

  init() {
    $('#goExt').onclick = () => this.go('ext');
    $$('[data-btab]').forEach((b) => { b.onclick = () => this.setBtab(b.dataset.btab); });
    this.bindSwipe();
    $$('#pane-browse [data-go]').forEach((b) => { b.onclick = () => this.go(b.dataset.go); });
    ExtUI.init();
    this.drawLangPick();
    $('#addSource').onclick = () => this.addSource();
    const gs = $('#globalSearch');
    if (gs) gs.onsubmit = (e) => { e.preventDefault(); this.globalSearch($('#globalQuery').value.trim()); };
    $('#feedBack').onclick = () => this.back();
    $('#feedSearch').onsubmit = (e) => { e.preventDefault(); this.search($('#feedQuery').value.trim()); };
    $('#sheetClose').onclick = () => this.closeSheet();
    $('#sheetScrim').onclick = () => this.closeSheet();
    this.renderSources();
  },

  /* ---------------- source list ---------------- */
  renderSources() {
    const inFeed = this.stack.length > 0;
    $('#sourceView').classList.toggle('hidden', inFeed || this.tab !== 'home');
    $('#extView').classList.toggle('hidden', inFeed || this.tab !== 'ext');
    $('#feedView').classList.toggle('hidden', !inFeed);
    if (inFeed) return;
    if (this.tab === 'ext') return ExtUI.render();
    if (typeof App !== 'undefined' && App.tab === 'browse') ExtUI.warm();     // only once Browse is really on screen
    const sourcesTab = this.btab === 'sources';
    $$('[data-btab]').forEach((b) => { b.classList.toggle('on', b.dataset.btab === this.btab); b.setAttribute('aria-selected', String(b.dataset.btab === this.btab)); });
    $('#btabShelves').classList.toggle('hidden', sourcesTab);
    $('#btabSources').classList.toggle('hidden', !sourcesTab);
    this.drawShelves();
    // Sources, like a manga reader's: pinned ones first, then one group per language; a dot says whether each works today
    const dot = (s) => {
      const h = s.ext && s.def ? Sources.health(s.def.id) : null;
      if (!h) return '';
      const [cls, what] = h.working === false ? ['bad', 'Not working right now'] : h.working === null ? ['unk', 'Could not be checked today'] : ['ok', 'Working'];
      return `<i class="src-dot ${cls}" title="${what}" aria-label="${what}"></i>`;
    };
    const card = (s, custom) => `
      <div class="source srow" data-src="${esc(s.id)}" role="button" tabindex="0">
        <span class="src-icon">${s.icon || '🌐'}</span>
        <span class="src-text"><b>${esc(s.name)} ${dot(s)}</b><small>${esc((s.def && (s.def.blurb || s.def.license)) || s.blurb || s.url)}</small>${this.downNote(s)}</span>
        ${custom ? `<button class="src-del" data-del="${esc(s.id)}" aria-label="Remove catalog">✕</button>` : ''}
        <button class="src-pin${this.pins.includes(s.id) ? ' on' : ''}" data-pin="${esc(s.id)}" aria-label="${this.pins.includes(s.id) ? 'Unpin' : 'Pin to the top'}">${this.pins.includes(s.id) ? '★' : '☆'}</button>
      </div>`;
    const all = Sources.catalogs().map((s) => ({ s, custom: false })).concat(this.custom.map((s) => ({ s, custom: true })));
    const langOf = (s) => (s.ext && s.def ? s.def.lang : s.lang) || 'multi';
    const groups = new Map();
    const add = (name, x) => { if (!groups.has(name)) groups.set(name, []); groups.get(name).push(x); };
    const pinned = all.filter((x) => this.pins.includes(x.s.id));
    // with languages chosen, a source with no books in them is left out (pinned ones and your own catalogs always show)
    let hidden = 0;
    const fits = (x) => x.custom || this.showAllSources || this.speaksAny(x.s) || (langOf(x.s) === 'multi' && !(x.s.def && x.s.def.langFilter));
    for (const x of all) {
      if (this.pins.includes(x.s.id)) continue;
      if (!fits(x)) { hidden++; continue; }
      const l = langOf(x.s);
      add(x.custom ? 'Your catalogs' : l === 'multi' ? 'Many languages' : this.langName(l), Object.assign({ lang: l }, x));
    }
    // your languages first, then the others by name
    const rank = (name) => { if (name === 'Many languages') return [0, '']; if (name === 'Your catalogs') return [3, '']; const c = (this.LANGS.find(([, n]) => n === name) || [name])[0]; const i = this.langs.indexOf(c); return [i >= 0 ? 1 : 2, i >= 0 ? String(i) : name]; };
    const order = [...groups.keys()].sort((a, b) => { const x = rank(a), y = rank(b); return x[0] - y[0] || x[1].localeCompare(y[1]); });
    // sources you have not added yet, from the source lists, on the same page: what each has, and + to add it
    const more = this.moreSources();
    const moreFit = more.filter((e) => this.showAllSources || this.entryFits(e));
    hidden += more.length - moreFit.length;
    const moreCard = (e) => `
      <div class="source srow add" data-add="${esc(e.id)}" data-repo="${esc(e.repo)}" role="button" tabindex="0">
        <span class="src-icon">${esc(e.icon || '🧩')}</span>
        <span class="src-text"><b>${esc(String(e.name || e.id).slice(0, 60))}</b><small>${esc(String(e.blurb || e.license || '').slice(0, 140))}</small><small class="langs">${esc(this.entryLangs(e))}</small></span>
        <button class="src-add" data-addbtn="${esc(e.id)}" aria-label="Add ${esc(String(e.name || e.id).slice(0, 60))}">+</button>
      </div>`;
    const langWord = this.langs.length ? this.langsText() : '';
    $('#sourceList').innerHTML = (pinned.length ? `<h3 class="subhead">Pinned</h3>${pinned.map((x) => card(x.s, x.custom)).join('')}` : '')
      + order.map((g) => `<h3 class="subhead">${esc(g)}</h3>${groups.get(g).map((x) => card(x.s, x.custom)).join('')}`).join('')
      + (moreFit.length ? `<h3 class="subhead">More sources <small class="muted">· tap + to add</small></h3>${moreFit.map(moreCard).join('')}` : '')
      + (hidden || this.showAllSources ? `<button class="chip showall" id="srcShowAll">${this.showAllSources ? (langWord ? `Only sources with books in ${esc(langWord)}` : 'Show fewer') : `${hidden} more source${hidden === 1 ? '' : 's'} without books in ${esc(langWord)} · Show`}</button>` : '');
    const sa = $('#srcShowAll');
    if (sa) sa.onclick = () => { this.showAllSources = !this.showAllSources; this.renderSources(); };
    $$('#sourceList [data-add]').forEach((row) => {
      row.onclick = (e) => {
        if (e.target.closest('[data-addbtn]')) return this.addFromList(row.dataset.add, row.dataset.repo, row.querySelector('[data-addbtn]'));
        this.peekSource(row.dataset.add);                      // look inside before adding
      };
    });
    $$('#sourceList [data-src]').forEach((b) => {
      b.onclick = (e) => {
        if (e.target.closest('[data-del], [data-pin]')) return;
        this.openSource(this.all().find((s) => s.id === b.dataset.src));
      };
    });
    $$('#sourceList [data-pin]').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation();
        const id = b.dataset.pin;
        this.pins = this.pins.includes(id) ? this.pins.filter((x) => x !== id) : this.pins.concat(id);
        store.set('er.pins', this.pins);
        this.renderSources();
      };
    });
    $$('#sourceList [data-del]').forEach((b) => {
      b.onclick = async (e) => {
        e.stopPropagation();
        if (!(await App.dialog({ title: 'Remove catalog?', message: 'Books you already downloaded stay in your library.', ok: 'Remove', danger: true }))) return;
        this.custom = this.custom.filter((s) => s.id !== b.dataset.del);
        store.set('er.sources', this.custom);
        this.renderSources();
      };
    });
  },

  showAllSources: false,

  /** Shelves or Sources. from: the side the new tab slides in from after a swipe. */
  setBtab(tab, from) {
    if (tab === this.btab && !from) return;
    this.btab = tab;
    store.set('er.btab', this.btab);
    this.renderSources();
    $('#pane-browse').scrollTop = 0;
    const el = tab === 'sources' ? $('#btabSources') : $('#btabShelves');
    el.classList.remove('slide-l', 'slide-r');
    if (from) { void el.offsetWidth; el.classList.add(from === 'right' ? 'slide-l' : 'slide-r'); }
  },

  /** A sideways swipe on Browse moves between Shelves and Sources (a shelf of covers still scrolls sideways itself). */
  bindSwipe() {
    const view = $('#sourceView');
    let t0 = null;
    view.addEventListener('touchstart', (e) => {
      const el = e.target;
      if (e.touches.length !== 1 || (el.closest && el.closest('input, textarea'))) { t0 = null; return; }
      // a shelf of covers scrolls sideways itself: the swipe changes tab only when the shelf could not move (at its end)
      const row = [...this.ancestors(el, view)].find((a) => a.scrollWidth > a.clientWidth + 4 && /auto|scroll/.test(getComputedStyle(a).overflowX));
      t0 = { x: e.touches[0].clientX, y: e.touches[0].clientY, at: Date.now(), row, left: row ? row.scrollLeft : 0 };
    }, { passive: true });
    view.addEventListener('touchend', (e) => {
      if (!t0) return;
      const t = e.changedTouches[0], dx = t.clientX - t0.x, dy = t.clientY - t0.y, took = Date.now() - t0.at, row = t0.row;
      const moved = row && Math.abs(row.scrollLeft - t0.left) > 2;
      t0 = null;
      if (moved || Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.6 || took > 800) return;
      if (dx < 0 && this.btab === 'shelves') this.setBtab('sources', 'right');
      else if (dx > 0 && this.btab === 'sources') this.setBtab('shelves', 'left');
    }, { passive: true });
  },

  *ancestors(el, stop) { for (let a = el; a && a !== stop; a = a.parentElement) yield a; },

  /** Sources in the source lists that are not added yet (the lists load in the background). */
  moreSources() {
    const have = new Set(Sources.list().map((d) => d.id).concat(Object.keys(Sources.builtin)));
    const out = [], seen = new Set();
    for (const r of Sources.repos) {
      const ix = Sources.indexes[r.url];
      for (const e of (ix && ix.sources) || []) {
        if (have.has(e.id) || seen.has(e.id)) continue;
        seen.add(e.id);
        out.push(Object.assign({ repo: r.url }, e));
      }
    }
    return out.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  },

  /** The languages a listed source has books in (the list says; an older list only has its main language). */
  entryLangCodes(e) { return Array.isArray(e.langs) && e.langs.length ? e.langs : e.lang && e.lang !== 'multi' ? [e.lang] : []; },
  entryFits(e) { const l = this.entryLangCodes(e); return !this.langs.length || !l.length || this.langs.some((c) => l.includes(c)); },
  entryLangs(e) {
    const l = this.entryLangCodes(e);
    if (!l.length) return e.lang === 'multi' ? 'Many languages' : '';
    const names = l.map((c) => this.langName(c));
    return names.length > 4 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ');
  },

  /** + on a source: checked and added, then it is one of yours. */
  async addFromList(id, repoUrl, btn) {
    const repo = Sources.repos.find((r) => r.url === repoUrl), ix = repo && Sources.indexes[repo.url];
    const e = ix && ix.sources.find((x) => x.id === id);
    if (!e) return App.toast('That source is not in the list any more', 3000);
    if (btn) { btn.disabled = true; btn.classList.add('spin'); }
    try {
      await Sources.install(repo, e);
      App.toast(`Added ${e.name}`);
    } catch (err) {
      App.toast(err.message || 'Could not add it', 5000);
    }
    this.renderSources();
  },

  /** Tapping a source not added yet opens it to look around, without adding it. */
  async peekSource(id) {
    busy(true, 'Opening…');
    let def = null;
    try { def = await Sources.previewDef(id); } finally { busy(false); }
    if (!def) return App.toast('Could not open that source right now', 3000);
    this.openSource(Sources.asCatalog(def));
  },

  langName(c) { return (this.LANGS.find(([k]) => k === c) || [])[1] || c; },
  langsText() { return this.langs.length ? this.langs.map((c) => this.langName(c)).join(', ') : 'All languages'; },

  /** "Books in English, Hindi ›" on Browse, and the Languages row in More. */
  drawLangPick() {
    $$('.langpick').forEach((b) => { b.innerHTML = `<span>🌐</span> Books in ${esc(this.langsText())} <span class="chev">›</span>`; b.onclick = () => this.pickLangs(); });
    $$('.langpick-now').forEach((x) => { x.textContent = this.langsText(); });
    $$('.langpick-row').forEach((b) => { b.onclick = () => this.pickLangs(); });
  },

  /** Choose the languages once: switches, the first one turned on is the main language. */
  async pickLangs() {
    let chosen = this.langs.slice();
    const box = document.createElement('div');
    box.className = 'langlist';
    const draw = () => {
      box.innerHTML = this.LANGS.filter(([c]) => c).map(([c, n]) => `<label class="set-row"><span>${esc(n)}${chosen[0] === c && chosen.length > 1 ? ' <small class="muted">· main</small>' : ''}</span><input type="checkbox" class="switch" data-l="${c}"${chosen.includes(c) ? ' checked' : ''}></label>`).join('');
      box.querySelectorAll('[data-l]').forEach((x) => { x.onchange = () => { chosen = x.checked ? chosen.concat(x.dataset.l) : chosen.filter((c) => c !== x.dataset.l); draw(); }; });
    };
    draw();
    const ok = await App.dialog({ title: 'Languages', message: 'Show books in these languages. None turned on: every language.', extra: box, ok: 'Done' });
    if (!ok) return;
    this.setLangs(chosen);
  },

  setLangs(list) {
    this.langs = list.filter((c, i) => c && list.indexOf(c) === i && this.LANGS.some(([k]) => k === c));
    store.set('er.langs', this.langs);
    this.drawLangPick();
    if (this._shelvesBox) this._shelvesBox._key = '';
    if (!this.stack.length && this.tab === 'home') this.drawShelves();
    const view = this.stack[this.stack.length - 1];
    if (view && view.source.id === 'all' && view.q) this.globalSearch(view.q);
  },

  /** Does a catalog have books in any of the languages chosen? */
  speaksAny(src) { return !this.langs.length || this.langs.some((l) => this.speaks(src, l)); },

  /** Whether a catalog can answer in the chosen language: it filters by language itself, or it is in that language. */
  speaks(src, lang) {
    if (!lang) return true;
    if (src.ext) return !!((src.def.langFilter && src.def.langFilter.values && src.def.langFilter.values[lang]) || src.def.lang === lang);
    return src.lang === lang;
  },

  /** Moves between the Browse home and Add sources. */
  go(tab) {
    this.tab = tab;
    this.renderSources();
    $('#pane-browse').scrollTop = 0;
  },

  all() { return Sources.catalogs().concat(this.custom); },

  /* ---------------- shelves: rows of covers on the Browse home ---------------- */
  shelfList() {
    let list = this.SHELVES;
    for (const r of Sources.repos) { const ix = Sources.indexes[r.url]; if (ix && ix.shelves && ix.shelves.length) { list = ix.shelves; break; } }
    const out = [];
    for (const sh of list) {
      if (sh.byLang) {                      // a shelf for each other language chosen (or for the only one), first
        const extra = this.langs.length > 1 ? this.langs.slice(1) : this.langs;
        extra.slice().reverse().forEach((c) => {
          const pick = sh.byLang[c];
          if (pick) out.unshift(Object.assign({ id: sh.id + '-' + c, title: String(sh.title || '').replace('{language}', this.langName(c)), lang: c }, pick));
        });
      } else if (sh.mix || (sh.source && sh.list)) out.push(sh);
    }
    // a shelf mixes lists from several sources; a source that is down today drops out of it
    return out.map((sh) => Object.assign({}, sh, { mix: (sh.mix || [{ source: sh.source, list: sh.list }]).filter((p) => { const h = Sources.health(p.source); return !h || h.working !== false; }) }))
      .filter((sh) => sh.mix.length);
  },

  drawShelves() {
    const box = $('#shelves');
    if (!box) return;
    this._shelvesBox = box;
    const list = this.shelfList();
    const key = list.map((sh) => sh.id).join('|') + '#' + this.langs.join(',');
    if (box._key === key) return;                 // the same shelves are already on screen
    box._key = key;
    if (this._shelfIo) this._shelfIo.disconnect();
    if (this._moreIo) this._moreIo.disconnect();
    box.innerHTML = '<div id="shelfEnd" class="shelf-end"></div>';
    this._shown = new Set();                      // source:list pairs already on a shelf
    this._filled = new Set();                     // the lists already on a filled shelf
    this._claims = null;
    this._pool = null; this._rr = 0;
    this._shelfIo = new IntersectionObserver((seen) => {
      for (const e of seen) {
        if (!e.isIntersecting) continue;
        this._shelfIo.unobserve(e.target);
        this.fillShelf(e.target._sh, e.target);
      }
    }, { rootMargin: '300px 0px' });
    list.forEach((sh) => this.addShelf(sh));
    // below the chosen shelves, more keep coming as you scroll: every list of every source, mixed
    this._moreIo = new IntersectionObserver((seen) => { if (seen.some((e) => e.isIntersecting)) this.moreShelves(); }, { rootMargin: '600px 0px' });
    this._moreIo.observe($('#shelfEnd'));
  },

  addShelf(sh) {
    const parts = sh.mix || [{ source: sh.source, list: sh.list }];
    const keys = parts.map((p) => p.source + ':' + p.list);
    if (!sh.mix && this._shown.has(keys[0])) return false;
    keys.forEach((k) => this._shown.add(k));
    const el = document.createElement('section');
    el.className = 'bshelf';
    el._sh = sh;
    el.innerHTML = `<div class="shelf-head"><div><h3>${esc(sh.title)}</h3>${sh.about ? `<small>${esc(sh.about)}</small>` : ''}</div><button class="see-all">See all ›</button></div>
      <div class="shelf-row">${'<span class="shelf-wait"></span>'.repeat(3)}</div>`;
    el.querySelector('.see-all').onclick = () => this.openShelf(sh);
    $('#shelves').insertBefore(el, $('#shelfEnd'));
    this._shelfIo.observe(el);
    return true;
  },

  /** Every source this phone can use (built in, installed, or in the store), with its lists not shown yet. */
  async shelfPool() {
    const ids = new Set(Object.keys(Sources.builtin).concat(Object.keys(Sources.installed)));
    for (const r of Sources.repos) { const ix = Sources.indexes[r.url]; if (ix) ix.sources.forEach((x) => ids.add(x.id)); }
    const pool = [];
    for (const id of ids) {
      const h = Sources.health(id);
      if (h && h.working === false) continue;
      let def = null;
      try { def = await Sources.previewDef(id); } catch (e) { def = null; }
      if (!def || !(def.browse || []).length) continue;
      if (this.lang && !this.speaks(Sources.asCatalog(def), this.lang)) continue;
      pool.push({ def, lists: def.browse.filter((b) => !this._shown.has(def.id + ':' + b.key)) });
    }
    return pool;
  },

  async moreShelves() {
    if (this._moreBusy) return;
    this._moreBusy = true;
    const box = this._shelvesBox;
    try {
      if (!this._pool) this._pool = await this.shelfPool();
      if (box !== this._shelvesBox) return;
      let added = 0, guard = 0;
      while (added < 3 && this._pool.some((p) => p.lists.length) && guard++ < 200) {
        const p = this._pool[this._rr++ % this._pool.length];
        const b = p.lists.shift();
        if (b && !this._shown.has(p.def.id + ':' + b.key) && this.addShelf({ id: `auto-${p.def.id}-${b.key}`, title: b.label, about: p.def.name, source: p.def.id, list: b.key })) added++;
      }
      if (!this._pool.some((p) => p.lists.length)) {           // every list of every source is on a shelf
        const end = $('#shelfEnd');
        if (end) end.innerHTML = '<p class="shelf-done">That’s every shelf. Search or add sources for more.</p>';
        if (end && this.lang) setTimeout(() => {                  // a language with few books: say so instead of an empty page
          if (box === this._shelvesBox && !document.querySelector('#shelves .bshelf')) end.innerHTML = `<p class="shelf-done">Few free books in ${esc((this.LANGS.find(([c]) => c === this.lang) || [])[1] || this.lang)} yet. Search may still find some.</p>`;
        }, this.SHELF_WAIT + 1000);
        this._moreIo.disconnect();
      }
    } catch (e) { /* try again on the next scroll */ }
    finally {
      this._moreBusy = false;
      // still short of the bottom of the screen: keep going
      const end = $('#shelfEnd');
      if (end && this._pool && this._pool.some((q) => q.lists.length) && end.getBoundingClientRect().top < window.innerHeight + 600) setTimeout(() => this.moreShelves(), 50);
    }
  },

  /** Books with a real cover go first; when a shelf has enough of them, the ones without a cover wait for "See all". */
  coversFirst(entries) {
    const withCover = entries.filter((e) => e.cover), without = entries.filter((e) => !e.cover);
    return withCover.length >= 6 ? withCover : withCover.concat(without);
  },

  /** Can this list be on a shelf now (its source is there and has the language chosen)? Asks no library. */
  async partFits(p, lang = this.lang) {
    const def = await Sources.previewDef(p.source).catch(() => null);
    if (!def) return null;
    const src = Sources.asCatalog(def);
    if (lang && !this.speaks(src, lang)) return null;          // a source without that language leaves the shelf
    const b = (def.browse || []).find((x) => x.key === p.list);
    // a list that cannot be asked in one language only stays when the whole source is in that language
    if (lang && b && !/\{lang\}/.test(b.url) && def.type !== 'catalog' && def.lang !== lang) return null;
    return { def, src };
  },

  /** How long a shelf waits for a library before it shows what it has (or goes away, when it has nothing). */
  SHELF_WAIT: 15000,

  /** One list of one source: its first page, ready for a shelf. */
  async shelfPart(p, lang = this.lang) {
    const ok = await this.partFits(p, lang);
    if (!ok) return null;
    const { def, src } = ok;
    const feed = await Sources.load(`ext:${def.id}?op=browse&k=${encodeURIComponent(p.list)}&page=1${lang ? '&lang=' + lang : ''}`);
    const entries = (feed.entries || []).filter((e) => e.title && !e.nav);
    entries.forEach((e) => { e._src = src; });
    return { src, def, list: p.list, entries, next: feed.next || null };
  },

  titleKey(e) { return String(e.title).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); },

  /** Books from several lists, taken in turn (one from each), without the same title twice. */
  interleave(lists, seen) {
    const out = [], idx = lists.map(() => 0);
    for (let more = true; more;) {
      more = false;
      lists.forEach((l, i) => {
        while (idx[i] < l.length) {
          const e = l[idx[i]++];
          const t = String(e.title).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
          if (seen.has(t)) continue;
          seen.add(t); out.push(e); more = true; break;
        }
      });
    }
    return out;
  },

  /* A shelf as it was last time, kept on the phone for a day, so Browse shows it at once while it refreshes. */
  shelfKey(id) { return 'er.shelf.' + id + (this.lang ? '@' + this.lang : ''); },
  cacheId(sh) { return sh.id + (this.lang ? '@' + this.lang : ''); },

  keepShelf(sh, hit) {
    const small = (v, d = 0) => (Array.isArray(v) ? v.slice(0, 10).map((x) => small(x, d + 1)) : v && typeof v === 'object' && d < 3
      ? Object.fromEntries(Object.entries(v).slice(0, 30).map(([k, x]) => [k, small(x, d + 1)])) : typeof v === 'string' ? v.slice(0, 300) : v);
    const items = hit.entries.slice(0, 12).map((e) => {
      const m = e.detail && /[?&]c=([^&]+)/.exec(e.detail);
      return {
        e: { id: e.id, title: e.title, authors: e.authors, summary: (e.summary || '').slice(0, 600), cover: e.cover, formats: e.formats, read: e.read, tags: (e.tags || []).slice(0, 16), note: e.note, detail: e.detail, src: e._src && e._src.def ? e._src.def.id : '' },
        ctx: m && Sources.ctx[m[1]] ? [m[1], small(Sources.ctx[m[1]])] : null,
      };
    });
    const text = JSON.stringify({ at: Date.now(), items });
    if (text.length < 80000) { try { localStorage.setItem(this.shelfKey(sh.id), text); } catch (e) { /* storage full: just not kept */ } }
  },

  async keptShelf(sh) {
    const k = store.get(this.shelfKey(sh.id), null);
    if (!k || !k.items || Date.now() - k.at > 86400e3) return null;
    const entries = [];
    for (const it of k.items) {
      const def = it.e.src && await Sources.previewDef(it.e.src).catch(() => null);
      if (!def) continue;
      if (it.ctx) Sources.ctx[it.ctx[0]] = it.ctx[1];
      entries.push(Object.assign({}, it.e, { authors: it.e.authors || [], formats: it.e.formats || [], _src: Sources.asCatalog(def) }));
    }
    return entries.length ? { parts: [], entries, seen: new Set(entries.map((e) => String(e.title).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim())), at: 0, kept: true } : null;
  },

  async fillShelf(sh, el) {
    const row = el.querySelector('.shelf-row');
    // last time's books first, at once (they are replaced by fresh ones below)
    if (!this.shelfCache[this.cacheId(sh)]) {
      const kept = await this.keptShelf(sh).catch(() => null);
      if (kept && !row.querySelector('[data-book]')) { row.innerHTML = ''; this.appendToShelf(row, kept, kept.entries); }
    }
    let hit = this.shelfCache[this.cacheId(sh)];
    if (hit && Date.now() - hit.at <= 3600e3) return this.showShelf(sh, el, hit);
    const box = this._shelvesBox, filled = this._filled;
    // which of its lists can be here. A list already on a shelf above is left out when the shelf has others (in one
    // language most libraries drop out, and two shelves would show the same books); with no list left, no shelf.
    // Shelves decide in turn, top to bottom.
    const mix = sh.mix || [{ source: sh.source, list: sh.list }];
    const key = (p) => p.source + ':' + p.list + '@' + (sh.lang || this.lang);   // the same list in another language is another list
    const use = await (this._claims = (this._claims || Promise.resolve()).then(async () => {
      const fits = await Promise.all(mix.map((p) => this.partFits(p, sh.lang || this.lang)));
      const can = mix.filter((p, i) => fits[i]);
      const fresh = can.filter((p) => !filled.has(key(p)));
      fresh.forEach((p) => filled.add(key(p)));
      return fresh;
    }).catch(() => []));
    if (box !== this._shelvesBox) return;                       // the shelves were drawn again meanwhile
    if (!use.length) { if (!row.querySelector('[data-book]')) el.remove(); return; }
    // every library is asked at once; the shelf shows books as soon as the first answers (a slow library joins later)
    const got = new Array(use.length).fill(null);
    let left = use.length;
    const draw = () => {
      const parts = got.filter((x) => x && x.entries.length);
      if (!parts.length) return;
      parts.forEach((p) => { p.entries = p.entries.filter((e) => this.tagFits(sh, e)); });
      const seen = new Set();
      // covers first within each source, then one from each source in turn
      let entries = this.coversFirst(this.interleave(parts.map((p) => this.coversFirst(p.entries)), seen));
      // books already on a shelf above go to the end (in one language, shelves can share their few top books)
      const above = new Set();
      for (let x = el.previousElementSibling; x; x = x.previousElementSibling) if (x._titles) x._titles.forEach((t) => above.add(t));
      const isNew = (e) => !above.has(this.titleKey(e));
      entries = entries.filter(isNew).concat(entries.filter((e) => !isNew(e)));
      el._titles = new Set(entries.slice(0, 8).map((e) => this.titleKey(e)));
      hit = this.shelfCache[this.cacheId(sh)] = { parts, entries, seen, at: Date.now() };
      if (!left) this.keepShelf(sh, hit);
      if (box === this._shelvesBox && el.isConnected) this.showShelf(sh, el, hit);
    };
    const timer = setTimeout(() => { if (!got.some((x) => x && x.entries.length) && !row.querySelector('[data-book]')) el.remove(); }, this.SHELF_WAIT);
    await Promise.all(use.map((p, i) => this.shelfPart(p, sh.lang || this.lang).catch(() => null).then((part) => { got[i] = part; left--; draw(); })));
    clearTimeout(timer);
    if (!got.some((x) => x && x.entries.length) && !row.querySelector('[data-book]')) el.remove();   // nothing to show: no shelf
  },

  /** A shelf's tag rules, from shelves.json: "tags": { "avoid": ["fiction"], "need": ["juvenile"] }. A book whose
   *  tags hold a word to avoid leaves the shelf; with "need", a book stays only if a tag holds one of those words.
   *  A book with no tags at all stays (nothing to judge it by). Words match whole words, in any case. */
  tagFits(sh, e) {
    const rule = sh && sh.tags;
    const tags = e && e.tags;
    if (!rule || !tags || !tags.length) return true;
    const words = (list) => (Array.isArray(list) ? list : []).map((w) => String(w).toLowerCase().trim()).filter(Boolean);
    const text = ' ' + tags.join(' | ').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ') + ' ';
    const has = (w) => text.includes(' ' + w.replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ');
    if (words(rule.avoid).some(has)) return false;
    const need = words(rule.need);
    return !need.length || need.some(has);
  },

  /** Puts a shelf's books on screen (unless you are already looking along it). */
  showShelf(sh, el, hit) {
    const row = el.querySelector('.shelf-row');
    if (!hit.entries.length) { if (!row.querySelector('[data-book]')) el.remove(); return; }
    if (row.scrollLeft > 10 && row.querySelector('[data-book]')) return;   // you are reading along it: leave it
    row.innerHTML = '';
    this.appendToShelf(row, hit, hit.entries);
    row.scrollLeft = 0;                         // a shelf starts at its first book
    // sideways, too: the next page of every list comes when you reach the end of the row
    row.onscroll = () => {
      const waiting = hit.parts.filter((p) => p.next);
      if (row._busy || !waiting.length || hit.entries.length >= 120) return;
      if (row.scrollLeft + row.clientWidth < row.scrollWidth - row.clientWidth * 0.8) return;
      row._busy = true;
      Promise.all(waiting.map((p) => Sources.load(p.next).then((f) => {
        const got = (f.entries || []).filter((e) => e.title && !e.nav);
        got.forEach((e) => { e._src = p.src; });
        p.next = got.length ? f.next || null : null;
        return got;
      }).catch(() => { p.next = null; return []; }))).then((lists) => {
        const more = this.interleave(lists.map((l) => l.filter((e) => this.tagFits(sh, e))), hit.seen);
        hit.entries = hit.entries.concat(more);
        this.appendToShelf(row, hit, more);
      }).finally(() => { row._busy = false; });
    };
  },

  appendToShelf(row, hit, entries) {
    const from = row.querySelectorAll('[data-book]').length;
    row.insertAdjacentHTML('beforeend', entries.map((e, i) => this.rowHtml(e, from + i)).join(''));
    row.querySelectorAll('[data-book]').forEach((b) => { if (!b._bound) { b._bound = true; b.onclick = () => this.showBook(hit.entries[b.dataset.book]); } });
  },

  /** "See all": the source, opened on that list. */
  async openShelf(sh) {
    if (sh.mix) sh = Object.assign({}, sh, sh.mix[0]);            // a mixed shelf opens its first list
    const def = await Sources.previewDef(sh.source);
    if (!def) return App.toast('This shelf is not available right now');
    const src = Sources.asCatalog(def);
    await this.open(src, src.url, src.name);
    const view = this.stack[this.stack.length - 1];
    if (!view || !view.tabs) return;
    const i = view.tabs.findIndex((t) => t.url.includes('k=' + encodeURIComponent(sh.list) + '&'));
    if (i > 0) this.switchTab(i);
  },

  /** "Not working right now", when the store's daily check says so. */
  downNote(s) {
    const h = s.ext && s.def ? Sources.health(s.def.id) : null;
    if (!h || h.working !== false) return '';
    const when = h.checkedAt ? new Date(h.checkedAt) : null;
    const ago = when && !isNaN(when) ? Math.max(0, Math.round((Date.now() - when) / 864e5)) : null;
    return `<small class="down">⚠️ Not working right now${ago == null ? '' : ago === 0 ? ' · checked today' : ` · checked ${ago} day${ago === 1 ? '' : 's'} ago`}</small>`;
  },

  /** One place that reads a feed: built-in and your own catalogs (OPDS), or an installed source (ext: addresses). */
  /** A private address (this phone, your home network): only the catalog that lives there may use it. */
  localTarget(url) {
    let h;
    try { h = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, ''); } catch (e) { return false; }
    return h === 'localhost' || !h.includes('.') && !h.includes(':') || /\.(local|lan|home|internal|localdomain)$/.test(h)
      || /^(10|127|0)\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || /^169\.254\./.test(h) || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h)
      || /^(::1?|f[cd][0-9a-f]{2}:.*|fe80:.*)$/.test(h);
  },

  guardLocal(url, src) {
    if (!this.localTarget(url)) return;
    let own = '', to = '';
    try { own = new URL(src.url).host; to = new URL(url).host; } catch (e) { /* refused below */ }
    if (!own || own !== to) throw new Error('This catalog tried to reach a device on your own network, so Kitab stopped it');
  },

  async loadFeed(url, src) {
    if (/^ext:/.test(url)) return Object.assign(await Sources.load(url), { url });
    if (src && !src.ext) this.guardLocal(url, src);
    if (src && src.ext && !Sources.hostOk(src.def, url)) throw new Error('This source tried to reach a website it did not declare, so Kitab stopped it');
    return Opds.load(url);
  },

  async addSource() {
    const url = await App.dialog({
      title: 'Add a catalog', message: 'Paste the OPDS address of a Calibre, Calibre-Web or Kavita library, or any other OPDS catalog.',
      input: 'https://', ok: 'Add',
    });
    if (!url || !/^https?:\/\/\S+$/i.test(url.trim())) { if (url) App.toast('That does not look like a web address'); return; }
    busy(true, 'Checking the catalog…');
    try {
      let feed;
      try { feed = await Opds.load(url.trim()); } catch (e) {
        if (e.needsLogin || e.status === 401 || e.status === 403) throw new Error('This library needs a login. Kitab only uses libraries that anyone can read without one.');
        throw e;
      }
      const host = new URL(url.trim()).host;
      const src = { id: 'c' + Date.now(), name: feed.title || host, blurb: host, url: url.trim(), icon: '🌐' };
      this.custom.push(src);
      store.set('er.sources', this.custom);
      busy(false);
      this.renderSources();
      App.toast('Catalog added');
    } catch (e) {
      busy(false);
      App.toast(e.message || 'Could not read that catalog', 4000);
    }
  },

  /** Opens a search straight away (used by the floating book ideas in the library). */
  async searchIn(id, q) {
    const src = this.all().find((x) => x.id === id);
    if (!src) return;
    this.stack = [];
    const url = await Opds.searchUrl(src, null, q);
    if (url) this.open(src, url, `“${q}”`);
  },

  /* ---------------- feeds ---------------- */
  openSource(src) { return this.open(src, src.url, src.name); },

  async open(src, url, title) {
    const tok = (this._openTok = {});              // Back (or opening something else) meanwhile makes this answer stale
    if (!this.stack.length) {          // a fresh source: no leftovers from the last one under the spinner
      $('#feedList').innerHTML = '';
      $('#feedTitle').textContent = title || src.name;
      $('#feedSearch').classList.add('hidden');
      $('#feedMore').classList.add('hidden');
      $('#feedTabs').classList.add('hidden');
    }
    this.status('loading');
    try {
      const feed = await this.fillUp(await this.loadFeed(url, src), src);
      if (this._openTok !== tok) return;
      const view = { source: src, url, feed, title: title || feed.title, scroll: 0 };
      const tabs = this.stack.length ? null : this.tabsOf(feed, src);
      if (tabs) {          // like a manga reader: the source's lists along the top, the first list's books straight away
        const first = await this.fillUp(await this.loadFeed(tabs[0].url, src), src);
        if (this._openTok !== tok) return;
        if (!first.search || !first.search.href) first.search = feed.search;
        Object.assign(view, { url: tabs[0].url, feed: first, title: title || src.name, tabs, tab: 0 });
      }
      this.stack.push(view);
      this.renderFeed();
    } catch (e) {
      if (e.needsLogin || e.status === 401 || e.status === 403) e = new Error('This library needs a login. Kitab only uses libraries that anyone can read without one.');
      if (!this.stack.length) {   // nothing loaded yet: show an empty page with a header so Back still works
        $('#feedTitle').textContent = title || src.name;
        $('#feedSearch').classList.add('hidden');
        $('#feedList').innerHTML = '';
        $('#feedMore').classList.add('hidden');
      }
      if (this._openTok !== tok) return;
      this.status('error', e.message, () => this.open(src, url, title));
    }
  },

  /** A page of books that came out nearly empty (a catalog whose books are mostly in forms Kitab cannot read):
   *  the next pages are fetched straight away, up to three, so the screen is not two books and "Load more". */
  async fillUp(feed, src) {
    for (let n = 0; n < 3 && feed.next && (feed.entries || []).length < 8 && !(feed.entries || []).some((e) => e.nav); n++) {
      const more = await this.loadFeed(feed.next, src).catch(() => null);
      if (!more) break;
      feed.entries = (feed.entries || []).concat(this.fresh(feed.entries || [], more.entries || []));
      feed.next = more.next || null;
    }
    return feed;
  },

  /** The books of a next page that are not already in the list (a list of new books shifts while you read it). */
  fresh(have, more) {
    const key = (e) => e.id || e.nav || String(e.title).toLowerCase();
    const seen = new Set(have.map(key));
    return more.filter((e) => !seen.has(key(e)) && seen.add(key(e)));
  },

  /** The lists a source opens on: a recipe's own lists, or a catalog whose first page is only a few sections. */
  tabsOf(feed, src) {
    if (feed.tabs && feed.tabs.length) return feed.tabs;
    // a catalog source from the store can name the lists it opens on ("browse": [{ label, url }])
    const own = src && src.def && src.def.type === 'opds' && Array.isArray(src.def.browse) ? src.def.browse.filter((b) => b && b.label && /^https:\/\//.test(b.url || '') && Sources.hostOk(src.def, b.url)) : [];
    if (own.length) return own.slice(0, 12).map((b) => ({ label: String(b.label).slice(0, 30), url: b.url }));
    const e = feed.entries || [];
    if (e.length < 2 || e.length > 12 || !e.every((x) => x.nav)) return null;
    this.shortenSections(e);
    return e.map((x) => ({ label: x._short || x.title, url: x.nav }));
  },

  drawTabs(view) {
    const bar = $('#feedTabs');
    bar.classList.toggle('hidden', !view.tabs);
    if (!view.tabs) return;
    bar.innerHTML = view.tabs.map((t, i) => `<button class="chip${i === view.tab ? ' on' : ''}" data-tab="${i}" aria-pressed="${i === view.tab}">${esc(t.label)}</button>`).join('');
    $$('#feedTabs [data-tab]').forEach((b) => { b.onclick = () => this.switchTab(Number(b.dataset.tab)); });
    const on = bar.querySelector('.on');
    if (on) bar.scrollLeft = Math.max(0, on.offsetLeft - 16);
  },

  async switchTab(i, again) {
    const view = this.stack[this.stack.length - 1];
    if (!view || !view.tabs || (i === view.tab && !again)) return;
    view.tab = i;
    this.drawTabs(view);
    $('#feedList').innerHTML = '';
    $('#feedMore').classList.add('hidden');
    this.status('loading');
    try {
      const feed = await this.loadFeed(view.tabs[i].url, view.source);
      if (this.stack[this.stack.length - 1] !== view || view.tab !== i) return;     // another chip was tapped meanwhile
      if (!feed.search || !feed.search.href) feed.search = view.feed.search;
      Object.assign(view, { feed, url: view.tabs[i].url, scroll: 0 });
      this.renderFeed();
    } catch (e) {
      if (view.tab === i) this.status('error', e.message, () => this.switchTab(i, true));
    }
  },

  status(kind, msg, retry) {
    const box = $('#feedStatus');
    this.errorShown = kind === 'error';
    if (kind === 'loading') {
      $('#extView').classList.add('hidden');
      $('#sourceView').classList.add('hidden');
      $('#feedView').classList.remove('hidden');
      box.innerHTML = '<div class="spinner"></div>';
      box.classList.remove('hidden');
    } else if (kind === 'error') {
      box.innerHTML = `<p>${esc(msg || 'Kitab could not reach this library. Check your internet connection.')}</p><button class="btn primary" id="retry">Try again</button> <button class="btn" id="giveUp">Back</button>`;
      box.classList.remove('hidden');
      $('#retry').onclick = retry;
      $('#giveUp').onclick = () => this.back();
    } else box.classList.add('hidden');
  },

  renderFeed() {
    this.status('done');
    const view = this.stack[this.stack.length - 1];
    if (!view) return this.renderSources();
    $('#extView').classList.add('hidden');
    $('#sourceView').classList.add('hidden');
    $('#feedView').classList.remove('hidden');
    $('#feedTitle').textContent = view.title || 'Catalog';
    const canSearch = !!(view.source.search || view.feed.search);
    $('#feedSearch').classList.toggle('hidden', !canSearch);
    $('#feedQuery').value = '';
    $('#feedQuery').placeholder = 'Search ' + (view.source.name || 'catalog');
    this.drawTabs(view);
    $('#feedList').classList.remove('grouped');
    if (view.grouped) { this.drawGroups(view); $('#feedMore').classList.add('hidden'); }
    else this.drawEntries(view, view.feed.entries, false);
    $('#feedList').parentElement.scrollTop = view.scroll || 0;
    if (/op=root/.test(view.url || '') && canSearch && !view.feed.entries.length) setTimeout(() => $('#feedQuery').focus(), 250);
  },

  /** A steady colour for a book without a cover picture, from its title. */
  tint(t) { let h = 0; for (const ch of String(t)) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; },

  rowHtml(e, idx) {
    if (e.nav) {      // a section of the catalog: a coloured tile (its own picture when it has one)
      return `<button class="li nav tile" data-nav="${idx}" style="--h:${this.tint(e.title)}">${e.cover ? `<img loading="lazy" src="${esc(coverSrc(e.cover))}" alt="" onerror="this.remove()">` : ''}<span class="tile-text"><b>${esc(e._short || e.title)}</b>${e.summary ? `<small>${esc(e.summary.slice(0, 90))}</small>` : ''}</span></button>`;
    }
    // a book: its cover picture with the title over the bottom; without a picture, a printed-looking cover with the title and author
    const badge = this.have(e) ? '<em class="badge have">In library</em>' : (e._sourceName ? `<em class="badge">${esc(e._sourceName)}</em>` : '');
    const by = (e.authors || []).join(', ') || e.note || '';
    // the book's language, so TalkBack reads a Hindi or Punjabi title in that language
    const lg = e.lang || (e._src && e._src.def && e._src.def.lang) || '';
    const langAttr = /^[a-z]{2,3}$/.test(lg) ? ` lang="${lg}"` : '';
    return `<button class="li gbook" data-book="${idx}"${langAttr} aria-label="${esc(e.title + (by ? ', ' + by : ''))}">
        <span class="cover${e.cover ? '' : ' noimg'}${badge ? ' badged' : ''}" style="--c1:hsl(${this.tint(e.title)} 38% 42%);--c2:hsl(${this.tint(e.title)} 45% 24%)">
          <span class="gen"><span class="gt">${esc(e.title.slice(0, 90))}</span><span class="ga">${esc(by.slice(0, 60))}</span></span>
          ${e.cover ? `<img loading="lazy" src="${esc(coverSrc(e.cover))}" alt="" onerror="this.parentNode.classList.add('noimg');this.remove()">` : ''}
          <span class="cap"><b>${esc(e.title)}</b></span>${badge}</span></button>`;
  },

  /** Sections that all start with the same words ("Unglue.it Free eBooks", "Unglue.it Fiction"...) show without them. */
  shortenSections(entries) {
    const navs = entries.filter((e) => e.nav && e.title);
    if (navs.length < 3) return;
    const words = navs.map((e) => e.title.split(/\s+/));
    let n = 0;
    while (words.every((w) => w.length > n + 1 && w[n] === words[0][n])) n++;
    if (!n) return;
    navs.forEach((e, i) => {
      const rest = words[i].slice(n).join(' ').replace(/^[:\-–—·|]+\s*/, '');
      e._short = rest ? rest[0].toUpperCase() + rest.slice(1) : e.title;
    });
  },

  drawEntries(view, entries, append) {
    const list = $('#feedList');
    if (!append) this.shortenSections(entries);
    if (!append) { list.innerHTML = ''; view.all = []; view.drawn = 0; }
    const start = view.drawn;
    entries.forEach((e) => { if (!e._src) e._src = view.source; });
    view.all = view.all.concat(entries);
    view.drawn += entries.length;
    list.insertAdjacentHTML('beforeend', entries.map((e, i) => this.rowHtml(e, start + i)).join(''));
    this.bindRows(view, start);
    $('#feedMore').classList.toggle('hidden', !view.feed.next);
    $('#feedMore').textContent = 'Load more';
    $('#feedMore').onclick = () => this.more(view);
    if (!entries.length && !append) {
      const fresh = /op=root/.test(view.url || '');                          // a source with no lists: it opens on its search box
      const q = (view.title || '').replace(/^[“"]|[”"]$/g, '');
      list.innerHTML = fresh
        ? `<div class="search-prompt"><b>Search ${esc(view.source.name)}</b><p>Type a title or an author in the box above.</p></div>`
        : (view.source.id === 'all' ? '' : `<p class="none">No books found${q ? ` for “${esc(q)}”` : ''}.</p>`);
    }
  },

  bindRows(view, from) {
    $$('#feedList .li').forEach((el) => {
      const nav = el.dataset.nav, book = el.dataset.book;
      const idx = Number(nav != null ? nav : book);
      if (idx < from || el._bound) return;
      el._bound = true;
      if (nav != null) el.onclick = () => this.leave(view, () => this.open(view.source, view.all[idx].nav, view.all[idx].title));
      else {
        el.onclick = () => this.showBook(view.all[idx]);
        const e = view.all[idx];
        if (e.detail && !e.summary && !e._tried) this.watch(el, view, idx);
      }
    });
  },

  /** Fetch a book's description and formats when its row scrolls into view (two at a time, quietly). */
  watch(el, view, idx) {
    if (!this.io) {
      this.io = new IntersectionObserver((hits) => hits.forEach((h) => {
        if (!h.isIntersecting) return;
        this.io.unobserve(h.target);
        this.queue.push(h.target);
        this.pump();
      }), { root: $('#feedList').parentElement, rootMargin: '200px 0px' });
      this.queue = [];
      this.busyLoads = 0;
    }
    el._view = view; el._idx = idx;
    this.io.observe(el);
  },

  pump() {
    while (this.busyLoads < 2 && this.queue.length) {
      const el = this.queue.shift();
      const view = el._view, e = view.all[el._idx];
      if (!el.isConnected || !e || e._tried || e._loading) continue;
      this.busyLoads++;
      this.hydrate(e).finally(() => {
        this.busyLoads--;
        this.refreshRow(view, el._idx);
        if (this.sheetEntry === e) this.drawSheet();
        this.pump();
      });
    }
  },

  /** Loads a book's own page: description, formats, and whether it is really a folder of other entries. */
  hydrate(e) {
    if (e._p) return e._p;                      // a row and the book sheet can ask at the same time
    if (e._done) return Promise.resolve();
    e._loading = true;
    e._p = (async () => {
      try {
        const doc = await this.loadFeed(e.detail, e._src);
        const full = doc.entries.find((x) => x.formats && x.formats.length);
        if (full) {
          Object.assign(e, { formats: full.formats, summary: full.summary || e.summary, cover: e.cover || full.cover, read: e.read || full.read });
          if (!e.authors.length) e.authors = full.authors;
          e._done = true;
        } else if (doc.entries.length > 1 && e.maybeFolder) {
          e.nav = e.detail;                      // not a single book: it is a folder of entries
        } else {
          const one = doc.entries[0];
          if (one) { e.summary = one.summary || e.summary; if (!e.authors.length) e.authors = one.authors; if (one.read) e.read = one.read; }
          e._done = true;
        }
        e._error = '';
      } catch (err) {
        e._error = err.message;
      }
      e._tried = true;
      e._loading = false;
      e._p = null;
    })();
    return e._p;
  },

  refreshRow(view, idx) {
    const el = $(`#feedList [data-book="${idx}"], #feedList [data-nav="${idx}"]`);
    if (!el || this.stack[this.stack.length - 1] !== view) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = this.rowHtml(view.all[idx], idx);
    const fresh = tmp.firstElementChild;
    el.replaceWith(fresh);
    this.bindRows(view, idx);
  },

  leave(view, then) {
    view.scroll = $('#feedList').parentElement.scrollTop;
    then();
  },

  async more(view) {
    if (view._more || !view.feed.next) return;          // a second tap while it loads does nothing
    view._more = true;
    const btn = $('#feedMore');
    btn.textContent = 'Loading…';
    btn.disabled = true;
    try {
      const next = await this.fillUp(await this.loadFeed(view.feed.next, view.source), view.source);
      if (this.stack[this.stack.length - 1] !== view) return;   // you went elsewhere meanwhile
      view.feed.next = next.next;
      const add = this.fresh(view.feed.entries, next.entries);
      view.feed.entries = view.feed.entries.concat(add);
      this.drawEntries(view, add, true);
    } catch (e) {
      if (this.stack[this.stack.length - 1] === view) { btn.textContent = 'Load more'; App.toast(e.message, 3500); }
    } finally {
      view._more = false;
      btn.disabled = false;
    }
  },


  /* ---------------- global search (all catalogs at once) ---------------- */
  /**
   * One catalog's answer to a search. It never opens a login box: a catalog that needs a login is skipped without a word,
   * because global search is for what you can read right now. A slow or dead catalog gives up after 15 seconds.
   */
  async searchCatalog(src, q, lang = this.lang) {
    const work = (async () => {
      try {
        let url;
        if (src.search) url = await Opds.searchUrl(src, null, q);
        else url = await Opds.searchUrl(src, await this.loadFeed(src.url, src), q);
        if (!url) return { src, entries: [], skipped: true };
        if (lang && /^ext:/.test(url)) url += '&lang=' + encodeURIComponent(lang);
        const result = await this.loadFeed(url, src);
        return { src, url, entries: (result.entries || []).slice(0, 50) };
      } catch (e) {
        if (e.needsLogin || e.status === 401 || e.status === 403) return { src, entries: [], skipped: true };   // needs a login: not searched
        return { src, entries: [], error: e.message || 'Could not search' };
      }
    })();
    const limit = new Promise((ok) => setTimeout(() => ok({ src, entries: [], error: 'took too long' }), 15000));
    return Promise.race([work, limit]);
  },

  /** How well a book matches what was typed: exact title, title starts with it, title has all the words, anywhere. */
  matchScore(e, q) {
    const t = (e.title || '').toLowerCase(), words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hay = t + ' ' + (e.authors || []).join(' ').toLowerCase();
    if (t === q.toLowerCase()) return 4;
    if (t.startsWith(q.toLowerCase())) return 3;
    if (words.length && words.every((w) => t.includes(w))) return 2;
    if (words.length && words.every((w) => hay.includes(w))) return 1;
    return 0;
  },

  /** Search every library at once. Each library gets its own row, filled as it answers: its books, "No results",
   *  or "Did not answer" with Try again, so a library that is down is easy to see. */
  async globalSearch(q) {
    if (!q) return;
    this.stack = [];
    const sources = this.all().filter((src) => this.speaksAny(src));
    const view = { source: { name: 'All catalogs', id: 'all' }, feed: { entries: [], next: null, search: null }, title: `“${q}”`, q, scroll: 0,
      grouped: true, onlyHits: !!store.get('er.onlyHits', false), groups: sources.map((src) => ({ src, state: 'loading', entries: [] })) };
    this.stack.push(view);
    this.renderFeed();
    if (!sources.length) return;
    // asked in this order (rows stay where they are): pinned libraries, then those that found books lately
    const hits = store.get('er.hits', {}), rank = (g) => (this.pins.includes(g.src.id) ? 2e13 : 0) + (hits[g.src.id] || 0);
    await Promise.all(view.groups.slice().sort((a, b) => rank(b) - rank(a)).map((g) => this.searchGroup(view, g)));
  },

  async searchGroup(view, g) {
    const h = g.src.ext && g.src.def ? Sources.health(g.src.def.id) : null;
    if (h && h.working === false) { g.state = 'down'; g.entries = []; this.drawGroup(view, g); return; }   // not asked: it is down today
    g.state = 'loading';
    this.drawGroup(view, g);
    // a library with several of the chosen languages is asked in each (English and Hindi: two searches)
    const langs = this.langs.length ? this.langs.filter((l) => this.speaks(g.src, l)) : [''];
    const all = await Promise.all(langs.map((l) => this.searchLimited(view, g.src, view.q, l)));
    const got = this.interleave(all.map((x) => x.entries || []), new Set());     // one from each language in turn
    const r = { url: (all.find((x) => x.url) || {}).url, entries: got, skipped: all.every((x) => x.skipped), error: all.every((x) => x.error || x.skipped) && all.some((x) => x.error) ? all.find((x) => x.error).error : '' };
    g.url = r.url || '';
    g.entries = (r.entries || []).filter((e) => e && !e.nav)
      .map((e, i) => Object.assign({}, e, { _src: g.src, _score: this.matchScore(e, view.q), _order: i }))
      .sort((x, y) => (y._score - x._score) || (x._order - y._order));
    g.state = r.skipped ? 'skipped' : r.error ? 'error' : g.entries.length ? 'done' : 'empty';
    if (g.state === 'done') { const hits = store.get('er.hits', {}); hits[g.src.id] = Date.now(); store.set('er.hits', hits); }
    g.error = r.error || '';
    this.drawGroup(view, g);
  },

  /* Searching every library at once would open dozens of connections, and websites that several sources share
   * (archive.org: four of them) would slow Kitab down as a flood. So: 5 searches at a time, 2 at most on one website.
   * The same search in the same library within 5 minutes is answered from memory. */
  searchQueue: [], searchRunning: 0, searchPerHost: {}, searchCache: new Map(),
  hostOf(src) {
    try { return src.ext && src.def ? (src.def.hosts || [])[0] || src.id : new URL(src.url).hostname; } catch (e) { return src.id || ''; }
  },
  searchLimited(view, src, q, lang) {
    const key = src.id + '|' + q.toLowerCase() + '|' + lang;
    const hit = this.searchCache.get(key);
    if (hit && Date.now() - hit.at < 300e3) return Promise.resolve(hit.r);
    return new Promise((resolve) => {
      this.searchQueue.push({ view, host: this.hostOf(src), resolve, run: () => this.searchCatalog(src, q, lang).then((r) => { if (!r.error) this.searchCache.set(key, { at: Date.now(), r }); return r; }) });
      this.nextSearch();
    });
  },
  nextSearch() {
    for (let i = 0; i < this.searchQueue.length && this.searchRunning < 5;) {
      const job = this.searchQueue[i];
      if (!this.stack.includes(job.view)) { this.searchQueue.splice(i, 1); job.resolve({ entries: [], skipped: true }); continue; }   // a search you left (See all and back keeps it)
      if ((this.searchPerHost[job.host] || 0) >= 2) { i++; continue; }
      this.searchQueue.splice(i, 1);
      this.searchRunning++; this.searchPerHost[job.host] = (this.searchPerHost[job.host] || 0) + 1;
      job.run().catch((e) => ({ entries: [], error: e.message || 'Could not search' })).then((r) => {
        this.searchRunning--; this.searchPerHost[job.host]--;
        job.resolve(r);
        this.nextSearch();
      });
    }
  },

  /** The search page: a filter, then one row per library. */
  drawGroups(view) {
    const list = $('#feedList');
    list.classList.add('grouped');
    list.innerHTML = `<div class="chips gfilter"><button class="chip${view.onlyHits ? '' : ' on'}" data-hits="0">All libraries</button><button class="chip${view.onlyHits ? ' on' : ''}" data-hits="1">Has results</button></div>
      <p class="none gnone hidden"></p>` + view.groups.map((g, i) => `<section class="bshelf sgroup" data-g="${i}"></section>`).join('');
    list.querySelectorAll('[data-hits]').forEach((b) => { b.onclick = () => { view.onlyHits = b.dataset.hits === '1'; store.set('er.onlyHits', view.onlyHits); this.drawGroups(view); }; });
    if (!view.groups.length) {
      list.querySelector('.gnone').textContent = `None of your sources has books in ${this.langsText()} yet. Add “Free Scanned Books” on Browse › Sources (tap +), or change Languages.`;
      list.querySelector('.gnone').classList.remove('hidden');
    }
    view.groups.forEach((g) => this.drawGroup(view, g));
  },

  drawGroup(view, g) {
    if (this.stack[this.stack.length - 1] !== view) return;
    const i = view.groups.indexOf(g), el = $('#feedList').querySelector(`.sgroup[data-g="${i}"]`);
    if (!el) return;
    const lang = g.src.ext && g.src.def ? (g.src.def.lang === 'multi' ? '' : (this.LANGS.find((l) => l[0] === g.src.def.lang) || [])[1] || '') : '';
    const note = { down: 'Not working right now', loading: 'Searching…', done: `${g.entries.length}${g.entries.length >= 50 ? '+' : ''} found`, empty: 'No results', error: 'Did not answer this time' }[g.state] || '';
    const hide = g.state === 'skipped' || (view.onlyHits && g.state !== 'done' && g.state !== 'loading');
    el.classList.toggle('hidden', hide);
    el.innerHTML = `<div class="shelf-head"><div><h3>${esc(g.src.name)}</h3><small>${esc([lang, note].filter(Boolean).join(' · '))}</small></div>
        ${g.state === 'done' && g.url ? '<button class="see-all">See all ›</button>' : g.state === 'error' ? '<button class="see-all retry">Try again</button>' : ''}</div>
      ${g.state === 'loading' ? `<div class="shelf-row">${'<span class="shelf-wait"></span>'.repeat(3)}</div>` : ''}
      ${g.state === 'done' ? `<div class="shelf-row">${g.entries.map((e, k) => this.rowHtml(e, k)).join('')}</div>` : ''}`;
    el.querySelectorAll('[data-book]').forEach((b) => { b.onclick = () => this.showBook(g.entries[b.dataset.book]); });
    const all = el.querySelector('.see-all:not(.retry)');
    if (all) all.onclick = () => { view.scroll = $('#feedList').parentElement.scrollTop; this.open(g.src, g.url, `“${view.q}”`); };
    const retry = el.querySelector('.retry');
    if (retry) retry.onclick = () => this.searchGroup(view, g);
    // nothing anywhere: say why that is likely
    const box = $('#feedList').querySelector('.gnone');
    const settled = view.groups.every((x) => x.state !== 'loading');
    if (box && view.groups.length) {
      const none = settled && !view.groups.some((x) => x.state === 'done');
      box.classList.toggle('hidden', !none);
      if (none) box.textContent = `No free books found for “${view.q}”. Newer books are usually still under copyright, so free libraries do not have them yet.`;
    }
  },

  async search(q) {
    if (!q) return;
    const view = this.stack[this.stack.length - 1];
    try {
      const url = await Opds.searchUrl(view.source, view.feed, q);
      if (!url) return App.toast('This catalog cannot be searched');
      view.scroll = $('#feedList').parentElement.scrollTop;
      this.open(view.source, url, `“${q}”`);
    } catch (e) {
      App.toast(e.message, 3500);
    }
  },

  /** Back one level; false when already at the list of catalogs. */
  back() {
    if (this.sheetEntry) { this.closeSheet(); return true; }
    this._openTok = null;                          // a library still loading will not open after this
    if (this.errorShown) {            // dismiss an error and return to what was on screen before
      this.status('done');
      this.stack.length ? this.renderFeed() : this.renderSources();
      return true;
    }
    if (!this.stack.length && this.tab !== 'home') { this.go('home'); return true; }
    if ($('#feedView').classList.contains('hidden')) return false;
    this.stack.pop();
    this.status('done');
    this.renderFeed();
    return true;
  },

  /* ---------------- book sheet and downloads ---------------- */
  have(entry) {
    const f = this.saved[entry.id || entry.title];
    return !!(f && App.hasBook(f));
  },

  async showBook(entry) {
    this.sheetEntry = entry;
    this.drawSheet();
    $('#bookSheet').classList.add('open');
    $('#sheetScrim').classList.add('on');
    if (!entry.formats.length && entry.detail && !entry._loading && !entry._done) {
      await this.hydrate(entry);
      if (entry.nav) {                            // it turned out to be a folder, not a book
        this.closeSheet();
        const view = this.stack[this.stack.length - 1];
        return this.open(view.source, entry.nav, entry.title);
      }
      if (entry._error) entry._tried = false;
      if (this.sheetEntry === entry) this.drawSheet();
    }
  },

  /** The book page: cover, title, author, where it comes from; Read now and Download; tags; description. */
  drawSheet() {
    const e = this.sheetEntry;
    if (!e) return;
    const dl = this.downloadOf(e);
    const have = this.have(e);
    const size = (f) => (f.size ? ` · ${Math.max(1, Math.round(f.size / 1024 / 102.4) / 10)} MB` : '');
    const name = (f) => f.label || f.format;
    const got = dl && (dl.pct >= 0 ? `${dl.pct}%` : dl.bytes ? `${(dl.bytes / 1048576).toFixed(1)} MB` : '');
    const buttons = dl
      ? `<button class="btn primary wide" disabled>${dl.open ? 'Opening when it arrives…' : 'Downloading…'} ${got}</button><div class="dlbar${dl.pct >= 0 ? '' : ' busy'}"><i style="width:${dl.pct >= 0 ? dl.pct : 100}%"></i></div>`
        + (window.Android && Android.cancelDownload ? '<button class="btn wide" id="dlCancel">Cancel download</button>' : '')
      : have
        ? `<button class="btn primary wide" id="readNow">Read now</button>`
        : e.read
          ? `<button class="btn primary wide" id="readOnline">Read now</button>` + e.formats.slice(0, 3).map((f, i) => `<button class="btn wide" data-dl="${i}">Keep ${name(f)}${size(f)}</button>`).join('')
          : e.formats.length
            // Read now: the quickest file (listed first) is downloaded into the library and opens when it arrives
            ? `<button class="btn primary wide" id="readFirst">Read now</button>` + e.formats.slice(0, 3).map((f, i) => `<button class="btn wide" data-dl="${i}">Download ${name(f)}${size(f)}</button>`).join('')
            : `<p class="muted">${e._loading ? 'Loading details…' : esc(e._error || 'No EPUB or PDF download is offered for this book.')}</p>`
              + (e._loading ? '' : '<button class="btn primary wide" id="findElsewhere">Find it in other libraries</button>');   // a dead end becomes a search
    const src = e._src || (this.stack[this.stack.length - 1] || {}).source || {};
    const facts = [src.name, e.note && !/·/.test(e.note) ? '' : e.note].filter(Boolean).join(' · ');
    const tags = e.tags || [];
    const summary = e.summary || '';
    const long = summary.length > 280;
    $('#sheetBody').innerHTML = `
      <div class="bp-head">
        <span class="bp-cover cover${e.cover ? '' : ' noimg'}" style="--c1:hsl(${this.tint(e.title)} 38% 42%);--c2:hsl(${this.tint(e.title)} 45% 24%)">
          <span class="gen"><span class="gt">${esc(e.title.slice(0, 90))}</span><span class="ga">${esc((e.authors || []).join(', ').slice(0, 60))}</span></span>
          ${e.cover ? `<img src="${esc(coverSrc(e.cover))}" alt="" onerror="this.parentNode.classList.add('noimg');this.remove()">` : ''}</span>
        <div class="bp-title"><h3>${esc(e.title)}</h3>${(e.authors || []).length ? `<p class="bp-author">${esc(e.authors.join(', '))}</p>` : ''}${facts ? `<p class="muted bp-facts">${esc(facts)}</p>` : ''}</div>
      </div>
      <div class="actions">${buttons}</div>
      ${tags.length ? `<div class="bp-tags">${tags.slice(0, 12).map((t, i) => `<button class="chip" data-tag="${i}">${esc(t)}</button>`).join('')}${tags.length > 12 ? `<button class="chip more" data-moretags>+${tags.length - 12}</button>` : ''}</div>` : ''}
      ${summary ? `<p class="summary bp-sum${long ? ' folded' : ''}">${esc(summary.slice(0, 2400))}</p>${long ? '<button class="bp-more" id="bpMore">More</button>' : ''}` : ''}`;
    $$('#sheetBody [data-dl]').forEach((b) => { b.onclick = () => this.download(e, e.formats[b.dataset.dl]); });
    $$('#sheetBody [data-tag]').forEach((b) => { b.onclick = () => this.openTag(src, tags[b.dataset.tag]); });
    const mt = $('#sheetBody [data-moretags]');
    if (mt) mt.onclick = () => { mt.remove(); $('#sheetBody .bp-tags').insertAdjacentHTML('beforeend', tags.slice(12).map((t, i) => `<button class="chip" data-tag="${i + 12}">${esc(t)}</button>`).join('')); $$('#sheetBody [data-tag]').forEach((b) => { b.onclick = () => this.openTag(src, tags[b.dataset.tag]); }); };
    const more = $('#bpMore');
    if (more) {
      // the whole description opens and closes, not only the small word under it
      const flip = () => { const open = $('#sheetBody .bp-sum').classList.toggle('folded') === false; more.textContent = open ? 'Less' : 'More'; };
      more.onclick = flip;
      $('#sheetBody .bp-sum').onclick = flip;
    }
    const rf = $('#readFirst');
    if (rf) rf.onclick = () => this.download(e, e.formats[0], true);
    const ro = $('#readOnline');
    if (ro) ro.onclick = () => { this.closeSheet(); App.openOnline(e); };
    const dc = $('#dlCancel');
    if (dc) dc.onclick = () => { const k = Object.keys(this.downloads).find((x) => this.downloads[x] === dl); if (k) { dc.disabled = true; dc.textContent = 'Cancelling…'; Android.cancelDownload(k); } };
    const fe = $('#findElsewhere');
    if (fe) fe.onclick = () => { this.closeSheet(); if (App.tab !== 'browse') App.showTab('browse'); this.globalSearch(e.title.replace(/\s*[(:;].*$/, '').trim() || e.title); };
    const rn = $('#readNow');
    if (rn) rn.onclick = () => { const f = this.saved[e.id || e.title]; this.closeSheet(); App.openBook(f); };
  },

  /** A tag on a book page: more books with that tag from the same source (or a search for it). */
  async openTag(src, tag) {
    if (!src || !tag) return;
    this.closeSheet();
    if (App.tab !== 'browse') App.showTab('browse');
    const def = src.ext && src.def;
    if (def && def.tagSearch && def.tagSearch.url) return this.open(src, `ext:${def.id}?op=tag&t=${encodeURIComponent(tag)}&page=1`, tag);
    const url = await Opds.searchUrl(src, null, tag).catch(() => null);
    if (url) return this.open(src, url, tag);
    App.toast('This source cannot look up books by subject');
  },

  closeSheet() {
    this.sheetEntry = null;
    $('#bookSheet').classList.remove('open');
    $('#sheetScrim').classList.remove('on');
  },

  /** A download of this book in progress, however the book was reached (a shelf, a list, a search). */
  downloadOf(e) {
    const key = e.id || e.title;
    return Object.values(this.downloads).find((d) => d.entry === e || (d.entry.id || d.entry.title) === key) || null;
  },

  download(entry, format, open) {
    try { if (entry._src && !entry._src.ext) this.guardLocal(format.url, entry._src); } catch (e) { return App.toast(e.message, 4000); }
    if (entry._src && entry._src.ext && !Sources.hostOk(entry._src.def, format.url)) { App.toast('This source may only download from the sites it declared', 4000); return; }
    if (this.downloadOf(entry)) return;
    const id = 'd' + Date.now();
    this.downloads[id] = { entry, pct: -1, bytes: 0, open: !!open };
    this.drawSheet();
    // the file this same book was saved as before may be replaced; another book with the same title never is
    const before = this.saved[entry.id || entry.title] || '';
    if (window.Android && Android.downloadBook) Android.downloadBook(id, format.url, entry.title, entry.cover || '', Opds.authFor(format.url), before);
    else this.onDownloaded(id, null, 'Needs the Android app');
  },

  onDownload(id, pct, bytes) {
    const d = this.downloads[id];
    if (!d) return;
    d.pct = pct; d.bytes = bytes || d.bytes;
    if (this.sheetEntry && this.downloadOf(this.sheetEntry) === d) this.drawSheet();
  },

  onDownloaded(id, name, error) {
    const d = this.downloads[id];
    delete this.downloads[id];
    if (!d) return;
    if (error === 'Cancelled') App.toast('Download cancelled');
    else if (error) App.toast('Download failed: ' + error, 4500);
    else {
      this.saved[d.entry.id || d.entry.title] = name;
      store.set('er.dl', this.saved);
      if (store.get(App.bookKey(name), null)) App.forgetFile(name);   // the same name had another file before
      const meta = App.bookMeta(name);
      meta.title = d.entry.title;
      if (d.entry.authors && d.entry.authors.length) meta.author = d.entry.authors.join(', ');
      meta.titleSet = true;
      meta.coverUrl = d.entry.cover ? 'covers/' + encodeURIComponent(name) + '.jpg' : '';
      if (meta.coverUrl) meta.cover = meta.coverUrl;
      meta.addedAt = Date.now();
      store.set(App.bookKey(name), meta);
      if (d.open) {                                   // Read now: open it as soon as it is here
        if (this.sheetEntry && this.downloadOf(this.sheetEntry) === null) this.closeSheet();
        setTimeout(() => App.openBook(name), 150);
      } else App.toast('Added to your library');
    }
    if (this.sheetEntry && (this.sheetEntry === d.entry || (this.sheetEntry.id || this.sheetEntry.title) === (d.entry.id || d.entry.title))) {
      if (d.open && !error) this.closeSheet(); else this.drawSheet();
    }
    if (this.stack.length) {
      const view = this.stack[this.stack.length - 1];
      const keep = $('#feedList').parentElement.scrollTop;
      if (view.grouped) this.drawGroups(view); else this.drawEntries(view, view.feed.entries, false);
      $('#feedList').parentElement.scrollTop = keep;
    }
  },
};
