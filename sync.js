// Thin Supabase layer: auth + row operations. The app owns merge logic (app.js).
// If config.js is empty or the library is missing, everything here is a no-op and
// the app runs local-only.
(() => {
  'use strict';
  const cfg = window.READMD_CONFIG || {};
  const enabled = !!(cfg.url && cfg.anonKey && window.supabase);
  const TABLE = 'readmd_docs';
  const iso = (ms) => new Date(ms).toISOString();

  let sb = null;
  let user = null;
  const listeners = [];

  const api = {
    enabled,
    signedIn: () => !!user,
    email: () => (user ? user.email : ''),
    onAuth: (fn) => listeners.push(fn),

    async init() {
      if (!enabled) return;
      sb = window.supabase.createClient(cfg.url, cfg.anonKey, {
        auth: { persistSession: true, autoRefreshToken: true, storageKey: 'readmd:auth' },
      });
      const { data } = await sb.auth.getSession();
      user = data.session ? data.session.user : null;
      sb.auth.onAuthStateChange((_event, session) => {
        const was = !!user;
        user = session ? session.user : null;
        if (was !== !!user) listeners.forEach((fn) => fn());
      });
    },

    async signIn(email, password) {
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
      user = (data && (data.user || (data.session && data.session.user))) || user;
      listeners.forEach((fn) => fn());
    },
    async signOut() {
      await sb.auth.signOut();
      user = null;
      listeners.forEach((fn) => fn());
    },

    // list without the (large) content column
    async fetchMeta() {
      const { data, error } = await sb.from(TABLE)
        .select('id,title,snippet,words,pos,bm,created_at,updated_at,deleted_at');
      if (error) throw error;
      return data;
    },
    async fetchContent(id) {
      const { data, error } = await sb.from(TABLE).select('content').eq('id', id).single();
      if (error) throw error;
      return data.content;
    },
    async pushNew(d, content) {
      const { error } = await sb.from(TABLE).upsert({
        id: d.id, title: d.title, content, snippet: d.snippet, words: d.words,
        pos: d.pos || 0, bm: d.bm || null,
        created_at: iso(d.added), updated_at: iso(d.u), deleted_at: null,
      });
      if (error) throw error;
    },
    async pushMeta(d) {
      const { error } = await sb.from(TABLE)
        .update({ title: d.title, pos: d.pos || 0, bm: d.bm || null, updated_at: iso(d.u) })
        .eq('id', d.id);
      if (error) throw error;
    },
    async pushDelete(d) {
      const { error } = await sb.from(TABLE)
        .update({ deleted_at: iso(d.u), content: '', updated_at: iso(d.u) })
        .eq('id', d.id);
      if (error) throw error;
    },
  };

  window.Sync = api;
})();
