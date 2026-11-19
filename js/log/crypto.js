/* Health Log: end-to-end encryption (WebCrypto only)
 *
 * Password + email ──PBKDF2-SHA256 (600,000 rounds)──► master ──HKDF──┬─► auth secret (hex): sent to the server
 *                                                                     │   as the account password, so the server
 *                                                                     │   never sees the real password
 *                                                                     └─► key-encryption key: never leaves the device
 * Data key: random AES-GCM-256, encrypts every record. The server only ever holds it wrapped:
 *   by the password's key-encryption key, and by the recovery key (160 random bits, shown once).
 * Device key: a non-extractable key kept in this browser that wraps the data key, so a trusted device stays
 *   unlocked and passkey sign-in works there without the password.
 * Each record is encrypted with a fresh 12-byte IV, with its id as additional data so ciphertexts can't be swapped.
 */
(function () {
  const root = typeof window !== 'undefined' ? window : globalThis;
  const PHP = (root.PHP = root.PHP || {});
  const L = (PHP.log = PHP.log || {});
  const C = (L.crypto = {});
  const subtle = root.crypto.subtle;
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const ITERATIONS = 600000;
  const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32: no I, L, O or U

  const random = (n) => root.crypto.getRandomValues(new Uint8Array(n));
  const b64 = (buf) => {
    const bytes = new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const hkdf = (info) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: enc.encode(info) });
  const AES = { name: 'AES-GCM', length: 256 };

  C.normalizeEmail = (email) => String(email || '').trim().toLowerCase();

  // The auth secret and key-encryption key for a password. kdf is stored with the vault so it can be raised later.
  C.deriveKeys = async function (email, password, kdf = { v: 1, iterations: ITERATIONS }) {
    const base = await subtle.importKey('raw', enc.encode(String(password).normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
    const salt = enc.encode('health-log/v1/' + C.normalizeEmail(email));
    const bits = await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: kdf.iterations }, base, 256);
    const master = await subtle.importKey('raw', bits, 'HKDF', false, ['deriveBits', 'deriveKey']);
    const auth = await subtle.deriveBits(hkdf('health-log auth'), master, 256);
    const kek = await subtle.deriveKey(hkdf('health-log key-encryption'), master, AES, false, ['wrapKey', 'unwrapKey']);
    return { authSecret: hex(auth), kek, kdf };
  };
  C.KDF = { v: 1, iterations: ITERATIONS };

  // A new data key. Extractable only so it can be wrapped again (password change, new device, new recovery key).
  C.newDataKey = () => subtle.generateKey(AES, true, ['encrypt', 'decrypt']);
  // This browser's own key: cannot be read out, only used
  C.newDeviceKey = () => subtle.generateKey(AES, false, ['wrapKey', 'unwrapKey']);

  C.wrap = async function (dataKey, kek) {
    const iv = random(12);
    const ct = await subtle.wrapKey('raw', dataKey, kek, { name: 'AES-GCM', iv });
    return b64(iv) + '.' + b64(ct);
  };
  // The data key, or null when the key-encryption key is the wrong one
  C.unwrap = async function (wrapped, kek) {
    try {
      const [iv, ct] = String(wrapped).split('.');
      return await subtle.unwrapKey('raw', unb64(ct), kek, { name: 'AES-GCM', iv: unb64(iv) }, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
    } catch (e) {
      return null;
    }
  };

  /* ---------- Recovery key ---------- */
  // 20 random bytes as 32 characters, shown in 8 groups of 4: "7K3M-Q9XA-…"
  C.newRecoveryKey = function () {
    const bytes = random(20);
    let bits = '';
    bytes.forEach((b) => (bits += b.toString(2).padStart(8, '0')));
    let out = '';
    for (let i = 0; i < bits.length; i += 5) out += ALPHABET[parseInt(bits.slice(i, i + 5), 2)];
    return out.match(/.{4}/g).join('-');
  };
  // Forgiving about spaces, dashes, case, and letters that look like digits
  C.cleanRecoveryKey = (s) =>
    String(s || '')
      .toUpperCase()
      .replace(/[\s-]/g, '')
      .replace(/O/g, '0')
      .replace(/[IL]/g, '1')
      .replace(/U/g, 'V');
  C.recoveryValid = (s) => C.cleanRecoveryKey(s).length === 32 && [...C.cleanRecoveryKey(s)].every((ch) => ALPHABET.includes(ch));
  C.recoveryKek = async function (key) {
    const clean = C.cleanRecoveryKey(key);
    if (!C.recoveryValid(clean)) return null;
    let bits = '';
    [...clean].forEach((ch) => (bits += ALPHABET.indexOf(ch).toString(2).padStart(5, '0')));
    const bytes = new Uint8Array(20);
    for (let i = 0; i < 20; i++) bytes[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
    const master = await subtle.importKey('raw', bytes, 'HKDF', false, ['deriveKey']);
    return subtle.deriveKey(hkdf('health-log recovery'), master, AES, false, ['wrapKey', 'unwrapKey']);
  };

  /* ---------- Records ---------- */
  C.encryptRecord = async function (dataKey, rec) {
    const iv = random(12);
    const ct = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(rec.id) }, dataKey, enc.encode(JSON.stringify(rec)));
    return { iv: b64(iv), ciphertext: b64(ct) };
  };
  // The record, or null if it doesn't decrypt (wrong key, tampered, or swapped to another id)
  C.decryptRecord = async function (dataKey, id, iv, ciphertext) {
    try {
      const pt = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv), additionalData: enc.encode(id) }, dataKey, unb64(ciphertext));
      const rec = JSON.parse(dec.decode(pt));
      return rec && rec.id === id ? rec : null;
    } catch (e) {
      return null;
    }
  };
})();
