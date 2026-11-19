/* Health Log: sync with the account
 * Pull: entries changed elsewhere since the last pull (by the server's rev counter) are downloaded, decrypted
 *       and merged; the newer updatedAt wins and deletes travel as tombstones.
 * Push: then entries changed on this device (L.dirtyIds) are encrypted and uploaded. The server also refuses
 *       to replace a row with an older one (client_updated_at), in case two devices sync at the same moment.
 * Runs when the log unlocks, a few seconds after a change, when the connection comes back, every 5 minutes
 * while open, and when the page is hidden. The log works the same offline and catches up later.
 */
(function () {
  const PHP = window.PHP;
  const L = PHP.log;
  const C = L.crypto;
  const S = (L.sync = {});
  const PAGE = 500;
  const OVERLAP = 200; // re-read a little behind the cursor, in case a slow write landed with an older number
  let dataKey = null;
  let userId = null;
  let running = null;
  let again = false;
  let timer = null;
  let every = null;
  const listeners = new Set();

  S.state = { status: 'off', last: 0, error: '' };
  const set = (patch) => {
    Object.assign(S.state, patch);
    listeners.forEach((fn) => fn(S.state));
  };
  S.onStatus = (fn) => listeners.add(fn);

  S.start = function (key, uid) {
    dataKey = key;
    userId = uid;
    set({ status: 'idle', error: '' });
    L.onLocalChange = () => S.soon();
    clearInterval(every);
    every = setInterval(() => S.run(), 5 * 60 * 1000);
    return S.run();
  };
  S.stop = function () {
    dataKey = null;
    userId = null;
    L.onLocalChange = null;
    clearInterval(every);
    clearTimeout(timer);
    set({ status: 'off' });
  };
  S.soon = (ms = 3000) => {
    if (!navigator.onLine && dataKey) set({ status: 'offline' });
    clearTimeout(timer);
    timer = setTimeout(() => S.run(), ms);
  };
  window.addEventListener('online', () => dataKey && S.run());
  window.addEventListener('offline', () => dataKey && set({ status: 'offline' }));
  window.addEventListener('pagehide', () => dataKey && L.dirtyIds().length && S.run());

  // One sync at a time; a request during a sync runs once more afterwards
  S.run = function () {
    if (!dataKey) return Promise.resolve(false);
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      if (!navigator.onLine) {
        set({ status: 'offline' });
        return false;
      }
      set({ status: 'syncing' });
      try {
        // Download first: a newer version from another device replaces an older unsent one here,
        // so what goes up next is never older than what the server has
        await pull();
        await push();
        set({ status: 'synced', last: Date.now(), error: '' });
        return true;
      } catch (e) {
        set({ status: navigator.onLine ? 'error' : 'offline', error: e.message });
        return false;
      } finally {
        running = null;
        if (again) {
          again = false;
          S.soon(200);
        }
      }
    })();
    return running;
  };

  async function push() {
    const ids = L.dirtyIds();
    for (let i = 0; i < ids.length; i += 200) {
      const batch = ids
        .slice(i, i + 200)
        .map((id) => L.raw(id))
        .filter(Boolean);
      const rows = await Promise.all(
        batch.map(async (r) => ({ id: r.id, deleted: !!r.deleted, client_updated_at: r.updatedAt, ...(await C.encryptRecord(dataKey, r)) }))
      );
      await L.cloud.push(userId, rows);
      // Only clear what is unchanged since it was read; an edit made meanwhile goes up next time
      L.clearDirty(batch.filter((r) => L.raw(r.id) && L.raw(r.id).updatedAt === r.updatedAt).map((r) => r.id));
    }
  }

  async function pull() {
    let cursor = (await L.metaGet('cursor')) || 0;
    let from = Math.max(0, cursor - OVERLAP);
    for (;;) {
      const rows = await L.cloud.pull(from, PAGE);
      if (!rows.length) break;
      const recs = (await Promise.all(rows.map((r) => C.decryptRecord(dataKey, r.id, r.iv, r.ciphertext)))).filter(Boolean);
      // Not ours to overwrite if this device has a newer, not-yet-uploaded version (merge keeps the newer one)
      if (recs.length) await L.merge(recs, { keepNewer: true, remote: true });
      from = Math.max(...rows.map((r) => r.rev));
      cursor = Math.max(cursor, from);
      if (rows.length < PAGE) break;
    }
    await L.metaSet('cursor', cursor);
  }

  // Status for the top bar
  S.text = function () {
    const s = S.state;
    if (s.status === 'syncing') return 'Syncing…';
    if (s.status === 'offline') return 'Offline, will sync';
    if (s.status === 'error') return 'Couldn’t sync';
    if (s.status === 'synced') {
      const min = Math.round((Date.now() - s.last) / 60000);
      return min < 1 ? 'Synced just now' : `Synced ${min} min ago`;
    }
    return '';
  };
})();
