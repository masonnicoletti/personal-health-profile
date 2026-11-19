/* Health Log: saving on this device
 * IndexedDB (database "php-log", store "records"), because years of daily entries outgrow localStorage.
 * Every record carries createdAt/updatedAt and deletes leave a tombstone ({ deleted: true }), so a later
 * sync can merge record by record (newest updatedAt wins). Kept apart from the Profile: nothing here
 * reads or writes php.profile.v1.
 */
(function () {
  const PHP = window.PHP;
  const L = (PHP.log = PHP.log || {});
  const DB = 'php-log';
  const STORE = 'records';
  const META = 'meta'; // this device's keys and sync state: device key, wrapped data key, owner, cursor, unsynced ids
  const recs = new Map(); // id -> record, tombstones included
  let db = null;
  let memoryOnly = false; // IndexedDB unavailable (some private windows): keep working for this visit
  const listeners = new Set();
  const channel = 'BroadcastChannel' in window ? new BroadcastChannel('php-log') : null;

  const req = (r) =>
    new Promise((resolve, reject) => {
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });

  function openDb() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('No IndexedDB'));
      const r = indexedDB.open(DB, 2);
      r.onupgradeneeded = () => {
        if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: 'id' });
        if (!r.result.objectStoreNames.contains(META)) r.result.createObjectStore(META);
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.onblocked = () => reject(new Error('Blocked'));
    });
  }

  async function loadAll() {
    recs.clear();
    if (memoryOnly) return;
    const all = await req(db.transaction(STORE).objectStore(STORE).getAll());
    all.forEach((r) => recs.set(r.id, r));
  }

  L.open = async function () {
    if (db || memoryOnly) return;
    try {
      db = await openDb();
      await loadAll();
    } catch (e) {
      memoryOnly = true;
    }
  };
  L.memoryOnly = () => memoryOnly;

  async function write(list) {
    if (memoryOnly || !list.length) return;
    const tx = db.transaction(STORE, 'readwrite');
    const os = tx.objectStore(STORE);
    list.forEach((r) => os.put(r));
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  /* ---------- Device settings (keys and sync state) ---------- */
  const memMeta = new Map();
  L.metaGet = async (k) => {
    if (memoryOnly || !db) return memMeta.get(k);
    return req(db.transaction(META).objectStore(META).get(k));
  };
  L.metaSet = async (k, v) => {
    if (memoryOnly || !db) return memMeta.set(k, v);
    const tx = db.transaction(META, 'readwrite');
    if (v === undefined) tx.objectStore(META).delete(k);
    else tx.objectStore(META).put(v, k);
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  };

  // Ids changed on this device and not yet uploaded. Kept in memory and saved, so they survive a reload.
  let dirty = new Set();
  L.loadDirty = async () => (dirty = new Set((await L.metaGet('dirty')) || []));
  const saveDirty = () => L.metaSet('dirty', [...dirty]).catch(() => {});
  L.dirtyIds = () => [...dirty];
  L.markDirty = (ids) => {
    ids.forEach((id) => dirty.add(id));
    saveDirty();
  };
  L.clearDirty = (ids) => {
    ids.forEach((id) => dirty.delete(id));
    saveDirty();
  };
  L.raw = (id) => recs.get(id); // including tombstones, for upload

  // Read and export only (a subscription that has ended): adding, changing and deleting are refused
  L.readOnly = false;
  const refuse = () => {
    PHP.app.toast('Your Health Log is read-only: you can view and export it, but not add or change entries.');
    return null;
  };

  const emit = () => listeners.forEach((fn) => fn());
  L.onChange = (fn) => listeners.add(fn);

  // Another tab changed the log: reload from the database
  if (channel)
    channel.onmessage = async () => {
      if (!db) return;
      await loadAll();
      emit();
    };

  const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
  const now = () => new Date().toISOString();
  const clone = (x) => JSON.parse(JSON.stringify(x));

  /* ---------- Reading ---------- */
  L.get = (id) => {
    const r = recs.get(id);
    return r && !r.deleted ? r : null;
  };
  // Entries only: the log's own settings (kind "prefs") are a record too, so they sync, but are not an entry
  L.all = () => [...recs.values()].filter((r) => !r.deleted && r.kind !== 'prefs');
  L.byKind = (...kinds) => L.all().filter((r) => kinds.includes(r.kind));
  L.isEmpty = () => L.all().length === 0;
  // Names used before for a kind, most recent first (for suggestions and quick logging)
  L.recent = (kind, key = kind === 'appointment' ? 'provider' : 'name') => {
    const seen = new Map();
    L.all()
      .filter((r) => r.kind === kind && PHP.isFilled(r[key]))
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
      .forEach((r) => {
        const t = String(r[key]).trim();
        if (!seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
      });
    return [...seen.values()];
  };

  /* ---------- Writing ---------- */
  let undoPrev = null; // previous versions of the records the last change touched

  async function commit(next, undoable, remote) {
    if (undoable) undoPrev = next.map((r) => (recs.has(r.id) ? clone(recs.get(r.id)) : { id: r.id, missing: true }));
    next.forEach((r) => recs.set(r.id, r));
    if (!remote && next.length) {
      L.markDirty(next.map((r) => r.id));
      if (L.onLocalChange) L.onLocalChange();
    }
    emit();
    try {
      await write(next);
    } catch (e) {
      PHP.app.toast('Could not save on this device.');
    }
    if (channel) channel.postMessage('changed');
  }

  // Adds or replaces one record; returns it
  L.save = async (rec, { undoable = true } = {}) => {
    if (L.readOnly) return refuse();
    const r = clone(rec);
    if (!r.id) r.id = uid();
    const old = recs.get(r.id);
    r.createdAt = (old && old.createdAt) || r.createdAt || now();
    r.updatedAt = now();
    // Blank boxes, and anything only used while an entry is open (_when), are not saved
    for (const k of Object.keys(r)) if (r[k] === '' || r[k] == null || k.startsWith('_')) delete r[k];
    await commit([r], undoable);
    return r;
  };
  L.remove = async (ids) => {
    if (L.readOnly) return refuse();
    const list = [].concat(ids).map((id) => recs.get(id)).filter(Boolean);
    await commit(list.map((r) => ({ id: r.id, kind: r.kind, createdAt: r.createdAt, updatedAt: now(), deleted: true })), true);
  };
  L.canUndo = () => !!undoPrev;
  L.undo = async () => {
    if (!undoPrev || L.readOnly) return;
    const prev = undoPrev;
    undoPrev = null;
    // Undoing an addition leaves a tombstone, so another device would remove it too
    const back = prev.map((p) => (p.missing ? { id: p.id, kind: (recs.get(p.id) || {}).kind, updatedAt: now(), deleted: true } : { ...p, updatedAt: now() }));
    await commit(back, false);
  };

  // Many records at once (sample data, import, restore, and records pulled from the server: remote).
  // Newer updatedAt wins when merging.
  L.merge = async (incoming, { keepNewer = true, remote = false } = {}) => {
    if (L.readOnly && !remote) return refuse() || 0;
    const out = [];
    incoming.forEach((r) => {
      if (!r || typeof r !== 'object' || !r.id || !r.kind) return;
      const have = recs.get(r.id);
      // A restored backup brings back entries deleted here: it is stamped as new so it also wins on other devices
      const revive = !remote && have && have.deleted && !r.deleted;
      if (keepNewer && have && have.updatedAt >= (r.updatedAt || '') && !revive) return;
      out.push({ createdAt: now(), updatedAt: now(), ...r, ...(revive ? { updatedAt: now() } : {}) });
    });
    await commit(out, false, remote);
    return out.length;
  };

  // Signing out: this device forgets the log entirely (entries, keys, sync state)
  L.clearLocal = async () => {
    recs.clear();
    undoPrev = null;
    dirty = new Set();
    memMeta.clear();
    if (!memoryOnly && db) {
      const tx = db.transaction([STORE, META], 'readwrite');
      tx.objectStore(STORE).clear();
      tx.objectStore(META).clear();
      await new Promise((resolve) => (tx.oncomplete = resolve));
    }
    emit();
    if (channel) channel.postMessage('changed');
  };

  // Every entry becomes a tombstone, so with an account the erase reaches every device too
  L.eraseAll = async () => {
    if (L.readOnly) return refuse();
    const t = now();
    await commit(L.all().map((r) => ({ id: r.id, kind: r.kind, createdAt: r.createdAt, updatedAt: t, deleted: true })), false);
    undoPrev = null;
  };

  /* ---------- Backup file ---------- */
  L.backupJSON = () => JSON.stringify({ app: 'Health Log', v: 1, exported: new Date().toISOString(), records: L.all() }, null, 2);
  L.readBackup = (text) => {
    const o = JSON.parse(text);
    if (!o || o.app !== 'Health Log' || !Array.isArray(o.records)) throw new Error('Not a Health Log backup');
    return o.records;
  };

  /* ---------- Bring in what the Profile used to log ----------
   * When the Profile's Appointment Log, Vitals Log and Supplements were retired, their entries were kept in
   * the profile's data._retired. This one-time copy turns them into log records. Ids are derived from the
   * originals so running it twice adds nothing.
   */
  L.retiredFromProfile = () => {
    const d = (PHP.getState().data || {})._retired || {};
    return ['appointments', 'vitals', 'supplements'].reduce((n, k) => n + ((d[k] || []).length || 0), 0);
  };
  L.importRetired = async () => {
    const d = (PHP.getState().data || {})._retired || {};
    const out = [];
    const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : '');
    (d.appointments || []).forEach((e) => {
      const outcomes = {};
      [['rx', 0], ['medChange', 1], ['dx', 2], ['tests', 3], ['referral', 4], ['followup', 5]].forEach(([k, i]) => {
        if (e[k] === true) (outcomes['o' + i] = true), PHP.isFilled(e[k + 'Note']) && (outcomes['o' + i + 'Note'] = e[k + 'Note']);
      });
      out.push({ id: 'p-' + e.id, kind: 'appointment', at: day(e.date), provider: PHP.ov(e, 'provider'), place: PHP.ov(e, 'office'), notes: e.notes, ...outcomes });
    });
    (d.vitals || []).forEach((e) => {
      const at = day(e.date);
      const push = (suffix, rec) => out.push({ id: `p-${e.id}-${suffix}`, kind: 'measure', at, ...rec });
      const bp = String(e.bp || '').match(/^\s*(\d+)\s*\/\s*(\d+)/);
      if (bp) push('bp', { metric: 'bp', value: bp[1], value2: bp[2], unit: 'mmHg', notes: e.notes });
      if (PHP.isFilled(e.pulse)) push('pulse', { metric: 'pulse', value: e.pulse });
      if (PHP.isFilled(e.weight)) push('weight', { metric: 'weight', value: e.weight, unit: e.weightUnit || 'lb' });
      if (PHP.isFilled(e.glucose)) push('glucose', { metric: 'glucose', value: e.glucose });
      if (!bp && PHP.isFilled(e.bp)) out.push({ id: `p-${e.id}-note`, kind: 'note', at, text: 'Blood pressure ' + e.bp + (e.notes ? '\n' + e.notes : '') });
    });
    (d.supplements || []).forEach((e) => {
      if (!PHP.isFilled(e.name)) return;
      out.push({ id: 'p-' + e.id, kind: 'supplement', name: e.name, freq: PHP.isFilled(e.freq) ? 'Other' : '', freqOther: e.freq, purpose: e.purpose, notes: PHP.isFilled(e.dose) ? 'Dose: ' + e.dose : '' });
    });
    const clean = out.map((r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== '' && v != null)));
    return L.merge(clean.filter((r) => !recs.has(r.id)), { keepNewer: false });
  };
})();
