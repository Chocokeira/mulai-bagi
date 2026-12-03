// Pengganti supabase-js untuk tes browser. Meniru auth (PKCE callback) dan RLS sederhana (hanya baris milik user).
const K_ROWS = 'fake-sb-rows', K_SES = 'fake-sb-session';
const load = (k, d) => JSON.parse(localStorage.getItem(k) || 'null') ?? d;
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
export function createClient(url, key) {
  window.__sbInit = { url, key };
  let session = load(K_SES, null);
  const q = new URLSearchParams(location.search);
  if (location.pathname === '/auth/callback' && q.get('code')) { const email = q.get('code'); session = { user: { id: 'user-' + email, email } }; save(K_SES, session); }
  const ls = [];
  const auth = {
    async getSession() { return { data: { session } }; },
    onAuthStateChange(cb) { ls.push(cb); return { data: { subscription: { unsubscribe() {} } } }; },
    async signInWithOtp({ email, options }) { window.__lastOtp = { email, redirect: options?.emailRedirectTo }; return { error: null }; },
    async signOut() { session = null; localStorage.removeItem(K_SES); ls.forEach((cb) => cb('SIGNED_OUT', null)); return { error: null }; },
  };
  const uidNow = () => session?.user?.id;
  class Q {
    constructor(t) { this.t = t; this.op = 'select'; this.filters = []; }
    select() { return this; } order() { return this; } limit() { return this; }
    eq(c, v) { this.filters.push([c, v]); return this; }
    upsert(rows, opt) { this.op = 'upsert'; this.rows = Array.isArray(rows) ? rows : [rows]; this.opt = opt; return this; }
    delete() { this.op = 'delete'; return this; }
    update(v) { this.op = 'update'; this.vals = v; return this; }
    then(ok, no) { return Promise.resolve(this.run()).then(ok, no); }
    run() {
      const u = uidNow(); if (!u) return { data: null, error: { message: 'not authenticated' } };
      let all = load(K_ROWS, []);
      const mine = (r) => r.user_id === u && this.filters.every(([c, v]) => r[c] === v);
      if (this.op === 'select') return { data: all.filter(mine).sort((a, b) => b.spent_on.localeCompare(a.spent_on)), error: null };
      if (this.op === 'upsert') {
        for (const row of this.rows) {
          if (row.user_id !== u) return { data: null, error: { message: 'new row violates row-level security policy' } };
          const i = all.findIndex((r) => r.user_id === u && r.client_ref === row.client_ref);
          if (i >= 0) all[i] = { ...all[i], ...row }; else all.push({ id: crypto.randomUUID(), settled: false, owed_amount: 0, created_at: new Date().toISOString(), ...row });
        }
        save(K_ROWS, all); window.__upserts = (window.__upserts || 0) + 1; return { data: null, error: null };
      }
      if (this.op === 'delete') { all = all.filter((r) => !mine(r)); save(K_ROWS, all); return { data: null, error: null }; }
      if (this.op === 'update') { all = all.map((r) => (mine(r) ? { ...r, ...this.vals } : r)); save(K_ROWS, all); return { data: null, error: null }; }
    }
  }
  return { auth, from: (t) => new Q(t) };
}
