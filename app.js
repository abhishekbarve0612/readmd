(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const IDX_KEY = 'readmd:index';
  const DOC_KEY = (id) => 'readmd:doc:' + id;
  const PREF_KEY = 'readmd:prefs';

  // ---------- local storage ----------
  const read = (k, fallback) => {
    try { const v = localStorage.getItem(k); return v == null ? fallback : JSON.parse(v); }
    catch { return fallback; }
  };
  const write = (k, v) => {
    try { localStorage.setItem(k, JSON.stringify(v)); return true; }
    catch { alert('Storage is full or blocked. Could not save.'); return false; }
  };

  // meta: {id,title,snippet,words,added,pos,bm,u, dirty?:'new'|'meta', del?:true}
  //   u     = last change (ms), used for last-write-wins between devices
  //   dirty = needs pushing to the cloud;  del = deleted, tombstone until pushed
  let index = read(IDX_KEY, []);
  const prefs = Object.assign({ size: 19, theme: 'auto', font: 'serif' }, read(PREF_KEY, {}));

  const saveIndex = () => write(IDX_KEY, index);
  const savePrefs = () => write(PREF_KEY, prefs);
  const rawText = (id) => { try { return localStorage.getItem(DOC_KEY(id)); } catch { return null; } };
  const putText = (id, text) => write(DOC_KEY(id), text);
  const getText = (id) => { const r = rawText(id); return r == null ? null : JSON.parse(r); };
  const live = () => index.filter((d) => !d.del);
  const find = (id) => live().find((d) => d.id === id);

  function uuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  // Files saved by the first version used short ids; the cloud table needs uuids.
  (function migrate() {
    const isUuid = (s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
    let changed = false;
    for (const d of index) {
      if (!d.u) { d.u = d.added || Date.now(); changed = true; }
      if (!isUuid(d.id)) {
        const old = rawText(d.id), id = uuid();
        if (old != null) { try { localStorage.setItem(DOC_KEY(id), old); localStorage.removeItem(DOC_KEY(d.id)); } catch { continue; } }
        d.id = id; d.dirty = 'new'; changed = true;
      }
    }
    if (changed) saveIndex();
  })();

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

  function deriveSnippet(text) {
    const body = stripFrontmatter(text)
      .replace(/^\s{0,3}#{1,6}\s+.*$/m, '')   // drop first heading
      .replace(/```[\s\S]*?```/g, ' ');
    return plain(body).slice(0, 160);
  }

  const wordCount = (t) => (t.match(/\S+/g) || []).length;
  const minutes = (w) => Math.max(1, Math.round(w / 230));

  // ---------- adding: upload + paste ----------
  // Returns the new doc, or null if nothing to add / storage failed.
  function addDoc(text, { filename = '', name = '' } = {}) {
    if (!text.trim()) return null;
    const now = Date.now();
    const doc = {
      id: uuid(),
      title: name.trim() || deriveTitle(text, filename),
      snippet: deriveSnippet(text),
      words: wordCount(text),
      added: now, u: now, pos: 0, dirty: 'new',
    };
    if (!putText(doc.id, text)) return null;
    index.unshift(doc);
    saveIndex();
    return doc;
  }

  async function addFiles(fileList) {
    const files = Array.from(fileList || []);
    let last = null;
    for (const f of files) {
      let text;
      try { text = await f.text(); } catch { continue; }
      last = addDoc(text, { filename: f.name }) || last;
    }
    renderLibrary();
    scheduleSync();
    if (files.length === 1 && last) location.hash = '#/d/' + last.id;
  }

  // ---------- library view ----------
  function renderLibrary() {
    const list = $('doc-list');
    list.textContent = '';
    const docs = live().sort((a, b) => b.added - a.added);
    $('empty').hidden = docs.length > 0;
    $('add-btn').hidden = docs.length === 0;
    for (const d of docs) {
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

  async function openDoc(id) {
    const doc = find(id);
    if (!doc) { location.hash = '#/'; return; }
    current = doc;
    $('bar-title').textContent = doc.title;
    document.title = doc.title;
    show('reader');
    hideBar();
    closeSheets();

    let text = getText(id);
    if (text == null) {
      // file lives in the cloud only (added on another device): fetch it once, then keep it
      $('content').innerHTML = '<p style="color:var(--muted)">Loading…</p>';
      try {
        text = await Sync.fetchContent(id);
        putText(id, text);
      } catch {
        if (current !== doc) return;
        $('content').innerHTML = '<p style="color:var(--muted)">Couldn’t load this file. Check your connection and try again.</p>';
        return;
      }
      if (current !== doc) return;
    }
    const html = marked.parse(stripFrontmatter(text), { gfm: true, breaks: false });
    $('content').innerHTML = DOMPurify.sanitize(html);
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
    touch(current);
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
  $('bm-go').addEventListener('click', () => { closeSheets(); gotoBookmark(); });
  $('bm-clear').addEventListener('click', () => {
    delete current.bm;
    touch(current);
    markBookmark();
    closeSheets();
    toast('Bookmark cleared');
  });

  // ---------- scroll / progress ----------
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

  // Reading position is saved locally right away and pushed to the cloud when you leave
  // (pushing on every pause would be needlessly chatty).
  function persistPos() {
    if (!current || $('reader').hidden) return;
    const f = scrollFraction();
    if (Math.abs(f - (current.pos || 0)) < 0.005) return;
    current.pos = f;
    touch(current, { quiet: true });
  }
  function flush() { persistPos(); syncNow(); }
  addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flush(); else syncNow({ pull: true });
  });

  // tap the text to toggle the top bar
  const bar = $('bar');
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

  // ---------- sheets ----------
  const SHEETS = ['sheet', 'add-sheet', 'account-sheet'];
  function openSheet(id) {
    closeSheets();
    $(id).hidden = false;
    $('sheet-backdrop').hidden = false;
  }
  function closeSheets() {
    SHEETS.forEach((id) => { $(id).hidden = true; });
    $('sheet-backdrop').hidden = true;
  }
  $('aa-btn').addEventListener('click', () => openSheet('sheet'));
  $('sheet-backdrop').addEventListener('click', closeSheets);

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
      touch(current);
      $('bar-title').textContent = current.title;
      document.title = current.title;
    }
    closeSheets();
  });

  function removeDoc(doc) {
    try { localStorage.removeItem(DOC_KEY(doc.id)); } catch { /* ignore */ }
    if (doc.dirty === 'new') {
      index = index.filter((d) => d !== doc);          // never reached the cloud
    } else {
      doc.del = true; doc.u = Date.now(); doc.dirty = 'meta';   // tombstone until pushed
    }
    saveIndex();
  }

  $('delete-btn').addEventListener('click', () => {
    if (!current) return;
    if (!confirm('Delete "' + current.title + '"?')) return;
    removeDoc(current);
    current = null;
    closeSheets();
    location.hash = '#/';
    scheduleSync();
  });

  // ---------- cloud sync (optional) ----------
  // Local is the source the UI reads. When signed in, we merge by last-write-wins per file.
  function touch(doc, { quiet = false } = {}) {
    doc.u = Date.now();
    if (doc.dirty !== 'new') doc.dirty = 'meta';
    saveIndex();
    if (!quiet) scheduleSync();
  }

  let syncTimer = null;
  const scheduleSync = () => { clearTimeout(syncTimer); syncTimer = setTimeout(() => syncNow(), 1500); };

  let syncing = false;
  let rerun = null;
  let syncState = 'idle';            // idle | syncing | ok | offline

  async function pull() {
    const rows = await Sync.fetchMeta();
    const seen = new Set();
    for (const r of rows) {
      seen.add(r.id);
      const l = index.find((d) => d.id === r.id);
      const ru = Date.parse(r.updated_at);
      if (r.deleted_at) {
        if (l) {                                       // deleted elsewhere: delete wins
          try { localStorage.removeItem(DOC_KEY(l.id)); } catch { /* ignore */ }
          index = index.filter((d) => d !== l);
          if (current && current.id === l.id) { current = null; location.hash = '#/'; }
        }
        continue;
      }
      if (!l) {
        index.push({
          id: r.id, title: r.title, snippet: r.snippet || '', words: r.words || 0,
          added: Date.parse(r.created_at), pos: r.pos || 0, bm: r.bm || undefined, u: ru,
        });
        continue;
      }
      if (l.del) continue;                              // our delete is pending, will be pushed
      if (ru > (l.u || 0)) {                            // remote is newer: adopt its state
        l.title = r.title; l.pos = r.pos || 0; l.u = ru; l.dirty = undefined;
        if (r.bm) l.bm = r.bm; else delete l.bm;
        if (current && current.id === l.id) {
          $('bar-title').textContent = l.title;
          markBookmark();
        }
      }
    }
    // local files the cloud has never seen (added while signed out / offline)
    index = index.filter((l) => {
      if (seen.has(l.id)) return true;
      if (l.del) return false;
      l.dirty = 'new';
      return true;
    });
    saveIndex();
  }

  async function pushDirty() {
    for (const d of index.slice()) {
      if (!d.dirty) continue;
      const snapshot = d.u;
      if (d.del) {
        await Sync.pushDelete(d);
        index = index.filter((x) => x !== d);
        continue;
      }
      if (d.dirty === 'new') {
        const text = getText(d.id);
        if (text == null) { d.dirty = undefined; continue; }
        await Sync.pushNew(d, text);
      } else {
        await Sync.pushMeta(d);
      }
      if (d.u === snapshot) d.dirty = undefined;
    }
    saveIndex();
  }

  async function syncNow({ pull: doPull = false } = {}) {
    if (!Sync.enabled || !Sync.signedIn()) return;
    if (syncing) { rerun = rerun || { pull: false }; rerun.pull = rerun.pull || doPull; return; }
    syncing = true;
    setSyncState('syncing');
    try {
      if (doPull) await pull();
      await pushDirty();
      setSyncState('ok');
      if (!$('library').hidden) renderLibrary();
    } catch {
      setSyncState('offline');
    } finally {
      syncing = false;
      if (rerun) { const r = rerun; rerun = null; syncNow(r); }
    }
  }

  function setSyncState(s) {
    syncState = s;
    const b = $('sync-btn');
    b.hidden = !Sync.enabled;
    b.classList.toggle('err', s === 'offline');
    b.textContent = !Sync.signedIn() ? 'Local only'
      : s === 'syncing' ? 'Syncing…'
      : s === 'offline' ? 'Offline'
      : 'Synced';
  }

  function renderAccount() {
    const inn = Sync.signedIn();
    $('signin-form').hidden = inn;
    $('signed-in').hidden = !inn;
    $('acc-who').textContent = inn ? 'Signed in as ' + Sync.email() : '';
    setMsg('');
  }
  function setMsg(text, ok) {
    const m = $('acc-msg');
    m.hidden = !text; m.textContent = text || ''; m.classList.toggle('ok', !!ok);
  }

  $('sync-btn').addEventListener('click', () => { renderAccount(); openSheet('account-sheet'); });

  $('signin-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('signin-btn');
    btn.disabled = true; setMsg('Signing in…', true);
    try {
      await Sync.signIn($('acc-email').value.trim(), $('acc-pass').value);
      $('acc-pass').value = '';
      closeSheets();
      setSyncState('idle');
      await syncNow({ pull: true });
      if (!$('library').hidden) renderLibrary();
    } catch (err) {
      setMsg(err && err.message ? err.message : 'Could not sign in.');
    } finally {
      btn.disabled = false;
    }
  });
  $('sync-now').addEventListener('click', async () => {
    setMsg('Syncing…', true);
    await syncNow({ pull: true });
    setMsg(syncState === 'ok' ? 'Up to date.' : 'Couldn’t reach the server.', syncState === 'ok');
  });
  $('signout-btn').addEventListener('click', async () => {
    await Sync.signOut();
    setSyncState('idle');
    closeSheets();
  });

  Sync.onAuth(() => { setSyncState('idle'); });

  // ---------- add / paste UI ----------
  const fileInput = $('file-input');
  const pick = () => { closeSheets(); fileInput.click(); };
  $('add-btn').addEventListener('click', () => openSheet('add-sheet'));
  $('add-upload').addEventListener('click', pick);
  $('add-paste').addEventListener('click', () => { closeSheets(); location.hash = '#/new'; });
  $('empty-upload').addEventListener('click', pick);
  $('empty-paste').addEventListener('click', () => { location.hash = '#/new'; });
  fileInput.addEventListener('change', async () => {
    await addFiles(fileInput.files);
    fileInput.value = '';
  });

  const pasteText = $('paste-text');
  const syncSave = () => { $('paste-save').disabled = !pasteText.value.trim(); };
  pasteText.addEventListener('input', syncSave);
  $('paste-cancel').addEventListener('click', () => {
    if (history.length > 1) history.back(); else location.hash = '#/';
  });
  $('paste-save').addEventListener('click', () => {
    const doc = addDoc(pasteText.value, { name: $('paste-name').value });
    if (!doc) return;
    scheduleSync();
    history.replaceState(null, '', '#/d/' + doc.id);   // Back from the reader returns to the library
    route();
  });
  $('paste-clip').addEventListener('click', async () => {
    try {
      const t = await navigator.clipboard.readText();
      if (t) { pasteText.value = t; syncSave(); } else toast('Clipboard is empty');
    } catch {
      toast('Long-press the box and choose Paste');
      pasteText.focus();
    }
  });

  // desktop convenience: drop files anywhere on the library
  addEventListener('dragover', (e) => { if (!$('library').hidden) e.preventDefault(); });
  addEventListener('drop', (e) => {
    if ($('library').hidden) return;
    e.preventDefault();
    addFiles(e.dataTransfer.files);
  });

  // ---------- routing ----------
  function show(view) {
    $('library').hidden = view !== 'library';
    $('reader').hidden = view !== 'reader';
    $('paste').hidden = view !== 'paste';
  }

  function route() {
    const m = location.hash.match(/^#\/d\/(.+)$/);
    if (m) { openDoc(m[1]); return; }
    persistPos();
    current = null;
    closeSheets();
    document.title = 'Readmd';
    if (location.hash === '#/new') {
      pasteText.value = ''; $('paste-name').value = ''; syncSave();
      show('paste');
      scrollTo(0, 0);
      pasteText.focus();
      return;
    }
    renderLibrary();
    show('library');
    scrollTo(0, 0);
  }
  addEventListener('hashchange', route);

  // ---------- boot ----------
  applyPrefs();
  route();
  setSyncState('idle');

  Sync.init().then(() => {
    setSyncState('idle');
    syncNow({ pull: true });
  }).catch(() => setSyncState('offline'));

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
