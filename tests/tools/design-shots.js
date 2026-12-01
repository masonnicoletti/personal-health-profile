// Screenshots of each design pilot, for comparing them side by side. Not a test.
//   node tools/design-shots.js [default a b c]     (server on 8765, or set BASE_URL)
// Writes tests/out/design/<design>-<width>-<screen>.png
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');
const { BASE, CHROME, OUT, useSample } = require('../env');
const DIR = path.join(OUT, 'design');
fs.mkdirSync(DIR, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const clickText = (p, sel, text) =>
  p.evaluate((sel, text) => {
    const el = [...document.querySelectorAll(sel)].find((b) => b.textContent.trim() === text && b.getClientRects().length);
    if (!el) throw new Error('No ' + sel + ' with text ' + text);
    el.click();
  }, sel, text);
const esc = async (p) => { await p.keyboard.press('Escape'); await wait(250); };

const designs = process.argv.slice(2).length ? process.argv.slice(2) : ['default', 'a', 'b', 'c'];
const SIZES = [{ name: 'desktop', width: 1280, height: 860 }, { name: 'phone', width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }];

async function run(browser, design, size) {
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(() => (window.PHP_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' }));
  page.on('pageerror', (e) => console.log('  page error:', e.message));
  await page.setViewport(size);
  const shot = async (name, full) => {
    await page.evaluate(() => { document.querySelectorAll('.toast').forEach((t) => t.remove()); document.activeElement && document.activeElement.blur && document.activeElement.blur(); });
    await page.mouse.move(1, 1);
    return page.screenshot({ path: path.join(DIR, `${design}-${size.name}-${name}.png`), fullPage: !!full });
  };
  await page.goto(BASE + '?design=' + (design === 'default' ? 'off' : design));
  await page.evaluate(async () => {
    const d = localStorage.getItem('php.design');
    localStorage.clear();
    if (d) localStorage.setItem('php.design', d);
    localStorage.setItem('php.meta.v1', JSON.stringify({ installDismissed: 1, logPreview: true, lastBackup: Date.now() }));
    await new Promise((r) => { const q = indexedDB.deleteDatabase('php-log'); q.onsuccess = q.onerror = q.onblocked = r; });
  });
  await useSample(page);
  await page.reload({ waitUntil: 'load' });
  await wait(300);
  await shot('1-home');

  await page.goto(BASE + '#form');
  await wait(400);
  await shot('2-form');
  // Medications open, one entry being edited
  await page.evaluate(() => {
    const sec = [...document.querySelectorAll('.sec')].find((s) => /Medications/.test(s.querySelector('h2').textContent));
    if (!sec.classList.contains('open')) sec.querySelector('.sec-toggle').click();
  });
  await wait(150);
  await page.evaluate(() => {
    const sec = [...document.querySelectorAll('.sec')].find((s) => /Medications/.test(s.querySelector('h2').textContent));
    [...sec.querySelectorAll('.entry-sum button')].find((b) => b.textContent === 'Edit').click();
  });
  await wait(250);
  await page.evaluate(() => { const e = document.querySelector('.entry.editing'); if (e) { e.scrollIntoView(); window.scrollBy(0, -150); } });
  await wait(150);
  await shot('3-form-entry');

  await page.click('.pdf-open');
  await wait(300);
  await shot('4-pdf');
  await esc(page);
  await page.click('#formView .settings-open');
  await wait(300);
  await shot('5-settings');
  await esc(page);

  await page.goto(BASE + '#log');
  await page.waitForSelector('#logView:not([hidden]) #logMain h2');
  await wait(300);
  await shot('6-log-setup');
  await clickText(page, '.focus-opt b', 'Heart and blood pressure');
  await clickText(page, '#logMain button', 'Done');
  await page.waitForSelector('.log-tab');
  await page.click('#logSettingsBtn');
  await clickText(page, '.log-dialog .set-label', 'Sample Entries');
  await clickText(page, '.log-dialog .set-actions button', 'Add Sample Entries');
  await page.waitForFunction(() => PHP.log.all().length > 1000, { timeout: 15000 });
  await wait(300);
  await esc(page);
  await clickText(page, '.log-tab', 'Today');
  await wait(300);
  await shot('7-log-today');
  await clickText(page, '.log-tab', 'Trends');
  await wait(500);
  await shot('8-log-trends');
  await clickText(page, '.log-tab', 'Insights');
  await wait(900);
  await shot('9-log-insights');
  await page.close();
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
  for (const d of designs) for (const s of SIZES) {
    console.log(d, s.name);
    await run(browser, d, s).catch((e) => console.log('  failed:', e.message));
  }
  await browser.close();
})();
