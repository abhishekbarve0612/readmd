(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const IDX_KEY = 'readmd:index';
  const DOC_KEY = (id) => 'readmd:doc:' + id;
  const PREF_KEY = 'readmd:prefs';

  // ---------- storage ----------
  const read = (k, fallback) => {
    try { const v = localStorage.getItem(k); return v == null ? fallback : JSON.parse(v); }
    catch { return fallback; }
  };
  const write = (k, v) => {
    try { localStorage.setItem(k, JSON.stringify(v)); return true; }
    catch { alert('Storage is full or blocked. Could not save.'); return false; }
  };

  let index = read(IDX_KEY, []);           // [{id,title,snippet,words,added,pos}]
  const prefs = Object.assign({ size: 19, theme: 'auto', font: 'serif' }, read(PREF_KEY, {}));

  const saveIndex = () => write(IDX_KEY, index);
  const savePrefs = () => write(PREF_KEY, prefs);
  const getText = (id) => read(DOC_KEY(id), '');
  const find = (id) => index.find((d) => d.id === id);

  // ---------- markdown helpers ----------
  const stripFrontmatter = (t) => t.replace(/^﻿?---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
  const plain = (s) => s
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*_~>#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  function deriveTitle(text, filename) {
    const body = stripFrontmatter(text);
    const h = body.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/m);
    let t = h ? plain(h[1]) : '';
    if (!t) {
      const line = body.split(/\r?\n/).map(plain).find(Boolean);
      t = line || '';
      if (t.length > 70) t = t.slice(0, 70).replace(/\s+\S*$/, '') + '…';
    }
    if (!t && filename) t = filename.replace(/\.[^.]+$/, '');
    return t || 'Untitled';
  }

  function deriveSnippet(text, title) {
    const body = stripFrontmatter(text)
      .replace(/^\s{0,3}#{1,6}\s+.*$/m, '')   // drop first heading
      .replace(/```[\s\S]*?```/g, ' ');
    const s = plain(body);
    return s.slice(0, 160);
  }

  const wordCount = (t) => (t.match(/\S+/g) || []).length;
  const minutes = (w) => Math.max(1, Math.round(w / 230));

  // ---------- adding files ----------
  async function addFiles(fileList) {
    const files = Array.from(fileList || []);
    let last = null;
    for (const f of files) {
      let text;
      try { text = await f.text(); } catch { continue; }
      if (!text.trim()) continue;
      const doc = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        title: deriveTitle(text, f.name),
        snippet: '',
        words: wordCount(text),
        added: Date.now(),
        pos: 0,
      };
      doc.snippet = deriveSnippet(text, doc.title);
      if (!write(DOC_KEY(doc.id), text)) break;
      index.unshift(doc);
      last = doc;
    }
    saveIndex();
    renderLibrary();
    if (files.length === 1 && last) location.hash = '#/d/' + last.id;
  }

  // ---------- library view ----------
  function renderLibrary() {
    const list = $('doc-list');
    list.textContent = '';
    $('empty').hidden = index.length > 0;
    $('add-btn').hidden = index.length === 0;
    for (const d of index) {
      const li = document.createElement('li');
      const a = document.createElement('a');
      a.href = '#/d/' + d.id;
      const t = document.createElement('div'); t.className = 't'; t.textContent = d.title;
      a.appendChild(t);
      if (d.snippet) {
        const s = document.createElement('div'); s.className = 's'; s.textContent = d.snippet;
        a.appendChild(s);
      }
      const m = document.createElement('div'); m.className = 'm';
      const pct = Math.round((d.pos || 0) * 100);
      m.textContent = minutes(d.words) + ' min' + (d.bm ? ' · bookmarked' : pct > 1 ? ' · ' + (pct >= 98 ? 'finished' : pct + '% read') : '');
      a.appendChild(m);
      li.appendChild(a);
      list.appendChild(li);
    }
  }

  // ---------- reader view ----------
  let current = null;       // current doc meta
  let saveTimer = null;

  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A' && node.getAttribute('href')) {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
  });

  function openDoc(id) {
    const doc = find(id);
    if (!doc) { location.hash = '#/'; return; }
    current = doc;
    const md = stripFrontmatter(getText(id));
    const html = marked.parse(md, { gfm: true, breaks: false });
    $('content').innerHTML = DOMPurify.sanitize(html);
    $('bar-title').textContent = doc.title;
    document.title = doc.title;
    show('reader');
    hideBar();
    closeSheet();
    markBookmark();
    requestAnimationFrame(() => {
      if (doc.bm && bmBlock()) { gotoBookmark(); return; }
      const max = document.documentElement.scrollHeight - innerHeight;
      scrollTo(0, (doc.pos || 0) < 0.98 ? (doc.pos || 0) * max : 0);
      updateProgress();
    });
  }

  // ---------- bookmark ----------
  // Anchored to a top-level block (paragraph, heading, ...) so it survives text-size changes.
  const bmBlock = () => (current && current.bm ? $('content').children[current.bm.i] : null);

  function markBookmark() {
    document.querySelectorAll('#content .bm').forEach((el) => el.classList.remove('bm'));
    const el = bmBlock();
    if (el) el.classList.add('bm');
    $('bm-btn').classList.toggle('on', !!el);
    $('bm-actions').hidden = !el;
  }

  function gotoBookmark() {
    const el = bmBlock();
    if (!el) return;
    scrollTo(0, el.getBoundingClientRect().top + scrollY - 28);
    updateProgress();
  }

  function setBookmark() {
    const blocks = Array.from($('content').children);
    let i = blocks.findIndex((b) => b.getBoundingClientRect().bottom > 48);
    if (i < 0) i = blocks.length - 1;
    if (i < 0) return;
    current.bm = { i, t: (blocks[i].textContent || '').trim().slice(0, 60) };
    saveIndex();
    markBookmark();
    toast('Bookmarked');
  }

  let toastTimer = null;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 1400);
  }

  $('bm-btn').addEventListener('click', setBookmark);
  $('bm-go').addEventListener('click', () => { closeSheet(); gotoBookmark(); });
  $('bm-clear').addEventListener('click', () => {
    delete current.bm;
    saveIndex();
    markBookmark();
    closeSheet();
    toast('Bookmark cleared');
  });

  function scrollFraction() {
    const max = document.documentElement.scrollHeight - innerHeight;
    return max > 0 ? Math.min(1, Math.max(0, scrollY / max)) : 1;
  }

  function updateProgress() {
    $('progress').style.transform = 'scaleX(' + scrollFraction() + ')';
  }

  let lastY = 0;
  addEventListener('scroll', () => {
    if (!current) return;
    updateProgress();
    if (Math.abs(scrollY - lastY) > 6) hideBar();
    lastY = scrollY;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persistPos, 400);
  }, { passive: true });

  function persistPos() {
    if (!current) return;
    current.pos = scrollFraction();
    saveIndex();
  }
  addEventListener('pagehide', persistPos);
  document.addEventListener('visibilitychange', () => { if (document.hidden) persistPos(); });

  // tap the text to toggle the top bar
  const bar = $('bar');
  const showBar = () => bar.classList.add('show');
  const hideBar = () => bar.classList.remove('show');
  $('content').addEventListener('click', (e) => {
    if (e.target.closest('a')) return;
    if (getSelection().toString()) return;
    bar.classList.toggle('show');
  });

  $('back-btn').addEventListener('click', () => {
    persistPos();
    if (history.length > 1) history.back(); else location.hash = '#/';
  });

  // ---------- settings sheet ----------
  function openSheet() { $('sheet').hidden = false; $('sheet-backdrop').hidden = false; }
  function closeSheet() { $('sheet').hidden = true; $('sheet-backdrop').hidden = true; }
  $('aa-btn').addEventListener('click', openSheet);
  $('sheet-backdrop').addEventListener('click', closeSheet);

  function applyPrefs() {
    const r = document.documentElement;
    r.dataset.theme = prefs.theme;
    r.dataset.font = prefs.font;
    r.style.setProperty('--size', prefs.size + 'px');
    $('size-val').textContent = prefs.size + ' px';
    document.querySelectorAll('[data-theme-pick]').forEach((b) =>
      b.classList.toggle('on', b.dataset.themePick === prefs.theme));
    document.querySelectorAll('[data-font-pick]').forEach((b) =>
      b.classList.toggle('on', b.dataset.fontPick === prefs.font));
    // keep the browser chrome colour in step with the page
    requestAnimationFrame(() => {
      const bg = getComputedStyle(document.body).backgroundColor;
      document.querySelector('meta[name="theme-color"]').setAttribute('content', bg);
    });
  }

  // changing text size reflows the page, so keep the reader's place
  function withPlace(fn) {
    const f = scrollFraction();
    fn();
    requestAnimationFrame(() => {
      scrollTo(0, f * (document.documentElement.scrollHeight - innerHeight));
      updateProgress();
    });
  }
  $('size-down').addEventListener('click', () => withPlace(() => { prefs.size = Math.max(14, prefs.size - 1); applyPrefs(); savePrefs(); }));
  $('size-up').addEventListener('click', () => withPlace(() => { prefs.size = Math.min(28, prefs.size + 1); applyPrefs(); savePrefs(); }));
  document.querySelectorAll('[data-theme-pick]').forEach((b) =>
    b.addEventListener('click', () => { prefs.theme = b.dataset.themePick; applyPrefs(); savePrefs(); }));
  document.querySelectorAll('[data-font-pick]').forEach((b) =>
    b.addEventListener('click', () => withPlace(() => { prefs.font = b.dataset.fontPick; applyPrefs(); savePrefs(); })));

  $('rename-btn').addEventListener('click', () => {
    if (!current) return;
    const name = prompt('Name', current.title);
    if (name && name.trim()) {
      current.title = name.trim();
      saveIndex();
      $('bar-title').textContent = current.title;
      document.title = current.title;
    }
    closeSheet();
  });
  $('delete-btn').addEventListener('click', () => {
    if (!current) return;
    if (!confirm('Delete "' + current.title + '"?')) return;
    const id = current.id;
    localStorage.removeItem(DOC_KEY(id));
    index = index.filter((d) => d.id !== id);
    saveIndex();
    current = null;
    closeSheet();
    location.hash = '#/';
  });

  // ---------- routing ----------
  function show(view) {
    $('library').hidden = view !== 'library';
    $('reader').hidden = view !== 'reader';
  }

  function route() {
    const m = location.hash.match(/^#\/d\/(.+)$/);
    if (m) { openDoc(m[1]); return; }
    persistPos();
    current = null;
    document.title = 'Readmd';
    renderLibrary();
    show('library');
    scrollTo(0, 0);
  }
  addEventListener('hashchange', route);

  // ---------- wiring ----------
  const fileInput = $('file-input');
  const pick = () => fileInput.click();
  $('add-btn').addEventListener('click', pick);
  $('add-btn-empty').addEventListener('click', pick);
  fileInput.addEventListener('change', async () => {
    await addFiles(fileInput.files);
    fileInput.value = '';
  });

  // desktop convenience: drop files anywhere on the library
  addEventListener('dragover', (e) => { if (!current) e.preventDefault(); });
  addEventListener('drop', (e) => {
    if (current) return;
    e.preventDefault();
    addFiles(e.dataTransfer.files);
  });

  applyPrefs();
  route();

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
