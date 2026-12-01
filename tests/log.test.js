// Health Log in the browser: preview switch, entries, undo, saving across reloads, import from the
// Profile, backup, charts, Insights, report. Screenshots go to tests/out/log-*.png for checking by eye.
const fs = require('fs');
const puppeteer = require('puppeteer-core');
const { BASE, CHROME, OUT } = require('./env');
let fails = 0;
const ok = (c, m) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const vis = (p, sel) => p.$eval(sel, (e) => !e.closest('[hidden]') && e.getClientRects().length > 0).catch(() => false);
const clickText = (p, sel, text) =>
  p.evaluate((sel, text) => {
    const el = [...document.querySelectorAll(sel)].find((b) => b.textContent.trim() === text && b.getClientRects().length);
    if (!el) throw new Error('No ' + sel + ' with text ' + text);
    el.click();
  }, sel, text);

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
  const page = await browser.newPage();
  // These tests cover the Profile and the device-only Health Log: accounts off
  await page.evaluateOnNewDocument(() => (window.PHP_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' }));
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(BASE);
  await page.evaluate(async () => {
    localStorage.clear();
    localStorage.setItem('php.meta.v1', JSON.stringify({ installDismissed: 1 }));
    await new Promise((r) => { const q = indexedDB.deleteDatabase('php-log'); q.onsuccess = q.onerror = q.onblocked = r; });
  });
  await page.reload({ waitUntil: 'load' });

  // Off by default; the log scripts are not loaded for Profile-only users
  ok(!(await vis(page, '#homeLog')), 'Health Log is hidden until the preview is turned on');
  ok(!(await page.evaluate(() => !!(window.PHP.log && PHP.log.start))), 'Health Log scripts are not loaded up front');
  await page.goto(BASE + '#log');
  await wait(300);
  ok(await vis(page, '#homeView'), 'going to #log without the preview shows the home screen');

  // Turn the preview on in Settings
  await clickText(page, '#homeView .settings-open', 'Settings');
  await clickText(page, '#settingsDialog .set-label', 'Health Log Preview');
  await page.click('#logPreviewBtn');
  await wait(200);
  ok((await page.$eval('#logPreviewBtn', (b) => b.getAttribute('aria-checked'))) === 'true', 'the preview is an on/off switch on its own page');
  await clickText(page, '#settingsDialog button', 'Close');
  await wait(300);
  ok(await vis(page, '#homeLog'), 'preview on: the Health Log appears on the home screen');
  await page.screenshot({ path: OUT + '/log-0-home.png' });
  await page.click('#homeLogBtn');
  await page.waitForSelector('#logView:not([hidden]) #logMain h2');
  await wait(200);
  ok((await page.evaluate(() => location.hash)) === '#log' && (await vis(page, '#logMain')), 'Open Health Log shows the log at #log');

  // First time: choose what to keep track of
  ok((await page.$eval('#logMain h2', (e) => e.textContent)) === 'What would you like to keep track of?' && (await page.$eval('#logTabs', (e) => e.hidden)), 'the first visit asks what to keep track of');
  const focusOpts = await page.$$eval('.focus-opt b', (b) => b.map((x) => x.textContent));
  ok(focusOpts.join() === 'Heart and blood pressure,Diabetes and blood sugar,Pain, migraines and arthritis,Mood, sleep and mental health', 'four focuses: ' + focusOpts.join(' | '));
  await clickText(page, '.focus-opt b', 'Pain, migraines and arthritis');
  await wait(100);
  const suggested = await page.$$eval('#logMain .checklist:not(details .checklist) label', (l) => l.map((x) => x.textContent));
  ok(suggested.join() === 'Headache,Migraine,Joint pain,Back pain,Stiffness,Nausea', 'it suggests symptoms that fit the focus: ' + suggested.join(', '));
  await page.evaluate(() => [...document.querySelectorAll('#logMain label')].find((l) => l.textContent === 'Nausea').click());
  await page.evaluate(() => (document.querySelector('.more-symptoms').open = true));
  await page.evaluate(() => [...document.querySelectorAll('.more-symptoms label')].find((l) => l.textContent === 'Dizziness').click());
  await page.type('#symOwn', 'Jaw pain');
  await clickText(page, '#logMain button', 'Add');
  await wait(100);
  ok(!(await page.evaluate(() => document.body.innerText.includes('Alcohol') || document.body.innerText.includes('Caffeine'))), 'no lifestyle trackers are offered');
  await page.screenshot({ path: OUT + '/log-0b-setup.png', fullPage: true });
  await clickText(page, '#logMain button', 'Done');
  await page.waitForSelector('#logView:not([hidden]) .log-tab');
  await wait(200);
  const tabs = await page.$$eval('.log-tab', (b) => b.map((x) => x.textContent));
  ok(tabs.join() === 'Log,Trends,Insights,More', 'the simple view has three tabs and More: ' + tabs.join(', '));
  ok((await page.evaluate(() => PHP.log.prefs().symptoms.join())) === 'Headache,Migraine,Dizziness,Joint pain,Back pain,Stiffness,Jaw pain' && (await page.evaluate(() => PHP.log.byKind('tracker').length)) === 0, 'the chosen symptoms are saved, and no trackers are made');
  const sc = await page.$$eval('#logQuick .shortcut b', (b) => b.map((x) => x.textContent));
  ok(sc.join() === 'Headache,Migraine,Dizziness,Joint pain,Back pain,Stiffness,Jaw pain,+ Something else', 'Today has a button per symptom: ' + sc.join(', '));
  ok(await page.evaluate(() => [...document.querySelectorAll('#logMain .chip')].some((c) => c.textContent === 'Daily check-in')), 'and a reminder that the check-in isn’t done yet');
  ok((await page.$$('#logCheckin input, #logCheckin textarea')).length === 0, 'the check-in starts closed, its questions hidden');
  await clickText(page, '#logCheckin button', 'Complete check-in');
  await wait(100);
  const qs = [];
  for (let n = 0; n < 8; n++) {
    qs.push(await page.$$eval('#logCheckin .f:not([hidden]) .lbl, #logCheckin .f:not([hidden]) > label', (l) => l.map((x) => x.textContent).join('+')));
    const next = await page.$$eval('#logCheckin .checkin-nav .btn', (b) => b[b.length - 1].textContent);
    if (next === 'Done') break;
    await clickText(page, '#logCheckin .checkin-nav button', next);
    await wait(50);
  }
  ok(qs.join() === 'Mood,Stress,Pain,Hours slept last night,Sleep quality,Notes', 'the check-in asks one question at a time, only what the focus needs: ' + qs.join(', '));
  await clickText(page, '#logCheckin .checkin-nav button', 'Back');
  await wait(50);
  ok((await page.$eval('#logCheckin .lbl', (e) => e.textContent)) === 'Sleep quality', 'Back goes to the previous question');
  await clickText(page, '#logCheckin .checkin-nav button', 'Skip');
  await wait(50);
  await clickText(page, '#logCheckin .checkin-nav button', 'Done');
  await wait(100);
  ok(await page.$eval('#logCheckin', (e) => !e.classList.contains('open') && !e.querySelector('input')), 'Done closes the check-in again');
  // Two taps: the symptom, then how bad
  await clickText(page, '#logMain .shortcut b', 'Headache');
  await wait(100);
  ok((await page.$eval('.log-dialog .quick-q', (e) => e.textContent)) === 'How bad is it right now?', 'a symptom button asks how bad it is');
  await page.screenshot({ path: OUT + '/log-1b-quick.png' });
  await page.evaluate(() => [...document.querySelectorAll('.log-dialog .rate')].find((b) => b.textContent === '6').click());
  await wait(300);
  const q = await page.evaluate(() => PHP.log.byKind('symptom'));
  ok(q.length === 1 && q[0].name === 'Headache' && q[0].severity === '6' && /T\d\d:\d\d$/.test(q[0].at), 'one tap on a number logs it for right now: ' + JSON.stringify(q[0]));
  ok(await page.evaluate(() => [...document.querySelectorAll('#logMain .shortcut')].some((s) => s.textContent === 'Headache1 today, last 6/10')), 'the button shows it was logged');
  await clickText(page, '#logMain .shortcut b', 'Jaw pain');
  await wait(100);
  await clickText(page, '.log-dialog button', 'Add details (time, how long, notes)');
  await wait(100);
  ok((await page.$eval('#logDlgTitle', (e) => e.textContent)) === 'Symptom' && (await page.$eval('.log-dialog input[type=text]', (i) => i.value)) === 'Jaw pain', 'Add details opens the full form for that symptom');
  await page.keyboard.press('Escape');
  await wait(100);
  await page.screenshot({ path: OUT + '/log-1-today-focus.png', fullPage: true });
  await clickText(page, '.log-tab', 'More');
  await wait(100);
  ok((await page.$$eval('#logMain .setting b', (b) => b.map((x) => x.textContent))).join() === 'History,Things I track,Timeline,Show all tabs', 'More holds the other screens');
  await clickText(page, '#logMain .setting b', 'Show all tabs');
  await wait(300);
  const all = await page.$$eval('.log-tab', (b) => b.map((x) => x.textContent));
  ok(all.join() === 'Log,History,Things I track,Trends,Timeline,Insights', 'Show all tabs: ' + all.join(', '));
  await clickText(page, '.log-tab', 'Log');
  await wait(100);

  // Log a symptom through the picker
  await clickText(page, '#logMain .shortcut.other b', '+ Something else');
  await wait(100);
  ok(await page.evaluate(() => document.querySelector('.log-dialog').open), '+ Something else opens the full list');
  const disabled = await page.$$eval('.log-dialog .setting:disabled b', (b) => b.map((x) => x.textContent));
  ok(disabled.includes('Medication or supplement change') && disabled.includes('Tracker entry'), 'dose changes and tracker entries wait until there is something to attach them to');
  await clickText(page, '.log-dialog .setting b', 'Symptom');
  await wait(100);
  await page.type('.log-dialog input[type=text]', 'Headache');
  await page.evaluate(() => [...document.querySelectorAll('.log-dialog .rate')].find((b) => b.textContent === '6').click());
  await page.screenshot({ path: OUT + '/log-2-symptom.png' });
  await clickText(page, '.log-dialog button', 'Save');
  await wait(300);
  let recs = await page.evaluate(() => PHP.log.all());
  const sym = recs.filter((r) => r.kind === 'symptom').sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
  ok(sym && sym.name === 'Headache' && sym.severity === '6' && sym.at === (await page.evaluate(() => PHP.todayISO())) && sym.createdAt && sym.updatedAt, 'symptom saved for today with its severity: ' + JSON.stringify(sym));
  ok(await page.evaluate(() => [...document.querySelectorAll('#logMain .log-row .t')].some((t) => t.textContent === 'Headache')), 'it shows under Logged today');
  ok(await page.evaluate(() => [...document.querySelectorAll('#logMain .shortcut')].some((t) => t.textContent === 'Headache2 today, last 6/10')), 'and its button counts it');

  // Empty forms are not saved
  await clickText(page, '#logMain .shortcut.other b', '+ Something else');
  await clickText(page, '.log-dialog .setting b', 'Note');
  await clickText(page, '.log-dialog button', 'Save');
  ok((await page.evaluate(() => document.querySelector('.log-dialog').open)) && /Fill in/.test(await page.$eval('.log-dlg-msg', (e) => e.textContent)), 'an empty entry is not saved');
  await page.keyboard.press('Escape');
  await wait(100);

  // A blood pressure reading: picking the measurement brings its own boxes and units
  await clickText(page, '#logMain .shortcut.other b', '+ Something else');
  await clickText(page, '.log-dialog .setting b', 'Vitals');
  await page.select('.log-dialog select', 'bp');
  await wait(100);
  const bpLabels = await page.$$eval('.log-dialog .f:not([hidden]) > label', (l) => l.map((x) => x.textContent));
  ok(bpLabels.includes('Bottom number'), 'blood pressure asks for the bottom number');
  await page.evaluate(() => {
    const set = (label, v) => {
      const lab = [...document.querySelectorAll('.log-dialog .f:not([hidden]) > label')].find((l) => l.textContent === label);
      const i = document.getElementById(lab.getAttribute('for'));
      i.value = v;
      i.dispatchEvent(new Event('input', { bubbles: true }));
    };
    set('Reading', '142');
    set('Bottom number', '91');
  });
  await clickText(page, '.log-dialog button', 'Save');
  await wait(300);
  recs = await page.evaluate(() => PHP.log.all());
  const bp = recs.find((r) => r.kind === 'measure');
  ok(bp && bp.metric === 'bp' && bp.value === '142' && bp.value2 === '91' && bp.unit === 'mmHg', 'blood pressure saved with its unit: ' + JSON.stringify(bp));

  // Daily check-in saves as you tap, without redrawing under you
  const slide = (v) =>
    page.evaluate((v) => {
      const r = document.querySelector('#logCheckin input[type=range]');
      r.value = v;
      r.dispatchEvent(new Event('input', { bubbles: true }));
    }, v);
  await clickText(page, '#logCheckin button', 'Complete check-in');
  await wait(100);
  ok((await page.$eval('#logCheckin .slider-out', (e) => e.textContent)) === '–', 'a question starts unanswered');
  await slide('7');
  await wait(800);
  recs = await page.evaluate(() => PHP.log.all());
  ok(recs.some((r) => r.kind === 'checkin' && r.mood === '7'), 'check-in saved after a tap');
  ok((await page.$eval('#logCheckin .slider-out', (e) => e.textContent)) === '7' && (await page.$eval('#logCheckin .checkin-nav .btn:last-child', (e) => e.textContent)) === 'Next', 'the slider shows its number, and Skip becomes Next');
  await clickText(page, '#logCheckin .checkin-nav button', 'Next');
  await wait(50);
  await slide('4');
  await wait(800);
  recs = await page.evaluate(() => PHP.log.all());
  ok(recs.filter((r) => r.kind === 'checkin').length === 1 && recs.find((r) => r.kind === 'checkin').stress === '4', 'a second answer updates the same check-in');
  ok(await page.$eval('#logCheckin', (e) => e.classList.contains('open')), 'saving does not close the check-in under you');
  await clickText(page, '#logCheckin .checkin-nav button', 'Next');
  await wait(50);
  await clickText(page, '#logCheckin .checkin-nav button', 'Skip');
  await wait(50);
  await slide('7.5');
  await wait(50);
  ok((await page.$eval('#logCheckin .slider-out', (e) => e.textContent)) === '7.5 h', 'hours slept is a meter in half hours');
  await page.screenshot({ path: OUT + '/log-1c-checkin.png' });
  await clickText(page, '#logCheckin .checkin-nav button', 'Next');
  await wait(50);
  await clickText(page, '#logCheckin .checkin-nav button', 'Skip');
  await wait(50);
  await clickText(page, '#logCheckin .checkin-nav button', 'Done');
  await wait(300);
  recs = await page.evaluate(() => PHP.log.all());
  ok(recs.find((r) => r.kind === 'checkin').sleepHours === '7.5', 'hours slept saved');
  ok((await page.$$eval('#logCheckin .checkin-pill', (p) => p.map((x) => x.textContent).join())) === 'Mood 7,Stress 4,Slept 7.5 h', 'the closed check-in shows the answers');
  await page.screenshot({ path: OUT + '/log-1d-checkin-done.png' });

  // The Log tab's sidebar: Daily, then a page for each kind of event
  const side = await page.$$eval('#logMain .log-side .nav-link > span:first-child', (b) => b.map((x) => x.textContent));
  ok(side.join() === 'Daily,Appointments,Lab results,Conditions and symptoms,Procedures,Notes', 'the Log tab has a sidebar of pages: ' + side.join(', '));
  ok((await page.$eval('#logMain .log-side .active', (e) => e.dataset.page)) === 'daily', 'Daily is open');
  const cardsOrder = await page.$$eval('#logMain .log-page > .card h2', (h) => h.map((x) => x.textContent));
  ok(cardsOrder.indexOf("Today's check-in") > cardsOrder.indexOf('Log') && cardsOrder.indexOf('Activity') === cardsOrder.indexOf("Today's check-in") + 1 && cardsOrder.indexOf('Vitals') === cardsOrder.indexOf('Activity') + 1 && cardsOrder.indexOf('Body measurements') === cardsOrder.indexOf('Vitals') + 1, 'Daily: Log, check-in, Activity, Vitals, Body measurements: ' + cardsOrder.join(', '));
  const vit = await page.$$eval('#logReadings-vital .shortcut b', (b) => b.map((x) => x.textContent));
  ok(vit.join() === 'Blood pressure,Pulse,Temperature,Oxygen level (SpO₂),Blood sugar,Breathing rate,Peak flow', 'Vitals: ' + vit.join(', '));
  const bod = await page.$$eval('#logReadings-measure .shortcut b', (b) => b.map((x) => x.textContent));
  ok(bod.join() === 'Weight,Body fat,BMI', 'Body measurements: ' + bod.join(', '));
  ok((await page.$$eval('#logReadings-activity .shortcut b', (b) => b.map((x) => x.textContent))).join() === 'Steps,Exercise', 'Activity: steps and exercise');
  ok(await page.evaluate(() => [...document.querySelectorAll('#logReadings-vital .shortcut')].some((t) => t.textContent === 'Blood pressure142/91 mmHg')), 'the blood pressure button shows today’s reading');
  // A body measurement: its own title and only its own choices
  await clickText(page, '#logReadings-measure .shortcut b', 'Weight');
  await wait(100);
  ok((await page.$eval('#logDlgTitle', (e) => e.textContent)) === 'Body measurement', 'a weight opens as a body measurement');
  const bopts = (await page.$$eval('.log-dialog select', (s) => [...s[0].options].map((x) => x.textContent).filter(Boolean))).join();
  ok(bopts === 'Choose,Weight,Body fat,BMI,Something else', 'it offers only body measurements: ' + bopts);
  await page.keyboard.press('Escape');
  await wait(100);
  await clickText(page, '#logMain .shortcut.other b', '+ Something else');
  const pick = await page.$$eval('.log-dialog .setting b', (b) => b.map((x) => x.textContent));
  ok(pick.includes('Vitals') && pick.includes('Body measurements') && pick.includes('Activity') && !pick.includes('Vitals or measurement'), 'the full list offers Vitals, Body measurements and Activity');
  await page.keyboard.press('Escape');
  await wait(100);
  // Pages
  await clickText(page, '#logMain .log-side .nav-link span', 'Appointments');
  await wait(100);
  ok((await page.$eval('#logMain .log-page h2', (e) => e.textContent)) === 'Appointments' && (await page.evaluate(() => JSON.parse(localStorage.getItem('php.meta.v1')).logPage)) === 'appointments', 'Appointments opens its own page, remembered');
  await clickText(page, '#logMain .log-page button', '+ Add appointment');
  await wait(100);
  ok((await page.$eval('#logDlgTitle', (e) => e.textContent)) === 'Appointment', '+ Add appointment opens an appointment');
  await page.type('.log-dialog input[type=text]', 'Dr. Patel');
  await clickText(page, '.log-dialog button', 'Save');
  await wait(300);
  ok(await page.evaluate(() => [...document.querySelectorAll('#logMain .log-page .log-row .t')].some((t) => t.textContent === 'Dr. Patel')), 'it is listed on the page');
  ok((await page.$eval('#logMain .log-side [data-page=appointments] .count', (e) => e.textContent)) === '1', 'the sidebar counts it');
  await clickText(page, '#logMain .log-side .nav-link span', 'Conditions and symptoms');
  await wait(100);
  ok((await page.$$eval('#logMain .log-page > .card h2', (h) => h.map((x) => x.textContent))).join() === 'Conditions and symptoms,Conditions,Illnesses,Symptoms', 'Conditions and symptoms lists all three');
  ok(await page.evaluate(() => [...document.querySelectorAll('#logMain .log-page .log-row .t')].some((t) => t.textContent === 'Headache')), 'symptoms are listed there');
  await page.screenshot({ path: OUT + '/log-1e-conditions.png' });
  await clickText(page, '#logMain .log-side .nav-link span', 'Daily');
  await wait(100);

  // Edit, delete, undo
  await page.evaluate(() => [...document.querySelectorAll('#logMain .log-row-main')].find((b) => b.textContent.startsWith('Headache')).click());
  await wait(100);
  ok((await page.$eval('#logDlgTitle', (e) => e.textContent)) === 'Edit symptom', 'tapping an entry opens it for editing');
  await clickText(page, '.log-dialog button', 'Delete');
  await wait(100);
  await page.click('#confirmOk');
  await wait(400);
  ok((await page.evaluate(() => PHP.log.byKind('symptom').length)) === 1, 'deleted after confirming');
  await clickText(page, '.toast button', 'Undo');
  await wait(400);
  ok((await page.evaluate(() => PHP.log.byKind('symptom').length)) === 2, 'Undo brings it back');

  // Dates and times: a Today checkbox; unticked, a date and a time of day or exact time
  const today = await page.evaluate(() => PHP.todayISO());
  const todayBox = () => page.$eval('.log-dialog .when-today input', (c) => c.checked);
  const otherHidden = () => page.$eval('.log-dialog .when-other', (e) => e.hidden);
  await clickText(page, '#logMain .shortcut.other b', '+ Something else');
  await clickText(page, '.log-dialog .setting b', 'Note');
  await wait(100);
  ok((await todayBox()) && (await otherHidden()), 'a new entry starts with Today ticked and no date or time to enter');
  await page.type('.log-dialog textarea', 'Felt better after lunch');
  await clickText(page, '.log-dialog button', 'Save');
  await wait(300);
  ok((await page.evaluate(() => PHP.log.byKind('note')[0].at)) === today, 'saved for the whole of today');
  await clickText(page, '#logMain .shortcut.other b', '+ Something else');
  await clickText(page, '.log-dialog .setting b', 'Symptom');
  await wait(100);
  await page.type('.log-dialog input[type=text]', 'Cough');
  await page.click('.log-dialog .when-today input');
  await wait(100);
  const times = await page.$$eval('.log-dialog .when-other select option', (o) => o.map((x) => x.textContent).join());
  ok(!(await otherHidden()) && (await page.$eval('.log-dialog .when-other input[type=date]', (i) => i.value)) === today && times === 'All day,Morning,Afternoon,Evening,Night,Exact time', 'unticking Today shows the date and a time of day: ' + times);
  await page.select('.log-dialog .when-other select', 'part:Morning');
  await page.screenshot({ path: OUT + '/log-2b-when.png' });
  await clickText(page, '.log-dialog button', 'Save');
  await wait(300);
  let cough = await page.evaluate(() => PHP.log.byKind('symptom').find((r) => r.name === 'Cough'));
  ok(cough.at === today + 'T09:00' && cough.atPart === 'Morning' && !('_when' in cough), 'Morning is saved as the morning of that day: ' + JSON.stringify(cough));
  ok(await page.evaluate(() => [...document.querySelectorAll('#logMain .log-row .s')].some((s) => /, morning$/.test(s.textContent))), 'and shown as "morning", not a clock time');
  await page.evaluate(() => [...document.querySelectorAll('#logMain .log-row-main')].find((b) => b.textContent.startsWith('Cough')).click());
  await wait(100);
  ok(!(await todayBox()) && (await page.$eval('.log-dialog .when-other select', (s) => s.value)) === 'part:Morning', 'reopening it shows Morning');
  await page.evaluate(() => {
    const o = document.querySelector('.log-dialog .when-other');
    const d = o.querySelector('input[type=date]');
    d.value = '2026-11-01';
    d.dispatchEvent(new Event('change'));
    const s = o.querySelector('select');
    s.value = 'exact';
    s.dispatchEvent(new Event('change'));
    const t = o.querySelector('input[type=time]');
    t.value = '07:30';
    t.dispatchEvent(new Event('change'));
  });
  await clickText(page, '.log-dialog button', 'Save');
  await wait(300);
  cough = await page.evaluate(() => PHP.log.byKind('symptom').find((r) => r.name === 'Cough'));
  ok(cough.at === '2026-11-01T07:30' && !cough.atPart, 'another day and an exact time: ' + JSON.stringify(cough));
  await clickText(page, '#logMain .shortcut.other b', '+ Something else');
  await clickText(page, '.log-dialog .setting b', 'Appointment');
  await wait(100);
  ok(!(await todayBox()) && (await page.$eval('.log-dialog .when-other select', (s) => s.value)) === 'exact' && /^\d\d:\d\d$/.test(await page.$eval('.log-dialog .when-other input[type=time]', (i) => i.value)), 'an appointment starts on a date and exact time');
  await page.keyboard.press('Escape');
  await wait(100);
  await page.evaluate(() => PHP.log.remove(PHP.log.all().filter((r) => r.name === 'Cough' || r.kind === 'note').map((r) => r.id)));
  await wait(200);

  // Things I track: a medication and a dose change
  await clickText(page, '.log-tab', 'Things I track');
  await page.evaluate(() => [...document.querySelectorAll('#logMain .log-card')].find((c) => c.querySelector('h2').textContent === 'Medications').querySelector('.btn').click());
  await wait(100);
  await page.type('.log-dialog input[type=text]', 'Lisinopril');
  await clickText(page, '.log-dialog button', 'Save');
  await wait(300);
  await clickText(page, '#logMain button', 'Change dose');
  await wait(100);
  ok((await page.$eval('.log-dialog select', (s) => s.options[s.selectedIndex].text)) === 'Lisinopril', 'Change dose opens with the medication chosen');
  await page.evaluate(() => {
    const lab = [...document.querySelectorAll('.log-dialog .f > label')].find((l) => l.textContent === 'Strength');
    const i = document.getElementById(lab.getAttribute('for'));
    i.value = '20';
    i.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await clickText(page, '.log-dialog button', 'Save');
  await wait(300);
  ok(await page.evaluate(() => PHP.log.all().some((r) => r.kind === 'dose' && r.strength === '20' && PHP.log.get(r.item).name === 'Lisinopril')), 'dose change saved against the medication');
  await page.screenshot({ path: OUT + '/log-3-tracking.png' });

  // Saved across reloads (IndexedDB), and kept apart from the Profile
  const beforeReload = await page.evaluate(() => PHP.log.all().length);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#logView:not([hidden]) .log-tab');
  await wait(300);
  ok((await page.evaluate(() => PHP.log.all().length)) === beforeReload && (await page.evaluate(() => PHP.log.prefs().focuses.join())) === 'pain', 'entries and the chosen focus are still there after reloading: ' + (await page.evaluate(() => PHP.log.all().length)));
  ok(!(await page.evaluate(() => JSON.stringify(localStorage)).then((s) => s.includes('Lisinopril'))), 'nothing from the log is written to the Profile');

  // Bring in what the Profile used to log
  await page.evaluate(() => {
    const st = JSON.parse(localStorage.getItem('php.profile.v1') || '{"v":3,"data":{},"added":[],"open":{}}');
    st.data._retired = {
      appointments: [{ id: 'a1', date: '2026-03-02', provider: 'Dr. Lee', office: 'Elm Clinic', referral: true, referralNote: 'Cardiology' }],
      vitals: [{ id: 'v1', date: '2026-03-03', bp: '130/85', pulse: '70', weight: '80', weightUnit: 'kg' }],
      supplements: [{ id: 's1', name: 'Fish oil', dose: '1 g', freq: 'daily' }],
    };
    localStorage.setItem('php.profile.v1', JSON.stringify(st));
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#logView:not([hidden]) .log-tab');
  await clickText(page, '.log-tab', 'Log');
  await wait(200);
  ok(await page.evaluate(() => [...document.querySelectorAll('.notice b')].some((b) => b.textContent === 'Bring in your earlier logs')), 'offers to bring in the old appointment, vitals and supplement entries');
  await clickText(page, '.notice button', 'Bring them in');
  await wait(400);
  const imp = await page.evaluate(() => PHP.log.all().filter((r) => r.id.startsWith('p-')));
  ok(imp.length === 5 && imp.some((r) => r.kind === 'appointment' && r.o4 === true && r.o4Note === 'Cardiology') && imp.some((r) => r.metric === 'bp' && r.value === '130') && imp.some((r) => r.metric === 'weight' && r.unit === 'kg') && imp.some((r) => r.kind === 'supplement' && r.name === 'Fish oil'), 'old entries brought in: ' + imp.map((r) => r.kind + ':' + (r.metric || r.name || '')).join(', '));
  ok(!(await page.evaluate(() => [...document.querySelectorAll('.notice b')].some((b) => b.textContent === 'Bring in your earlier logs'))), 'and the offer goes away');
  ok((await page.evaluate(() => PHP.log.importRetired())) === 0, 'bringing them in again adds nothing');

  // Sample year: charts and Insights
  await page.click('#logSettingsBtn');
  const logRows = await page.$$eval('.log-dialog .set-row .set-label', (l) => l.map((x) => x.textContent));
  ok(logRows.join() === 'What You Keep Track Of,Simple View,Save a Backup,Restore From Backup,Sample Entries,Erase the Health Log', 'Health Log settings, capitalized: ' + logRows.join(', '));
  await page.screenshot({ path: OUT + '/log-settings.png' });
  await clickText(page, '.log-dialog .set-label', 'Sample Entries');
  await clickText(page, '.log-dialog .set-actions button', 'Add Sample Entries');
  await page.waitForFunction(() => PHP.log.all().length > 1000, { timeout: 10000 });
  await wait(300);
  await clickText(page, '.log-tab', 'Trends');
  await wait(400);
  const trendTitles = await page.$$eval('#logMain .log-card h3', (h) => h.map((x) => x.textContent));
  ok(trendTitles.includes('Blood pressure') && trendTitles.includes('Hours slept') && trendTitles.includes('Headache'), 'Trends shows a card per thing logged: ' + trendTitles.slice(0, 8).join(', '));
  ok((await page.$eval('#logMain .log-section-title', (e) => e.textContent)) === 'Your focus' && trendTitles[0] === 'Pain', 'the focus’s charts come first: ' + trendTitles.slice(0, 3).join(', '));
  ok((await page.$$('#logMain .chart svg')).length >= 6, 'with charts');
  // Hover readout
  const bpBox = await page.evaluateHandle(() => [...document.querySelectorAll('#logMain .log-card')].find((c) => c.querySelector('h3') && c.querySelector('h3').textContent === 'Blood pressure').querySelector('svg rect[tabindex]'));
  await bpBox.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await wait(100);
  const bb = await bpBox.boundingBox();
  await page.mouse.move(bb.x + bb.width * 0.7, bb.y + bb.height / 2);
  await wait(100);
  const tipText = await page.evaluate(() => { const t = [...document.querySelectorAll('.chart-tip')].find((x) => !x.hidden); return t ? t.textContent : ''; });
  ok(/mmHg/.test(tipText) && /Top number/.test(tipText), 'hovering a chart shows the readings for that day: ' + tipText);
  await page.screenshot({ path: OUT + '/log-4-trends.png', fullPage: true });
  await clickText(page, '#logMain .preset', '1 year');
  await wait(300);
  await page.screenshot({ path: OUT + '/log-4b-trends-year.png' });

  await clickText(page, '.log-tab', 'Timeline');
  await wait(400);
  const lanes = await page.$$eval('#logMain .chart text.lane', (t) => t.map((x) => x.textContent));
  ok(lanes.includes('Conditions') && lanes.includes('Medications and supplements') && lanes.includes('Symptoms'), 'Timeline lanes: ' + lanes.join(', '));
  await page.screenshot({ path: OUT + '/log-5-timeline.png', fullPage: true });

  await clickText(page, '.log-tab', 'Insights');
  await wait(800);
  const findings = await page.$$eval('#logMain .finding-text', (p) => p.map((x) => x.textContent));
  ok(findings.some((f) => /Headache was logged the day after alcohol/.test(f)), 'Insights finds headaches after alcohol');
  ok(findings.some((f) => /after starting Magnesium, average hours slept/.test(f)), 'and more sleep after starting Magnesium');
  ok(await page.evaluate(() => /not what causes what/.test(document.querySelector('#logMain .caveat').textContent)), 'with the reminder that these are not causes');
  await page.screenshot({ path: OUT + '/log-6-insights.png', fullPage: true });

  // History search
  await clickText(page, '.log-tab', 'History');
  await page.type('#logSearch', 'MRI');
  await wait(200);
  const found = await page.$$eval('#logMain .log-row .t', (t) => t.map((x) => x.textContent));
  ok(found.includes('Brain MRI'), 'History search looks through every date and finds the MRI: ' + found.join(', '));

  // Report PDF and spreadsheet
  const pdf = await page.evaluate(() => {
    const doc = PHP.log.report.build(PHP.log.all(), { days: 365 });
    const text = doc.internal.pages.slice(1).map((p) => p.join('\n')).join('\n');
    return { pages: doc.getNumberOfPages(), text, b64: doc.output('datauristring').split(',')[1] };
  });
  fs.writeFileSync(OUT + '/log-report.pdf', Buffer.from(pdf.b64, 'base64'));
  ok(['(Medications and supplements)', '(Vitals, measurements and activity)', '(Lab results)', '(Symptoms)', '(Patterns found in the log)'].every((s) => pdf.text.includes(s)), `report has its sections (${pdf.pages} pages)`);
  const csv = await page.evaluate(() => PHP.log.report.csv(PHP.log.all()));
  ok(csv.split('\r\n')[0].startsWith('Date,Time,Type,What') && csv.split('\r\n').length > 1000, 'spreadsheet has a row per entry');

  // Backup and restore
  const backup = await page.evaluate(() => PHP.log.backupJSON());
  const before = await page.evaluate(() => PHP.log.all().length);
  await page.evaluate(() => PHP.log.eraseAll());
  ok((await page.evaluate(() => PHP.log.all().length)) === 0, 'erase empties the log');
  ok((await page.evaluate(() => localStorage.getItem('php.profile.v1'))) !== null, 'erasing the log leaves the Profile alone');
  await page.evaluate((b) => PHP.log.merge(PHP.log.readBackup(b)), backup);
  ok((await page.evaluate(() => PHP.log.all().length)) === before, 'restoring the backup brings every entry back');
  ok(await page.evaluate(() => { try { PHP.log.readBackup('{"v":3,"data":{}}'); return false; } catch (e) { return true; } }), 'a Profile backup is not accepted as a log backup');

  // Phone width
  await page.setViewport({ width: 375, height: 812, isMobile: true });
  await page.waitForSelector('#logView:not([hidden]) .log-tab');
  await wait(300);
  await clickText(page, '.log-tab', 'Trends');
  await wait(400);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  ok(!overflow, 'no sideways scrolling on a phone');
  await page.screenshot({ path: OUT + '/log-7-phone-trends.png', fullPage: false });
  await clickText(page, '.log-tab', 'Log');
  await wait(200);
  await page.screenshot({ path: OUT + '/log-8-phone-today.png', fullPage: true });
  await clickText(page, '.log-tab', 'Insights');
  await wait(600);
  await page.screenshot({ path: OUT + '/log-9-phone-insights.png', fullPage: true });

  // Back to the home screen from the title
  await page.click('#logHomeBtn');
  await wait(300);
  ok(await vis(page, '#homeView'), 'the Health Log title goes back to the home screen');

  ok(!errors.length, 'no page errors: ' + errors.join(' | '));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
