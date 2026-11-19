// Against a real Supabase project: sign in, sync, check the server holds only ciphertext, delete the account.
// Skipped unless these are set (the service key is only for this test, to make a confirmed account; never ship it):
//   SUPABASE_URL=… SUPABASE_ANON_KEY=… SUPABASE_SERVICE_KEY=… npm test -- cloud-live
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const puppeteer = require('puppeteer-core');
const { BASE, CHROME } = require('./env');
const { SUPABASE_URL: URL_, SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_KEY: SERVICE } = process.env;
if (!URL_ || !ANON || !SERVICE) {
  console.log('SKIPPED: set SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_KEY to run against a real project');
  process.exit(0);
}
let fails = 0;
const ok = (c, m) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const admin = (p, opts = {}) => fetch(URL_ + p, { ...opts, headers: { apikey: SERVICE, Authorization: 'Bearer ' + SERVICE, 'Content-Type': 'application/json', ...(opts.headers || {}) } });

(async () => {
  const sb = { crypto: globalThis.crypto, TextEncoder, TextDecoder, btoa, atob, Uint8Array, JSON, Math, Date };
  sb.globalThis = sb;
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/log/crypto.js'), 'utf8'), sb);
  const email = `health-log-test-${Date.now()}@example.com`;
  const pw = 'live test password';
  const keys = await sb.PHP.log.crypto.deriveKeys(email, pw);
  const made = await (await admin('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password: keys.authSecret, email_confirm: true }) })).json();
  ok(!!made.id, 'test account created');

  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
  const page = await browser.newPage();
  await page.evaluateOnNewDocument((u, k) => (window.PHP_CONFIG = { supabaseUrl: u, supabaseAnonKey: k }), URL_, ANON);
  await page.goto(BASE + '#log');
  await page.waitForFunction(() => document.querySelector('#logMain h2'), { timeout: 15000 });
  await page.evaluate(() => [...document.querySelectorAll('#logMain button')].find((b) => b.textContent === 'Sign in').click());
  await page.evaluate((e, p) => {
    document.getElementById('acc-email').value = e;
    document.getElementById('acc-pw').value = p;
    document.querySelector('#logMain form button[type=submit]').click();
  }, email, pw);
  await page.waitForFunction(() => document.querySelector('.recovery-key'), { timeout: 20000 });
  ok(true, 'signed in; first unlock shows the recovery key');
  const rk = await page.$eval('.recovery-key', (e) => e.textContent);
  const n = +(await page.$eval('#logMain form label', (l) => l.textContent.match(/group (\d)/)[1]));
  await page.evaluate((g) => {
    document.querySelector('#logMain form input').value = g;
    document.querySelector('#logMain form button[type=submit]').click();
  }, rk.split('-')[n - 1]);
  await page.waitForFunction(() => document.querySelector('#logMain h2').textContent === 'Sign in faster next time?', { timeout: 15000 });
  ok(await page.evaluate(() => !!window.PublicKeyCredential), 'passkeys are available in this browser');
  await page.evaluate(() => [...document.querySelectorAll('#logMain button')].find((b) => b.textContent === 'Not now').click());
  await page.waitForFunction(() => !document.getElementById('logTabs').hidden, { timeout: 15000 });
  await page.evaluate(() => PHP.log.save({ kind: 'symptom', name: 'Live headache', at: '2026-11-18T10:00' }));
  ok(await page.evaluate(() => PHP.log.sync.run()), 'synced');
  const rows = await (await admin(`/rest/v1/records?user_id=eq.${made.id}&select=*`)).json();
  ok(rows.length === 1 && !JSON.stringify(rows).includes('Live headache'), 'the server holds one row, as ciphertext');
  const vault = await (await admin(`/rest/v1/vaults?user_id=eq.${made.id}&select=*`)).json();
  ok(vault.length === 1, 'vault stored');
  const ent = await (await admin(`/rest/v1/entitlements?user_id=eq.${made.id}&select=*`)).json();
  ok(ent.length === 1 && ent[0].plan === 'beta' && ent[0].status === 'active', 'new accounts are on the free beta');
  // Another account cannot read these rows (row-level security)
  const anonRows = await (await fetch(`${URL_}/rest/v1/records?select=*`, { headers: { apikey: ANON } })).json();
  ok(Array.isArray(anonRows) && anonRows.length === 0, 'without signing in, no rows are visible');
  await page.evaluate(() => PHP.log.metaGet('x'));
  await page.click('#logSettingsBtn');
  await page.evaluate(() => [...document.querySelectorAll('.log-dialog .setting b')].find((b) => b.textContent === 'Delete account').click());
  await new Promise((r) => setTimeout(r, 200));
  await page.click('#confirmOk');
  await page.waitForFunction(() => document.querySelector('#logMain h2').textContent === 'Health Log', { timeout: 15000 });
  const after = await (await admin(`/auth/v1/admin/users/${made.id}`)).json();
  ok(!after.id, 'Delete account removes the account');
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
