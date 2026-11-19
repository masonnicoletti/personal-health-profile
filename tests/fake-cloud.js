// A stand-in for the Supabase backend, kept in the test process so several browser contexts ("devices") share it.
// Same methods as L.cloud in js/log/cloud.js. Each device has its own sign-in, like each browser's local storage.
class FakeCloud {
  constructor() {
    this.users = new Map(); // email -> { id, email, secret }
    this.sessions = new Map(); // device -> user id
    this.vaults = new Map(); // user id -> vault
    this.records = new Map(); // user id -> Map(id -> row)
    this.ent = new Map(); // user id -> entitlement
    this.passkeys = new Map(); // user id -> [{ id, name, created, device }]
    this.rev = 0;
    this.n = 0;
    this.calls = [];
  }
  user(dev) {
    const id = this.sessions.get(dev);
    const u = [...this.users.values()].find((x) => x.id === id);
    if (!u) throw new Error('Not signed in');
    return u;
  }
  who(u) {
    return { userId: u.id, email: u.email };
  }
  // Test helper: the device opened a password reset link
  openResetLink(dev, email) {
    this.sessions.set(dev, this.users.get(email).id);
  }
  async call(dev, method, args) {
    this.calls.push([dev, method]);
    try {
      return await this[method](dev, ...args);
    } catch (e) {
      return { __error: e.message };
    }
  }
  session(dev) {
    const id = this.sessions.get(dev);
    const u = [...this.users.values()].find((x) => x.id === id);
    return u ? this.who(u) : null;
  }
  signUp(dev, email, secret) {
    if (this.users.has(email)) throw new Error('User already registered');
    const u = { id: 'u' + ++this.n, email, secret };
    this.users.set(email, u);
    this.ent.set(u.id, { plan: 'beta', status: 'active' });
    this.sessions.set(dev, u.id);
    return { userId: u.id, signedIn: true };
  }
  signIn(dev, email, secret) {
    const u = this.users.get(email);
    if (!u || u.secret !== secret) throw new Error('Invalid login credentials');
    this.sessions.set(dev, u.id);
    return this.who(u);
  }
  signInWithPasskey(dev) {
    for (const [uid, list] of this.passkeys)
      if (list.some((p) => p.device === dev)) {
        this.sessions.set(dev, uid);
        return this.who([...this.users.values()].find((x) => x.id === uid));
      }
    throw new Error('NotAllowedError');
  }
  addPasskey(dev) {
    const u = this.user(dev);
    const list = this.passkeys.get(u.id) || [];
    list.push({ id: 'pk' + ++this.n, name: 'This device', created: new Date().toISOString(), device: dev });
    this.passkeys.set(u.id, list);
  }
  listPasskeys(dev) {
    return (this.passkeys.get(this.user(dev).id) || []).map(({ id, name, created }) => ({ id, name, created }));
  }
  removePasskey(dev, id) {
    const u = this.user(dev);
    this.passkeys.set(u.id, (this.passkeys.get(u.id) || []).filter((p) => p.id !== id));
  }
  signOut(dev) {
    this.sessions.delete(dev);
  }
  sendReset() {}
  setAuthSecret(dev, secret) {
    this.user(dev).secret = secret;
  }
  getVault(dev) {
    return this.vaults.get(this.user(dev).id) || null;
  }
  putVault(dev, uid, v) {
    if (this.user(dev).id !== uid) throw new Error('Not your vault');
    this.vaults.set(uid, JSON.parse(JSON.stringify(v)));
  }
  entitlement(dev) {
    return this.ent.get(this.user(dev).id);
  }
  push(dev, uid, rows) {
    if (this.user(dev).id !== uid) throw new Error('Not your records');
    const m = this.records.get(uid) || new Map();
    // Like the database trigger: an older version never replaces a newer one
    rows.forEach((r) => {
      const have = m.get(r.id);
      if (have && have.client_updated_at > r.client_updated_at) return;
      m.set(r.id, { ...r, rev: ++this.rev });
    });
    this.records.set(uid, m);
  }
  pull(dev, since, limit) {
    const m = this.records.get(this.user(dev).id) || new Map();
    return [...m.values()].filter((r) => r.rev > since).sort((a, b) => a.rev - b.rev).slice(0, limit);
  }
  wipe(dev) {
    const u = this.user(dev);
    this.records.delete(u.id);
    this.vaults.delete(u.id);
  }
  deleteAccount(dev) {
    const u = this.user(dev);
    this.wipe(dev);
    this.users.delete(u.email);
    this.ent.delete(u.id);
    this.passkeys.delete(u.id);
    for (const [d, id] of this.sessions) if (id === u.id) this.sessions.delete(d);
  }
}

// Runs in the page before any script: a PHP_CLOUD whose calls go to the FakeCloud in the test process
function shim() {
  window.PHP_CLOUD = new Proxy(
    {},
    {
      get(_, m) {
        if (m === 'then') return undefined;
        if (m === 'kind') return 'fake';
        if (m === 'passkeysSupported') return () => true;
        if (m === 'recovering') return () => sessionStorage.getItem('fakeRecovering') === '1';
        if (m === 'onRecovery') return () => {};
        return (...args) =>
          window.fakeCloud(m, args).then((r) => {
            if (r && r.__error) throw new Error(r.__error === 'Invalid login credentials' ? 'That email and password don’t match an account.' : r.__error);
            if (m === 'setAuthSecret') sessionStorage.removeItem('fakeRecovering');
            return r;
          });
      },
    }
  );
}

// A browser context that behaves as one device on the fake backend
async function device(browser, fake, name) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.exposeFunction('fakeCloud', (m, args) => fake.call(name, m, args));
  await page.evaluateOnNewDocument(shim);
  return page;
}

module.exports = { FakeCloud, device };
