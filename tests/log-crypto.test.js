// Health Log encryption, in Node (WebCrypto): keys, wrapping, recovery key, records.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let fails = 0;
const ok = (c, m) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + m); };

const sandbox = { console, crypto: globalThis.crypto, TextEncoder, TextDecoder, btoa, atob, Uint8Array, JSON, Math, Date };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/log/crypto.js'), 'utf8'), sandbox, { filename: 'crypto.js' });
const C = sandbox.PHP.log.crypto;

(async () => {
  const t0 = Date.now();
  const a = await C.deriveKeys('Ann@Example.com ', 'correct horse battery');
  ok(Date.now() - t0 < 5000, `deriving keys takes ${Date.now() - t0} ms (600,000 rounds)`);
  const b = await C.deriveKeys('ann@example.com', 'correct horse battery');
  ok(a.authSecret === b.authSecret && /^[0-9a-f]{64}$/.test(a.authSecret), 'same password and email (any case or spacing) give the same auth secret');
  const other = await C.deriveKeys('ann@example.com', 'correct horse batterz');
  ok(other.authSecret !== a.authSecret, 'a different password gives a different auth secret');
  ok(!a.authSecret.includes(Buffer.from('correct horse battery').toString('hex')), 'the auth secret does not contain the password');

  const dk = await C.newDataKey();
  const wrapped = await C.wrap(dk, a.kek);
  ok(!!(await C.unwrap(wrapped, b.kek)), 'the right password unwraps the data key');
  ok((await C.unwrap(wrapped, other.kek)) === null, 'a wrong password does not');

  // Records
  const rec = { id: 'r1', kind: 'symptom', name: 'Headache', notes: 'secret note' };
  const e1 = await C.encryptRecord(dk, rec);
  const e2 = await C.encryptRecord(dk, rec);
  ok(e1.iv !== e2.iv && e1.ciphertext !== e2.ciphertext, 'every encryption uses a fresh IV');
  ok(!Buffer.from(e1.ciphertext, 'base64').toString('latin1').includes('Headache') && !e1.ciphertext.includes('Headache'), 'ciphertext contains no readable text');
  const back = await C.decryptRecord(await C.unwrap(wrapped, b.kek), 'r1', e1.iv, e1.ciphertext);
  ok(back && back.notes === 'secret note', 'decrypts with the unwrapped data key');
  ok((await C.decryptRecord(dk, 'r2', e1.iv, e1.ciphertext)) === null, 'a record moved to another id does not decrypt');
  const dk2 = await C.newDataKey();
  ok((await C.decryptRecord(dk2, 'r1', e1.iv, e1.ciphertext)) === null, 'another account’s key does not decrypt');
  const tampered = Buffer.from(e1.ciphertext, 'base64');
  tampered[3] ^= 1;
  ok((await C.decryptRecord(dk, 'r1', e1.iv, tampered.toString('base64'))) === null, 'tampered ciphertext is rejected');

  // Recovery key
  const rk = C.newRecoveryKey();
  ok(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/.test(rk), 'recovery key is 8 groups of 4: ' + rk);
  ok(C.newRecoveryKey() !== rk, 'recovery keys are random');
  const rWrapped = await C.wrap(dk, await C.recoveryKek(rk));
  const typed = ' ' + rk.toLowerCase().replace(/-/g, ' ').replace(/0/g, 'o') + ' ';
  ok(!!(await C.unwrap(rWrapped, await C.recoveryKek(typed))), 'the recovery key unwraps, typed in lower case with spaces and O for 0');
  const wrong = rk.slice(0, -1) + (rk.endsWith('A') ? 'B' : 'A');
  ok((await C.unwrap(rWrapped, await C.recoveryKek(wrong))) === null, 'one wrong character does not');
  ok((await C.recoveryKek('ABCD')) === null && !C.recoveryValid('ABCD'), 'a short recovery key is rejected');

  // Password change: re-wrap; the old password stops working
  const fresh = await C.deriveKeys('ann@example.com', 'a brand new password');
  const rewrapped = await C.wrap(await C.unwrap(wrapped, a.kek), fresh.kek);
  ok(!!(await C.unwrap(rewrapped, fresh.kek)) && (await C.unwrap(rewrapped, a.kek)) === null, 'after a password change only the new password unwraps');

  // Device key cannot be read out
  const dev = await C.newDeviceKey();
  ok(dev.extractable === false, 'the device key cannot be exported');
  ok(!!(await C.unwrap(await C.wrap(dk, dev), dev)), 'the device key wraps and unwraps the data key');

  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
