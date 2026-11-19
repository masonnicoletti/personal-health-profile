// Health Log accounts and sync, with two (and later three) devices sharing a fake backend:
// sign-up, recovery key, encryption, sync both ways, conflicts, deletes, trusted devices, passkeys,
// password reset (with and without the recovery key), read-only, delete account.
const puppeteer = require('puppeteer-core');
const { BASE, CHROME, OUT } = require('./env');
const { FakeCloud, device } = require('./fake-cloud');
let fails = 0;
const ok = (c, m) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const clickText = (p, sel, text) =>
  p.evaluate((sel, text) => {
    const el = [...document.querySelectorAll(sel)].find((b) => b.textContent.trim() === text && b.getClientRects().length);
    if (!el) throw new Error('No ' + sel + ' with text ' + text);
    el.click();
  }, sel, text);
const fill = (p, label, value) =>
  p.evaluate((label, value) => {
    const lab = [...document.querySelectorAll('label')].find((l) => l.textContent.startsWith(label) && l.getClientRects().length);
    if (!lab) throw new Error('No box labelled ' + label);
    const i = document.getElementById(lab.getAttribute('for'));
    i.value = value;
  }, label, value);
const heading = (p) => p.$eval('#logMain h2', (e) => e.textContent).catch(() => '');
const until = async (p, fn, arg, ms = 8000) => p.waitForFunction(fn, { timeout: ms, polling: 100 }, arg);
const count = (p) => p.evaluate(() => PHP.log.all().length);
const sync = (p) => p.evaluate(() => PHP.log.sync.run());
const EMAIL = 'ann@example.com';
const PW = 'a long enough password';

// A fresh page load at #log (going to the same address again would only change the hash)
async function openLog(p) {
  await p.goto('about:blank');
  await p.goto(BASE + '#log');
  await until(p, () => document.querySelector('#logMain h2'));
  await wait(200);
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
  const fake = new FakeCloud();
  const errors = [];
  const watch = (p, name) => {
    p.on('pageerror', (e) => errors.push(name + ': ' + e.message));
    p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(name + ': ' + m.text()));
  };
  const A = await device(browser, fake, 'A');
  watch(A, 'A');
  await A.setViewport({ width: 1100, height: 900 });

  // Accounts configured: the Health Log is on the home screen for everyone, no preview switch
  await A.goto(BASE);
  await A.evaluate(() => localStorage.setItem('php.meta.v1', JSON.stringify({ installDismissed: 1 })));
  await A.reload({ waitUntil: 'load' });
  ok(await A.$eval('#homeLog', (e) => !e.hidden), 'with accounts set up, the Health Log is on the home screen without the preview switch');
  const homeCards = await A.$$eval('.home-card', (cs) => cs.map((c) => [c.querySelector('h2').textContent, c.querySelector('.btn.big').textContent, Math.round(c.getBoundingClientRect().height)]));
  ok(homeCards.length === 2 && homeCards[0][0] === 'Health Profile' && homeCards[1][0] === 'Health Log' && homeCards[1][1] === 'Create an account' && homeCards[0][2] === homeCards[1][2], 'the home screen shows the two side by side, alike, and asks for a Health Log account: ' + JSON.stringify(homeCards));
  ok(await A.$eval('#homeLogSignIn', (e) => !e.hidden), 'with a link to sign in instead');
  await A.screenshot({ path: OUT + '/sync-home.png' });
  await A.click('#homeLogBtn');
  await until(A, () => document.querySelector('#logMain h2') && document.querySelector('#logMain h2').textContent === 'Create your account');
  ok(true, 'Create an account goes straight to the form');
  await openLog(A);
  ok((await heading(A)) === 'Health Log' && (await A.$eval('#logTabs', (e) => e.hidden)), 'opening it asks for an account first, with the tabs hidden');
  await A.screenshot({ path: OUT + '/sync-0-welcome.png' });

  // Entries logged on this device before the account exist (the preview), then sign up
  await A.evaluate(() => PHP.log.merge([{ id: 'pre1', kind: 'symptom', name: 'Dizziness', at: '2026-11-01T09:00' }]));
  await clickText(A, '#logMain button', 'Create an account');
  await fill(A, 'Email', EMAIL);
  await fill(A, 'Password', 'too short');
  await fill(A, 'Password again', 'too short');
  await clickText(A, '#logMain button', 'Create account');
  await wait(200);
  ok(/at least 10/.test(await A.$eval('#logMain .log-dlg-msg', (e) => e.textContent)), 'a short password is refused');
  await fill(A, 'Password', PW);
  await fill(A, 'Password again', PW);
  await clickText(A, '#logMain button', 'Create account');
  await until(A, () => document.querySelector('.recovery-key'));
  const rk = await A.$eval('.recovery-key', (e) => e.textContent);
  ok(/^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/.test(rk), 'sign-up shows the recovery key: ' + rk);
  ok(fake.users.get(EMAIL).secret !== PW && /^[0-9a-f]{64}$/.test(fake.users.get(EMAIL).secret), 'the server gets a derived secret, never the password');
  await A.screenshot({ path: OUT + '/sync-1-recovery.png' });
  const which = await A.$eval('#logMain label', (l) => +l.textContent.match(/group (\d)/)[1]);
  await A.evaluate(() => (document.querySelector('#logMain form input').value = 'XXXX'));
  await clickText(A, '#logMain button', 'Continue');
  await wait(200);
  ok(/doesn’t match/.test(await A.$eval('#logMain .log-dlg-msg', (e) => e.textContent)), 'the recovery key must be confirmed');
  await A.evaluate((g) => (document.querySelector('#logMain form input').value = g.toLowerCase()), rk.split('-')[which - 1]);
  await clickText(A, '#logMain button', 'Continue');
  await until(A, () => document.querySelector('#logMain h2').textContent === 'Sign in faster next time?');
  await clickText(A, '#logMain button', 'Add a passkey');
  await until(A, () => document.querySelector('#logMain h2').textContent === 'What would you like to keep track of?');
  await clickText(A, '.focus-opt b', 'Heart and blood pressure');
  await clickText(A, '#logMain button', 'Done');
  await until(A, () => !document.getElementById('logTabs').hidden);
  await wait(300);
  ok(fake.passkeys.get(fake.users.get(EMAIL).id).length === 1, 'a passkey can be added right after sign-up');
  ok(fake.vaults.has(fake.users.get(EMAIL).id), 'the encrypted vault is created');
  await sync(A);
  ok(fake.records.get(fake.users.get(EMAIL).id).has('pre1'), 'entries logged before the account are uploaded into it');
  await A.click('#logHomeBtn');
  await wait(300);
  ok((await A.$eval('#homeLogBtn', (e) => e.textContent)) === 'Open Health Log' && (await A.$eval('#homeLogSignIn', (e) => e.hidden)), 'once signed in, the home screen says Open Health Log');
  await openLog(A);
  await until(A, () => !document.getElementById('logTabs').hidden);

  // Log on A; the server only ever holds ciphertext
  await A.evaluate(() =>
    PHP.log.merge([
      { id: 'm1', kind: 'med', name: 'Lisinopril', strength: '10', unit: 'mg', at: '2026-10-01' },
      { id: 'x1', kind: 'symptom', name: 'Headache', severity: '6', at: '2026-11-10T14:00', notes: 'behind the eyes' },
      { id: 'x2', kind: 'note', at: '2026-11-11T08:00', text: 'Ask about ringing in ears' },
    ])
  );
  await sync(A);
  const stored = JSON.stringify([...fake.records.values()].map((m) => [...m.values()]));
  ok(!/Headache|Lisinopril|behind the eyes|ringing|symptom|Dizziness/.test(stored), 'the server stores no readable text, not even the kind of entry');
  ok(!/a long enough password/.test(JSON.stringify([...fake.vaults.values()])), 'the vault holds wrapped keys only');
  ok(/Synced/.test(await A.$eval('#logStatus', (e) => e.textContent)), 'the top bar says it synced: ' + (await A.$eval('#logStatus', (e) => e.textContent)));

  // Device B signs in with the password and gets everything
  const B = await device(browser, fake, 'B');
  watch(B, 'B');
  await B.setViewport({ width: 1100, height: 900 });
  await openLog(B);
  await clickText(B, '#logMain button', 'Sign in');
  await fill(B, 'Email', 'ANN@example.com ');
  await fill(B, 'Password', 'wrong password!!');
  await clickText(B, '#logMain form button', 'Sign in');
  await wait(400);
  ok(/don’t match/.test(await B.$eval('#logMain .log-dlg-msg', (e) => e.textContent)), 'a wrong password is refused');
  await fill(B, 'Password', PW);
  await clickText(B, '#logMain form button', 'Sign in');
  await until(B, () => !document.getElementById('logTabs').hidden);
  await until(B, () => PHP.log.all().length === 4);
  ok((await count(B)) === 4, 'device B gets every entry after signing in');
  ok(await B.evaluate(() => PHP.log.get('x1').notes === 'behind the eyes'), 'decrypted intact');
  ok((await B.evaluate(() => PHP.log.prefs().focuses.join())) === 'heart' && (await B.$$eval('#logMain .shortcut b', (b) => b.map((x) => x.textContent))).includes('Blood pressure'), 'the focus chosen on A is used on B too, without asking again');

  // Edits both ways, a conflict while B is offline, and a delete
  await B.setOfflineMode(true);
  await B.evaluate(() => PHP.log.save({ ...PHP.log.get('x1'), severity: '3' }));
  await B.evaluate(() => PHP.log.save({ id: 'y1', kind: 'note', at: '2026-11-12T10:00', text: 'Written offline on B' }));
  ok(/Offline/.test(await B.$eval('#logStatus', (e) => e.textContent)), 'offline: the top bar says it will sync later');
  await wait(50);
  await A.evaluate(() => PHP.log.save({ ...PHP.log.get('x1'), severity: '8' })); // the newer edit
  await sync(A);
  await B.setOfflineMode(false);
  await sync(B);
  await sync(A);
  ok((await B.evaluate(() => PHP.log.get('x1').severity)) === '8' && (await A.evaluate(() => PHP.log.get('x1').severity)) === '8', 'when both devices change an entry, the newer change wins on both');
  ok(await A.evaluate(() => !!PHP.log.get('y1')), 'an entry written offline on B reaches A once B is back online');
  await A.evaluate(() => PHP.log.remove(['x2']));
  await sync(A);
  await sync(B);
  ok(await B.evaluate(() => !PHP.log.get('x2')), 'a delete on A removes the entry on B');

  // Trusted device: B reopens without the password
  await openLog(B);
  await until(B, () => !document.getElementById('logTabs').hidden);
  ok(true, 'B reopens by itself after a reload (trusted device)');

  // Sign out on A clears the device; a passkey signs back in, then the password unlocks this device once
  await A.click('#logSettingsBtn');
  const accRows = await A.$$eval('.log-dialog .set-row .set-label', (l) => l.map((x) => x.textContent));
  ok(accRows.slice(0, 6).join() === 'Signed In As,Plan,Passkeys,Change Password,New Recovery Key,Sign Out' && accRows[accRows.length - 1] === 'Delete Account', 'account settings: ' + accRows.join(', '));
  await A.screenshot({ path: OUT + '/sync-settings.png' });
  await clickText(A, '.log-dialog .set-label', 'Sign Out');
  await clickText(A, '.log-dialog .set-actions button', 'Sign Out');
  await until(A, () => document.querySelector('#logMain h2') && document.querySelector('#logMain h2').textContent === 'Health Log');
  ok((await count(A)) === 0 && !(await A.evaluate(() => PHP.log.metaGet('device'))), 'signing out removes the entries and keys from this device');
  await clickText(A, '#logMain button', 'Sign in');
  await clickText(A, '#logMain button', 'Sign in with a passkey');
  await until(A, () => document.querySelector('#logMain h2').textContent === 'Unlock your Health Log');
  ok(true, 'after a passkey sign-in on a device that was signed out, the password is asked once to unlock');
  await fill(A, 'Password', PW);
  await clickText(A, '#logMain button', 'Unlock');
  await until(A, () => !document.getElementById('logTabs').hidden && PHP.log.all().length === 4);
  ok((await count(A)) === 4, 'unlocked with everything back');

  // Forgot password, opened on trusted device B: no recovery key needed, entries kept
  const NEW = 'my second password';
  fake.openResetLink('B', EMAIL);
  await B.evaluate(() => sessionStorage.setItem('fakeRecovering', '1'));
  await openLog(B);
  await until(B, () => document.querySelector('#logMain h2').textContent === 'Choose a new password');
  ok(!(await B.evaluate(() => [...document.querySelectorAll('#logMain label')].some((l) => l.textContent === 'Recovery key'))), 'on a trusted device the reset needs no recovery key');
  await fill(B, 'New password', NEW);
  await fill(B, 'New password again', NEW);
  await clickText(B, '#logMain button', 'Save new password');
  await until(B, () => !document.getElementById('logTabs').hidden);
  ok((await count(B)) === 4, 'after the reset B still has every entry');

  // A third device: the old password no longer works; the new one does
  const C = await device(browser, fake, 'C');
  watch(C, 'C');
  await openLog(C);
  await clickText(C, '#logMain button', 'Sign in');
  await fill(C, 'Email', EMAIL);
  await fill(C, 'Password', PW);
  await clickText(C, '#logMain form button', 'Sign in');
  await wait(500);
  ok(/don’t match/.test(await C.$eval('#logMain .log-dlg-msg', (e) => e.textContent)), 'the old password stops working after a reset');
  await fill(C, 'Password', NEW);
  await clickText(C, '#logMain form button', 'Sign in');
  await until(C, () => !document.getElementById('logTabs').hidden && PHP.log.all().length === 4);
  ok(true, 'the new password opens the log on a new device');

  // Forgot password on a new device D: the recovery key is needed and works
  const D = await device(browser, fake, 'D');
  watch(D, 'D');
  fake.openResetLink('D', EMAIL);
  await D.goto(BASE);
  await D.evaluate(() => sessionStorage.setItem('fakeRecovering', '1'));
  await openLog(D);
  await until(D, () => document.querySelector('#logMain h2').textContent === 'Choose a new password');
  const THIRD = 'third password here';
  await fill(D, 'New password', THIRD);
  await fill(D, 'New password again', THIRD);
  await fill(D, 'Recovery key', 'AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA');
  await clickText(D, '#logMain button', 'Save new password');
  await wait(500);
  ok(/recovery key doesn’t match/.test(await D.$eval('#logMain .log-dlg-msg', (e) => e.textContent)), 'a wrong recovery key is refused');
  await fill(D, 'Recovery key', rk.toLowerCase().replace(/-/g, ' '));
  await clickText(D, '#logMain button', 'Save new password');
  await until(D, () => !document.getElementById('logTabs').hidden && PHP.log.all().length === 4);
  ok(true, 'the recovery key opens the log on a new device and sets the new password');
  await D.screenshot({ path: OUT + '/sync-2-unlocked.png' });

  // Read and export only when the subscription has ended
  fake.ent.set(fake.users.get(EMAIL).id, { plan: 'monthly', status: 'lapsed' });
  await openLog(D);
  await until(D, () => !document.getElementById('logTabs').hidden);
  await wait(200);
  ok(await D.evaluate(() => PHP.log.readOnly && [...document.querySelectorAll('.notice b')].some((b) => b.textContent === 'Your Health Log is read-only')), 'a lapsed subscription is read and export only, with a notice');
  ok((await D.evaluate(() => PHP.log.save({ kind: 'note', text: 'should not save' }))) === null && (await count(D)) === 4, 'new entries are refused');
  ok(await D.evaluate(() => PHP.log.report.csv(PHP.log.all()).split('\r\n').length > 3), 'export still works');
  fake.ent.set(fake.users.get(EMAIL).id, { plan: 'beta', status: 'active' });

  // Delete the account
  await openLog(C);
  await until(C, () => !document.getElementById('logTabs').hidden);
  await C.click('#logSettingsBtn');
  await clickText(C, '.log-dialog .set-label', 'Delete Account');
  await clickText(C, '.log-dialog .set-actions button', 'Delete Account');
  await wait(150);
  await C.click('#confirmOk');
  await until(C, () => document.querySelector('#logMain h2').textContent === 'Health Log');
  ok(!fake.users.has(EMAIL) && !fake.records.size && !fake.vaults.size, 'deleting the account removes it and its entries from the server');
  ok((await count(C)) === 0, 'and from this device');

  // Phone layout of the welcome screen
  await C.setViewport({ width: 375, height: 812, isMobile: true });
  await until(C, () => document.querySelector('#logMain h2'));
  await C.screenshot({ path: OUT + '/sync-3-phone-welcome.png' });

  ok(!errors.length, 'no page errors: ' + errors.join(' | '));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
