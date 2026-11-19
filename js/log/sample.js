/* Health Log: a fictional year of entries, for tests and demonstrations (not loaded by the app).
 * Built with fixed random numbers, so it is the same every time for a given end date, and with known
 * patterns so tests can check that the analytics find them:
 *   - Lisinopril started on day 120 lowers blood pressure; its dose doubles on day 250
 *   - Magnesium started on day 180 adds sleep
 *   - Headaches are more likely the day after alcohol
 *   - Joint pain is random (nothing should be linked to it)
 * In a browser console, with the Health Log open:
 *   s=document.createElement('script');s.src='js/log/sample.js';s.onload=()=>PHP.log.merge(PHP.log.sampleRecords()).then(()=>location.reload());document.head.append(s)
 */
(function () {
  const PHP = (window.PHP = window.PHP || {});
  const L = (PHP.log = PHP.log || {});

  L.sampleRecords = function (today) {
    const end = today || PHP.todayISO();
    const DAY = 864e5;
    const base = Date.UTC(+end.slice(0, 4), +end.slice(5, 7) - 1, +end.slice(8, 10)) / DAY - 364;
    const day = (i) => new Date((base + i) * DAY).toISOString().slice(0, 10);
    // Small fixed random number generator (mulberry32)
    let seed = 20261118;
    const rnd = () => {
      seed |= 0;
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const normal = (m, s) => m + s * Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const r1 = (v) => String(Math.round(v * 10) / 10);
    const r0 = (v) => String(Math.round(v));
    const out = [];
    let n = 0;
    const stamp = new Date(Date.UTC(+end.slice(0, 4), +end.slice(5, 7) - 1, +end.slice(8, 10))).toISOString();
    const add = (rec) => {
      const r = { id: 's-' + ++n, createdAt: stamp, updatedAt: stamp, ...rec };
      out.push(r);
      return r;
    };
    const time = (h, m = 0) => `T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;

    // Things tracked
    add({ kind: 'condition', name: 'High blood pressure', status: 'Active', at: day(-400) });
    add({ kind: 'condition', name: 'Type 2 diabetes', status: 'Managed', at: day(-900), by: 'Dr. Anita Patel' });
    add({ kind: 'condition', name: 'Migraine', status: 'Active', at: day(-2000) });
    add({ kind: 'med', name: 'Metformin', strength: '500', unit: 'mg', freq: 'Twice daily', purpose: 'Diabetes', at: day(-900) });
    const lis = add({ kind: 'med', name: 'Lisinopril', strength: '10', unit: 'mg', freq: 'Once daily', purpose: 'Blood pressure', by: 'Dr. Anita Patel', at: day(120) });
    add({ kind: 'dose', item: lis.id, at: day(250), strength: '20', unit: 'mg', freq: 'Once daily', why: 'Blood pressure still above goal' });
    add({ kind: 'supplement', name: 'Magnesium', strength: '400', unit: 'mg', freq: 'At bedtime', purpose: 'Sleep', at: day(180) });
    add({ kind: 'supplement', name: 'Vitamin D', strength: '1000', unit: 'IU', freq: 'Once daily', at: day(-700) });
    const alcohol = add({ kind: 'tracker', name: 'Alcohol', ttype: 'Yes or no' });
    const coffee = add({ kind: 'tracker', name: 'Coffee', ttype: 'Count', unit: 'cups' });
    const walk = add({ kind: 'tracker', name: 'Walk', ttype: 'Number', unit: 'minutes' });

    // Day by day
    let drank = false;
    for (let i = 0; i < 365; i++) {
      const d = day(i);
      const lisDose = i < 120 ? 0 : i < 250 ? 10 : 20;
      const mag = i >= 180;
      const drankYesterday = drank;
      drank = rnd() < 0.2;
      if (rnd() < 0.9 || drank) add({ kind: 'track', item: alcohol.id, at: d + time(20), value: drank ? 'Yes' : 'No' });
      if (rnd() < 0.85) add({ kind: 'track', item: coffee.id, at: d + time(9), value: r0(clamp(normal(2, 0.9), 0, 5)) });
      if (rnd() < 0.5) add({ kind: 'track', item: walk.id, at: d + time(17), value: r0(clamp(normal(30, 12), 5, 90)) });

      const sleep = clamp(normal(6.4 + (mag ? 0.9 : 0) - (drankYesterday ? 0.5 : 0), 0.7), 3.5, 9.5);
      if (rnd() < 0.92) {
        add({
          kind: 'checkin',
          at: d,
          sleepHours: r1(sleep),
          sleepQuality: r0(clamp(normal(4 + (sleep - 6) * 1.4, 1.3), 0, 10)),
          mood: r0(clamp(normal(5.5 + (sleep - 6.5) * 0.8, 1.4), 0, 10)),
          energy: r0(clamp(normal(5 + (sleep - 6.5) * 1.0, 1.4), 0, 10)),
          stress: r0(clamp(normal(4, 1.8), 0, 10)),
          pain: r0(clamp(normal(2.5, 1.2), 0, 10)),
        });
      }
      if (rnd() < (drankYesterday ? 0.45 : 0.07) + (sleep < 5.8 ? 0.1 : 0)) add({ kind: 'symptom', name: 'Headache', at: d + time(14), severity: r0(clamp(normal(5, 1.5), 1, 9)), duration: Math.round(normal(3, 1.2)) + ' hours' });
      if (rnd() < 0.1) add({ kind: 'symptom', name: 'Joint pain', at: d + time(8), severity: r0(clamp(normal(4, 1.5), 1, 8)), where: 'Knees' });

      if (rnd() < 0.55) {
        const drop = lisDose === 10 ? 12 : lisDose === 20 ? 17 : 0;
        add({ kind: 'measure', metric: 'bp', at: d + time(8, 15), value: r0(normal(144 - drop, 6)), value2: r0(normal(89 - drop * 0.6, 4)), unit: 'mmHg' });
        add({ kind: 'measure', metric: 'pulse', at: d + time(8, 15), value: r0(normal(72, 5)) });
      }
      if (i % 7 === 3) add({ kind: 'measure', metric: 'weight', at: d + time(7), value: r1(normal(194 - i * 0.03, 0.8)), unit: 'lb' });
      if (i % 3 === 0) add({ kind: 'measure', metric: 'glucose', at: d + time(7), value: r0(normal(128 - i * 0.02, 11)), unit: 'mg/dL', context: 'Fasting' });
    }

    // Visits, labs and the rest
    [10, 100, 190, 280].forEach((i, k) => {
      add({ kind: 'appointment', at: day(i) + time(10, 30), provider: 'Dr. Anita Patel', place: 'Albemarle Family Medicine', reason: k ? 'Follow-up' : 'Annual physical', ...(k === 1 ? { o0: true, o0Note: 'Lisinopril 10 mg' } : {}), ...(k === 2 ? { o5: true } : {}), followUp: day(i + 90) });
      add({ kind: 'lab', metric: 'a1c', at: day(i), value: r1(7.3 - k * 0.15), unit: '%' });
      if (k % 2 === 0) add({ kind: 'lab', metric: 'ldl', at: day(i), value: r0(118 - k * 6), unit: 'mg/dL' });
    });
    add({ kind: 'lab', metric: 'egfr', at: day(100), value: '78', unit: 'mL/min' });
    add({ kind: 'appointment', at: day(230) + time(14), provider: 'Dr. Linh Nguyen', place: 'Riverside Neurology', reason: 'Headaches', o3: true, o3Note: 'MRI' });
    add({ kind: 'procedure', name: 'Brain MRI', at: day(244), where: 'Riverside Imaging', result: 'Normal' });
    add({ kind: 'illness', name: 'Cold', at: day(300), end: day(309), severity: '4' });
    add({ kind: 'note', at: day(121) + time(9), text: 'Started lisinopril. A little dizzy standing up the first two days.' });
    add({ kind: 'note', at: day(231) + time(18), text: 'Dr. Nguyen suggested keeping a headache diary and noting alcohol.' });
    return out;
  };
})();
