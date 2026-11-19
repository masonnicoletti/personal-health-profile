// Health Log analytics on known data. Runs in Node (no browser): loads the scripts into a sandbox.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let fails = 0;
const ok = (c, m) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const near = (a, b, tol) => Math.abs(a - b) <= tol;

const sandbox = { console, Date, Math, JSON };
sandbox.window = sandbox;
vm.createContext(sandbox);
for (const f of ['js/schema.js', 'js/log/schema.js', 'js/log/analytics.js', 'js/log/sample.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), sandbox, { filename: f });
}
const PHP = sandbox.PHP;
const L = PHP.log;
const AN = L.an;
const S = AN.stats;
const TODAY = '2026-11-18';

// Statistics against values computed elsewhere
ok(near(S.tP(2.0, 10), 0.07339, 1e-4), 't-test p-value (t = 2, df = 10): ' + S.tP(2.0, 10).toFixed(5));
ok(near(S.fisher(3, 1, 1, 3), 0.4857, 1e-3), 'Fisher exact test: ' + S.fisher(3, 1, 1, 3).toFixed(4));
ok(near(S.fisher(8, 2, 1, 9), 0.0055, 1e-3), 'Fisher exact test, clear difference: ' + S.fisher(8, 2, 1, 9).toFixed(4));
const sp = S.spearman([1, 2, 3, 4, 5, 6], [2, 1, 4, 3, 6, 5]);
ok(near(sp.r, 0.8286, 1e-3), 'Spearman correlation: ' + sp.r.toFixed(4));
ok(S.ranks([10, 20, 20, 30]).join() === '1,2.5,2.5,4', 'tied values share their average rank');
const q = S.bh([0.01, 0.04, 0.03, 0.2]);
ok(q.map((x) => x.toFixed(3)).join() === '0.040,0.053,0.053,0.200', 'Benjamini–Hochberg q-values: ' + q.map((x) => x.toFixed(3)).join());
const w = S.welch([1, 2, 3, 4, 5], [6, 7, 8, 9, 10]);
ok(near(w.p, 0.00106, 1e-4) && w.diff === 5, 'Welch t-test finds a clear difference');
ok(S.mannWhitney([1, 2, 3], [1, 2, 3]).p > 0.999, 'Mann–Whitney: identical groups give p = 1');

// Building series
const recs = L.sampleRecords(TODAY);
const ctx = AN.build(recs, TODAY);
ok(ctx.series.has('m:bp') && ctx.series.has('m:bp2') && ctx.series.has('c:sleepHours') && ctx.series.has('sy:headache'), 'readings, check-ins and symptoms become daily series');
ok(ctx.tracked.size > 300, 'tracked days counted: ' + ctx.tracked.size);
const kg = AN.build([{ id: 'w', kind: 'measure', metric: 'weight', at: '2026-01-01', value: '50', unit: 'kg' }], TODAY);
ok(near(kg.series.get('m:weight').daily.values().next().value, 110.2, 0.1), 'kilograms are converted to pounds for charts');
const fut = AN.build([{ id: 'f', kind: 'symptom', name: 'Cough', at: '2030-01-01' }], TODAY);
ok(!fut.series.size, 'future dates are not counted as data');
const gone = AN.build([{ id: 'g', kind: 'symptom', name: 'Cough', at: '2026-01-01', deleted: true }], TODAY);
ok(!gone.series.size, 'deleted entries are ignored');

// Trends
const tr = AN.trend(ctx, 'm:bp', AN.dnum('2026-01-01'), AN.dnum(TODAY));
ok(tr.n > 50 && tr.perMonth < 0 && tr.above > 0, `blood pressure trend falls over the year (${tr.perMonth.toFixed(1)} per month, ${tr.above} readings above range)`);
ok(tr.rolling.length === tr.points.length && isFinite(tr.mean), 'trend has a 7-day average');

// Before/after and on/off
const start = ctx.changes.find((c) => c.type === 'start' && c.name === 'Lisinopril');
const ba = AN.beforeAfter(ctx, 'm:bp', start.day, 30, start.label);
ok(ba.enough && ba.b.mean < ba.a.mean - 6 && ba.p < 0.01, `blood pressure lower after starting Lisinopril (${ba.a.mean.toFixed(0)} → ${ba.b.mean.toFixed(0)}, p=${ba.p.toExponential(1)})`);
ok(/after starting Lisinopril/.test(ba.sentence) && /unlikely to be chance/.test(ba.sentence), 'before/after sentence: ' + ba.sentence);
const dose = ctx.changes.find((c) => c.type === 'dose');
ok(dose && dose.title === 'Lisinopril dose changed', 'dose changes are listed as changes');
const mag = [...ctx.items.values()].find((i) => i.name === 'Magnesium');
const oo = AN.onOff(ctx, mag.id, 'c:sleepHours');
ok(oo.enough && oo.b.mean > oo.a.mean + 0.5 && oo.p < 0.001, `more sleep while taking Magnesium (${oo.a.mean.toFixed(1)} → ${oo.b.mean.toFixed(1)} h)`);
const few = AN.beforeAfter(AN.build(recs.slice(0, 30), TODAY), 'm:bp', start.day, 30);
ok(!few || !few.enough, 'too little data is reported as not enough rather than compared');

// Correlation with a lag
const alc = [...ctx.items.values()].find((i) => i.name === 'Alcohol');
const c1 = AN.correlate(ctx, 'c:sleepHours', 'c:energy', 0);
ok(c1.enough && c1.r > 0.3, 'sleep and energy go together: r=' + c1.r.toFixed(2));

// Discover finds the planted patterns, and not the random one
const t0 = Date.now();
const disc = AN.discover(ctx);
const ms = Date.now() - t0;
const has = (a, b) => disc.findings.find((f) => (f.a === a && f.b === b) || (f.a === b && f.b === a));
ok(ms < 3000, `Discover runs quickly on a year of data (${ms} ms, ${disc.tested} tests)`);
const ah = has('t:' + alc.id, 'sy:headache');
ok(ah && ah.lag === 1, 'finds headaches the day after alcohol: ' + (ah && ah.sentence));
const changed = (item, b, type) => disc.findings.find((f) => f.change && f.change.item === item && f.b === b && (!type || f.change.type === type));
const ms1 = changed(mag.id, 'c:sleepHours', 'start');
ok(ms1, 'finds more sleep after starting Magnesium: ' + (ms1 && ms1.sentence));
const lisId = [...ctx.items.values()].find((i) => i.name === 'Lisinopril').id;
ok(changed(lisId, 'm:bp', 'start'), 'finds lower blood pressure after starting Lisinopril');
// Things that only happen at the same time of year are not linked
ok(!changed(mag.id, 'm:bp') && !changed(lisId, 'c:sleepHours'), 'Magnesium is not credited with the blood pressure drop, nor Lisinopril with the extra sleep');
const weight = disc.findings.filter((f) => f.a === 'm:weight' || f.b === 'm:weight');
ok(weight.length === 0, 'a slow drift in weight is not linked to anything: ' + weight.map((f) => f.sentence).join(' | '));
const joint = disc.findings.filter((f) => /joint pain/.test(f.a + f.b));
ok(joint.length === 0, 'random joint pain is not linked to anything: ' + joint.map((f) => f.sentence).join(' | '));
ok(disc.findings.every((f) => f.q < 0.05 && f.sentence && f.strength), 'every finding has a q-value under 0.05, a sentence and a strength');

// Pure noise: nothing should be found
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const noise = [];
for (let i = 0; i < 200; i++) {
  const d = AN.dstr(AN.dnum('2026-01-01') + i);
  noise.push({ id: 'n' + i, kind: 'checkin', at: d, mood: String(Math.round(rnd() * 10)), sleepHours: String(5 + Math.round(rnd() * 40) / 10), pain: String(Math.round(rnd() * 10)), stress: String(Math.round(rnd() * 10)) });
  if (rnd() < 0.2) noise.push({ id: 'h' + i, kind: 'symptom', name: 'Headache', at: d });
  if (rnd() < 0.2) noise.push({ id: 'x' + i, kind: 'symptom', name: 'Nausea', at: d });
}
const nd = AN.discover(AN.build(noise, TODAY));
ok(nd.findings.length === 0, `random data gives no findings (${nd.tested} tests): ` + nd.findings.map((f) => f.sentence).join(' | '));

console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
