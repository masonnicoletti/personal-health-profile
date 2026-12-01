/* Health Log: analytics
 * Pure functions (no page, no storage), so they can be tested on their own.
 *
 * build(records) turns log records into daily series:
 *   num series: one number per day (readings averaged, counts summed, worst symptom severity)
 *   bin series: happened or not on a day. A day counts as "tracked" when anything was logged on it
 *               (check-in, symptom, reading, tracker, note, appointment); on a tracked day, a symptom or
 *               yes/no tracker with no entry counts as "didn't happen". Untracked days are left out.
 *   on series:  taking a medication or supplement that day (from its start and stop dates)
 * Everything else (trends, before/after, on/off, correlations, Discover) reads from those series.
 * Findings are associations, never causes; every one carries its counts so people can judge it.
 */
(function () {
  const PHP = (window.PHP = window.PHP || {});
  const L = (PHP.log = PHP.log || {});
  const AN = (L.an = {});

  /* ---------- Days ---------- */
  const DAY = 864e5;
  const dnum = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / DAY;
  const dstr = (n) => new Date(n * DAY).toISOString().slice(0, 10);
  const validDay = (s) => /^\d{4}-\d{2}-\d{2}/.test(s || '');
  AN.dnum = dnum;
  AN.dstr = dstr;

  /* ---------- Statistics ---------- */
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const mean = (a) => (a.length ? sum(a) / a.length : NaN);
  const variance = (a) => {
    if (a.length < 2) return 0;
    const m = mean(a);
    return sum(a.map((x) => (x - m) ** 2)) / (a.length - 1);
  };
  const sd = (a) => Math.sqrt(variance(a));

  function lgamma(x) {
    const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
    let y = x;
    let tmp = x + 5.5;
    tmp -= (x + 0.5) * Math.log(tmp);
    let ser = 1.000000000190015;
    for (const ci of c) ser += ci / ++y;
    return -tmp + Math.log((2.5066282746310005 * ser) / x);
  }
  function betacf(a, b, x) {
    const FPMIN = 1e-300;
    const qab = a + b;
    const qap = a + 1;
    const qam = a - 1;
    let c = 1;
    let d = 1 - (qab * x) / qap;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    d = 1 / d;
    let h = d;
    for (let m = 1; m <= 300; m++) {
      const m2 = 2 * m;
      let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
      d = 1 + aa * d;
      if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c;
      if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d;
      h *= d * c;
      aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
      d = 1 + aa * d;
      if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c;
      if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d;
      const del = d * c;
      h *= del;
      if (Math.abs(del - 1) < 3e-12) break;
    }
    return h;
  }
  // Regularized incomplete beta function
  function ibeta(x, a, b) {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
    return x < (a + 1) / (a + b + 2) ? (bt * betacf(a, b, x)) / a : 1 - (bt * betacf(b, a, 1 - x)) / b;
  }
  // Two-sided p-value for Student's t
  const tP = (t, df) => (isFinite(t) ? ibeta(df / (df + t * t), df / 2, 0.5) : 0);
  function normCdf(z) {
    const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
    const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
    return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
  }

  // Ranks starting at 1, ties share their average rank
  function ranks(a) {
    const idx = a.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]);
    const r = new Array(a.length);
    for (let i = 0; i < idx.length; ) {
      let j = i;
      while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
      for (let k = i; k <= j; k++) r[idx[k][1]] = (i + j) / 2 + 1;
      i = j + 1;
    }
    return r;
  }

  // Welch's t-test: is b's mean different from a's?
  function welch(a, b) {
    if (a.length < 2 || b.length < 2) return null;
    const ma = mean(a);
    const mb = mean(b);
    const va = variance(a) / a.length;
    const vb = variance(b) / b.length;
    const se = Math.sqrt(va + vb);
    const pooled = Math.sqrt(((a.length - 1) * variance(a) + (b.length - 1) * variance(b)) / (a.length + b.length - 2));
    const d = pooled ? (mb - ma) / pooled : 0;
    if (!se) return { t: 0, df: a.length + b.length - 2, p: ma === mb ? 1 : 0, diff: mb - ma, d };
    const t = (mb - ma) / se;
    const df = (va + vb) ** 2 / (va ** 2 / (a.length - 1) + vb ** 2 / (b.length - 1));
    return { t, df, p: tP(t, df), diff: mb - ma, d };
  }

  // Mann-Whitney U (normal approximation with tie and continuity corrections); suits ratings
  function mannWhitney(a, b) {
    const n1 = a.length;
    const n2 = b.length;
    if (!n1 || !n2) return null;
    const r = ranks(a.concat(b));
    const r1 = sum(r.slice(0, n1));
    const u = r1 - (n1 * (n1 + 1)) / 2;
    const n = n1 + n2;
    const counts = new Map();
    a.concat(b).forEach((v) => counts.set(v, (counts.get(v) || 0) + 1));
    const ties = sum([...counts.values()].map((t) => t ** 3 - t));
    const sigma = Math.sqrt(((n1 * n2) / 12) * (n + 1 - ties / (n * (n - 1))));
    const pooled = Math.sqrt(((n1 - 1) * variance(a) + (n2 - 1) * variance(b)) / Math.max(1, n - 2));
    const d = pooled ? (mean(b) - mean(a)) / pooled : 0;
    if (!sigma) return { u, z: 0, p: 1, diff: mean(b) - mean(a), d };
    const z = (Math.abs(u - (n1 * n2) / 2) - 0.5) / sigma;
    return { u, z, p: Math.min(1, 2 * (1 - normCdf(Math.max(0, z)))), diff: mean(b) - mean(a), d };
  }

  function pearson(x, y) {
    const mx = mean(x);
    const my = mean(y);
    let sxy = 0;
    let sxx = 0;
    let syy = 0;
    for (let i = 0; i < x.length; i++) {
      sxy += (x[i] - mx) * (y[i] - my);
      sxx += (x[i] - mx) ** 2;
      syy += (y[i] - my) ** 2;
    }
    return sxx && syy ? sxy / Math.sqrt(sxx * syy) : NaN;
  }
  // Spearman's rank correlation with its p-value
  function spearman(x, y) {
    const n = x.length;
    if (n < 4) return null;
    const r = pearson(ranks(x), ranks(y));
    if (!isFinite(r)) return null;
    const p = Math.abs(r) >= 1 ? 0 : tP(r * Math.sqrt((n - 2) / (1 - r * r)), n - 2);
    return { r, p, n };
  }

  // Fisher's exact test, two-sided, for [[a, b], [c, d]]
  function fisher(a, b, c, d) {
    const lf = (n) => lgamma(n + 1);
    const r1 = a + b;
    const r2 = c + d;
    const c1 = a + c;
    const n = r1 + r2;
    const logP = (x) => lf(r1) + lf(r2) + lf(c1) + lf(n - c1) - lf(n) - lf(x) - lf(r1 - x) - lf(c1 - x) - lf(r2 - c1 + x);
    const lo = Math.max(0, c1 - r2);
    const hi = Math.min(r1, c1);
    const p0 = logP(a);
    let p = 0;
    for (let x = lo; x <= hi; x++) {
      const lp = logP(x);
      if (lp <= p0 + 1e-7) p += Math.exp(lp);
    }
    return Math.min(1, p);
  }

  // Benjamini–Hochberg: q-values that control the false discovery rate across many tests
  function bh(ps) {
    const m = ps.length;
    const order = ps.map((p, i) => [p, i]).sort((x, y) => x[0] - y[0]);
    const q = new Array(m);
    let min = 1;
    for (let k = m - 1; k >= 0; k--) {
      min = Math.min(min, (order[k][0] * m) / (k + 1));
      q[order[k][1]] = min;
    }
    return q;
  }

  function slope(xs, ys) {
    const mx = mean(xs);
    const my = mean(ys);
    let num = 0;
    let den = 0;
    for (let i = 0; i < xs.length; i++) {
      num += (xs[i] - mx) * (ys[i] - my);
      den += (xs[i] - mx) ** 2;
    }
    return den ? num / den : 0;
  }

  // Interrupted time series: fits value = a + b·day + c·(after the change) + one more step for every other change
  // in the window, and tests c, the jump at this change. A drift already under way (weight slowly falling) is
  // absorbed by b, and a different medicine started a few weeks away gets its own step instead of the credit.
  function stepTest(pts, D, others = []) {
    const steps = [D].concat(others.filter((o) => o !== D));
    const k = 2 + steps.length;
    const n = pts.length;
    if (n < k + 6) return null;
    const X = pts.map(([d]) => [1, d - D].concat(steps.map((s) => (d > s ? 1 : 0))));
    const y = pts.map(([, v]) => v);
    const XtX = X[0].map((_, i) => X[0].map((__, j) => sum(X.map((r) => r[i] * r[j]))));
    const inv = invert(XtX);
    if (!inv) return null;
    const Xty = X[0].map((_, i) => sum(X.map((r, m) => r[i] * y[m])));
    const beta = inv.map((row) => sum(row.map((v, j) => v * Xty[j])));
    const res = y.map((v, m) => v - sum(X[m].map((x, j) => x * beta[j])));
    const s2 = sum(res.map((r) => r * r)) / (n - k);
    const se = Math.sqrt(s2 * inv[2][2]);
    const c = beta[2];
    const t = se ? c / se : c ? Infinity : 0;
    const spread = Math.sqrt(s2);
    return { c, p: t === 0 ? 1 : tP(t, n - k), d: spread ? c / spread : 0, slope: beta[1] };
  }
  // Gauss–Jordan inverse of a small square matrix; null when it has none (e.g. two changes on the same day)
  function invert(m) {
    const n = m.length;
    const a = m.map((row, i) => row.concat(row.map((_, j) => (i === j ? 1 : 0))));
    for (let c = 0; c < n; c++) {
      let piv = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[piv][c])) piv = r;
      if (Math.abs(a[piv][c]) < 1e-9) return null;
      [a[c], a[piv]] = [a[piv], a[c]];
      const div = a[c][c];
      for (let j = 0; j < 2 * n; j++) a[c][j] /= div;
      for (let r = 0; r < n; r++) {
        if (r === c) continue;
        const f = a[r][c];
        if (f) for (let j = 0; j < 2 * n; j++) a[r][j] -= f * a[c][j];
      }
    }
    return a.map((row) => row.slice(n));
  }

  AN.stats = { mean, sd, variance, welch, mannWhitney, spearman, pearson, fisher, bh, slope, ranks, normCdf, tP, stepTest };

  /* ---------- Building daily series ---------- */
  const TRACKED_KINDS = ['checkin', 'symptom', 'measure', 'track', 'note', 'appointment'];
  const key = (s) => String(s || '').trim().toLowerCase();

  AN.build = function (records, today) {
    today = today || PHP.todayISO();
    const tdn = dnum(today);
    const series = new Map();
    const tracked = new Set();
    const items = new Map();
    const changes = [];

    const ensure = (id, meta) => {
      if (!series.has(id)) series.set(id, { id, days: new Map(), raw: [], ...meta });
      return series.get(id);
    };
    const add = (s, d, v, rec) => {
      if (!s.days.has(d)) s.days.set(d, []);
      s.days.get(d).push(v);
      if (rec) s.raw.push({ d, v, rec });
    };

    records.forEach((r) => {
      if (!r.deleted && ['med', 'supplement', 'condition', 'tracker'].includes(r.kind)) items.set(r.id, r);
    });
    records.forEach((r) => {
      if (r.deleted) return;
      const day = validDay(r.at) ? String(r.at).slice(0, 10) : '';
      if (!day) return;
      const d = dnum(day);
      if (d > tdn) return; // future dates (a planned visit) are not data yet
      if (TRACKED_KINDS.includes(r.kind)) tracked.add(d);

      if (r.kind === 'measure' || r.kind === 'lab') {
        const m = L.metric(r.metric);
        const name = m ? m.k : key(r.metricOther);
        if (!name) return;
        const lab = r.kind === 'lab';
        const unit = m ? m.units[0] : r.kind === 'lab' ? r.unit || '' : r.unitOther || '';
        const label = m ? m.label : String(r.metricOther).trim();
        const v = m ? L.toBase(m.k, r.value, r.unit) : parseFloat(r.value);
        const src = (lab ? 'lab:' : 'm:') + name;
        if (isFinite(v)) add(ensure(src, { label: m && m.k === 'bp' ? 'Top blood pressure number' : label, unit, type: 'num', group: lab ? 'lab' : m ? m.group : 'measure', src, metric: m && m.k, count: !!(m && m.sum) }), d, v, r);
        if (m && m.k === 'bp') {
          const v2 = parseFloat(r.value2);
          if (isFinite(v2)) add(ensure('m:bp2', { label: 'Bottom blood pressure number', unit, type: 'num', group: 'vital', src, metric: 'bp', second: true }), d, v2, r);
        }
      } else if (r.kind === 'checkin') {
        L.CHECKIN.forEach((c) => {
          const v = parseFloat(r[c.k]);
          if (isFinite(v)) add(ensure('c:' + c.k, { label: c.label, unit: c.unit || (c.max ? 'of 10' : ''), type: 'num', group: 'checkin', src: 'c:' + c.k }), d, v, r);
        });
      } else if (r.kind === 'symptom') {
        const k = key(r.name);
        if (!k) return;
        const name = String(r.name).trim();
        add(ensure('sy:' + k, { label: name, type: 'bin', group: 'symptom', src: 'sym:' + k }), d, 1, r);
        const v = parseFloat(r.severity);
        if (isFinite(v)) add(ensure('sx:' + k, { label: name + ' severity', unit: 'of 10', type: 'num', group: 'symptom', src: 'sym:' + k }), d, v, r);
      } else if (r.kind === 'track') {
        const t = items.get(r.item);
        if (!t) return;
        const tt = t.ttype || 'Number';
        if (tt === 'Yes or no') {
          if (r.value === 'Yes' || r.value === 'No') add(ensure('t:' + t.id, { label: t.name || 'Tracker', type: 'bin', group: 'tracker', src: 't:' + t.id }), d, r.value === 'Yes' ? 1 : 0, r);
        } else {
          const v = parseFloat(r.value);
          if (isFinite(v)) add(ensure('t:' + t.id, { label: t.name || 'Tracker', unit: t.unit || (tt === 'Rating (0–10)' ? 'of 10' : ''), type: 'num', group: 'tracker', src: 't:' + t.id, count: tt === 'Count' }), d, v, r);
        }
      } else if (r.kind === 'dose') {
        changes.push({ day, type: 'dose', item: r.item, rec: r });
      }
    });

    // One value per day
    series.forEach((s) => {
      s.daily = new Map();
      s.days.forEach((vals, d) => {
        let v;
        if (s.type === 'bin') v = Math.max(...vals);
        else if (s.count) v = sum(vals);
        else if (s.group === 'symptom') v = Math.max(...vals); // the worst it got that day
        else v = mean(vals);
        s.daily.set(d, v);
      });
      delete s.days;
    });

    // Medications and supplements: taking it or not, on each tracked day
    const firstTracked = tracked.size ? Math.min(...tracked) : tdn;
    items.forEach((it) => {
      if (!['med', 'supplement'].includes(it.kind)) return;
      if (validDay(it.at)) changes.push({ day: it.at.slice(0, 10), type: 'start', item: it.id });
      if (validDay(it.end) && it.end.slice(0, 10) <= today) changes.push({ day: it.end.slice(0, 10), type: 'stop', item: it.id });
      if (!validDay(it.at)) return;
      const s0 = dnum(it.at.slice(0, 10));
      const s1 = validDay(it.end) ? dnum(it.end.slice(0, 10)) : Infinity;
      const s = { id: 'on:' + it.id, label: it.name || 'Medication', type: 'bin', group: 'on', src: 'on:' + it.id, item: it.id, daily: new Map(), raw: [] };
      tracked.forEach((d) => {
        if (d >= firstTracked) s.daily.set(d, d >= s0 && d < s1 ? 1 : 0);
      });
      series.set(s.id, s);
    });

    changes.forEach((c) => {
      const it = items.get(c.item);
      c.name = (it && it.name) || 'medication';
      c.label = c.type === 'start' ? `starting ${c.name}` : c.type === 'stop' ? `stopping ${c.name}` : `changing the ${c.name} dose`;
      c.title = c.type === 'start' ? `Started ${c.name}` : c.type === 'stop' ? `Stopped ${c.name}` : `${c.name} dose changed`;
    });
    changes.sort((a, b) => (a.day < b.day ? 1 : -1));

    return { series, tracked, items, changes, today, tdn };
  };

  // Value of a series on a day: numbers only where logged; yes/no also on tracked days with nothing logged (0)
  const at = (ctx, s, d) => {
    if (s.daily.has(d)) return s.daily.get(d);
    if (s.type === 'bin' && s.group !== 'on' && ctx.tracked.has(d)) return 0;
    return undefined;
  };
  AN.valueAt = at;

  const inRange = (d, from, to) => (from == null || d >= from) && (to == null || d <= to);
  const days = (ctx, s, from, to) =>
    (s.type === 'bin' && s.group !== 'on' ? [...ctx.tracked] : [...s.daily.keys()]).filter((d) => inRange(d, from, to)).sort((a, b) => a - b);

  // A number series as day-to-day ups and downs: each value minus the average of the 4 weeks around it.
  // Correlations use these, so two things that both drift over months are not reported as linked.
  function resid(s) {
    if (s.type !== 'num') return null;
    if (s.resid) return s.resid;
    const ds = [...s.daily.keys()].sort((a, b) => a - b);
    const out = new Map();
    let lo = 0;
    let hi = 0;
    let total = 0;
    ds.forEach((d) => {
      while (hi < ds.length && ds[hi] <= d + 14) total += s.daily.get(ds[hi++]);
      while (ds[lo] < d - 14) total -= s.daily.get(ds[lo++]);
      if (hi - lo >= 3) out.set(d, s.daily.get(d) - total / (hi - lo));
    });
    return (s.resid = out);
  }
  const atR = (ctx, s, d) => (s.type === 'num' ? resid(s).get(d) : at(ctx, s, d));

  AN.points = (ctx, id, from, to) => {
    const s = ctx.series.get(id);
    if (!s) return [];
    return days(ctx, s, from, to).map((d) => ({ d, day: dstr(d), v: at(ctx, s, d) }));
  };

  // What can be charted or compared, busiest first
  AN.seriesList = (ctx, { type, groups } = {}) =>
    [...ctx.series.values()]
      .filter((s) => (!type || s.type === type) && (!groups || groups.includes(s.group)))
      .map((s) => ({ id: s.id, label: s.label, unit: s.unit, type: s.type, group: s.group, n: s.type === 'bin' ? [...s.daily.values()].filter((v) => v === 1).length : s.daily.size }))
      .filter((s) => s.n > 0)
      .sort((a, b) => b.n - a.n);

  /* ---------- Trends ---------- */
  AN.trend = function (ctx, id, from, to) {
    const s = ctx.series.get(id);
    if (!s) return null;
    const pts = AN.points(ctx, id, from, to);
    if (s.type === 'bin') {
      // Weekly counts for symptoms and yes/no trackers
      const hits = pts.filter((p) => p.v === 1);
      return { type: 'bin', n: hits.length, trackedDays: pts.length, rate: pts.length ? hits.length / pts.length : 0, last: hits.length ? hits[hits.length - 1].day : '', points: pts };
    }
    const vals = pts.map((p) => p.v);
    if (!vals.length) return { type: 'num', n: 0, points: [] };
    const span = from != null && to != null ? to - from + 1 : null;
    const prev = span ? AN.points(ctx, id, from - span, from - 1).map((p) => p.v) : [];
    // 7-day average, by calendar days
    const rolling = pts.map((p) => ({ d: p.d, day: p.day, v: mean(pts.filter((q) => q.d > p.d - 7 && q.d <= p.d).map((q) => q.v)) }));
    // Readings outside the typical range (each reading, with its own range for labs)
    let above = 0;
    let below = 0;
    s.raw.forEach((r) => {
      if (!inRange(r.d, from, to)) return;
      const rg = L.rangeFor ? L.rangeFor(r.rec, s.second) : null;
      if (!rg) return;
      if (rg[1] != null && r.v > rg[1]) above++;
      if (rg[0] != null && r.v < rg[0]) below++;
    });
    const m = s.metric ? L.metric(s.metric) : null;
    return {
      type: 'num',
      n: vals.length,
      readings: s.raw.filter((r) => inRange(r.d, from, to)).length || vals.length,
      mean: mean(vals),
      min: Math.min(...vals),
      max: Math.max(...vals),
      last: vals[vals.length - 1],
      lastDay: pts[pts.length - 1].day,
      prevMean: prev.length ? mean(prev) : NaN,
      perMonth: vals.length >= 3 ? slope(pts.map((p) => p.d), vals) * 30 : NaN,
      rolling,
      points: pts,
      above,
      below,
      range: m ? (s.second ? m.range2 : m.range) || null : null,
    };
  };

  /* ---------- Wording ---------- */
  const fmt = (v, unit) => {
    if (!isFinite(v)) return '–';
    const a = Math.abs(v);
    const n = a >= 100 ? Math.round(v) : Math.round(v * 10) / 10;
    const s = n.toLocaleString('en-US');
    return unit && unit !== 'of 10' ? `${s} ${unit}` : s;
  };
  AN.fmt = fmt;
  const pct = (a, n) => (n ? Math.round((100 * a) / n) + '%' : '–');
  const lower = (s) => s.label.charAt(0).toLowerCase() + s.label.slice(1);
  const lagPhrase = (lag) => (lag === 0 ? 'the same day' : lag === 1 ? 'the next day' : `${lag} days later`);
  const chance = (p) => (p < 0.05 ? 'A difference this size is unlikely to be chance alone.' : 'A difference this size could easily be chance.');
  const nameOf = (s) => (s.group === 'checkin' || s.group === 'vital' || s.group === 'measure' || s.group === 'activity' || s.group === 'lab' ? lower(s) : s.label);
  AN.CAVEAT = 'These show things that happen together, not what causes what. Talk with your doctor before changing a treatment.';

  /* ---------- Comparisons ---------- */
  // Splits an outcome's days into two groups and compares them
  function compare(ctx, s, inA, inB) {
    const a = [];
    const b = [];
    days(ctx, s).forEach((d) => {
      const v = at(ctx, s, d);
      if (v === undefined) return;
      if (inA(d)) a.push(v);
      else if (inB(d)) b.push(v);
    });
    if (s.type === 'bin') {
      const a1 = a.filter((v) => v === 1).length;
      const b1 = b.filter((v) => v === 1).length;
      return { type: 'bin', a: { n: a.length, hits: a1, rate: a.length ? a1 / a.length : NaN }, b: { n: b.length, hits: b1, rate: b.length ? b1 / b.length : NaN }, p: a.length && b.length ? fisher(b1, b.length - b1, a1, a.length - a1) : 1 };
    }
    const discrete = s.group === 'checkin' || s.group === 'symptom' || (s.unit === 'of 10');
    const t = discrete ? mannWhitney(a, b) : welch(a, b);
    return { type: 'num', a: { n: a.length, mean: mean(a), values: a }, b: { n: b.length, mean: mean(b), values: b }, p: t ? t.p : 1, d: t ? t.d : 0 };
  }

  // Before and after a change (a start, stop or dose change, or any date)
  AN.beforeAfter = function (ctx, id, day, win = 30, label) {
    const s = ctx.series.get(id);
    if (!s || !validDay(day)) return null;
    const D = dnum(day);
    const c = compare(ctx, s, (d) => d >= D - win && d < D, (d) => d > D && d <= D + win);
    const what = label || 'that date';
    const enough = c.a.n >= 5 && c.b.n >= 5;
    if (c.type === 'num') {
      // Other changes in the window, each needing a few days on both sides to be told apart
      const others = (ctx.changes || []).map((ch) => dnum(ch.day)).filter((o) => o !== D && o > D - win + 3 && o < D + win - 3);
      const st = stepTest(days(ctx, s, D - win, D + win).filter((d) => d !== D).map((d) => [d, at(ctx, s, d)]), D, [...new Set(others)]);
      c.p = st ? st.p : 1;
      c.d = st ? st.d : 0;
      c.step = st;
    }
    let sentence;
    if (!enough) sentence = `Not enough ${nameOf(s)} entries around ${what} to compare yet (${c.a.n} before, ${c.b.n} after; at least 5 each are needed).`;
    else if (c.type === 'bin') sentence = `${s.label} was logged on ${c.b.hits} of ${c.b.n} tracked days (${pct(c.b.hits, c.b.n)}) in the ${win} days after ${what}, compared with ${c.a.hits} of ${c.a.n} (${pct(c.a.hits, c.a.n)}) in the ${win} days before. ${chance(c.p)}`;
    else {
      // The plain averages can differ only because of a drift already under way; say so rather than claim a change
      const drift = c.step && Math.sign(c.b.mean - c.a.mean) !== Math.sign(c.step.c);
      if (drift) c.p = 1;
      sentence = `In the ${win} days after ${what}, average ${nameOf(s)} was ${fmt(c.b.mean, s.unit)} (${c.b.n} days), compared with ${fmt(c.a.mean, s.unit)} (${c.a.n} days) in the ${win} days before. ${drift ? 'That difference follows a trend that was already under way, not a change at that date.' : chance(c.p)}`;
    }
    return { ...c, enough, sentence, series: s, from: D - win, to: D + win, at: D, chart: chartFor(s, c, 'Before', 'After') };
  };

  // Days taking a medication or supplement versus days not taking it
  AN.onOff = function (ctx, itemId, id) {
    const on = ctx.series.get('on:' + itemId);
    const s = ctx.series.get(id);
    if (!on || !s) return null;
    const c = compare(ctx, s, (d) => on.daily.get(d) === 0, (d) => on.daily.get(d) === 1);
    const enough = c.a.n >= 7 && c.b.n >= 7;
    let sentence;
    if (!enough) sentence = `Not enough days both taking and not taking ${on.label} to compare (${c.b.n} on, ${c.a.n} off; at least 7 each are needed).`;
    else if (c.type === 'bin') sentence = `While taking ${on.label}, ${s.label.toLowerCase()} was logged on ${pct(c.b.hits, c.b.n)} of tracked days (${c.b.hits} of ${c.b.n}), compared with ${pct(c.a.hits, c.a.n)} (${c.a.hits} of ${c.a.n}) without it. ${chance(c.p)}`;
    else sentence = `While taking ${on.label}, average ${nameOf(s)} was ${fmt(c.b.mean, s.unit)} (${c.b.n} days), compared with ${fmt(c.a.mean, s.unit)} (${c.a.n} days) without it. ${chance(c.p)}`;
    return { ...c, enough, sentence, series: s, chart: chartFor(s, c, 'Not taking', 'Taking') };
  };

  // Two daily series against each other, the second shifted by lag days
  // Pairs a's day with b's day lag days later: xs/ys for statistics (ups and downs), pts as logged (for charts)
  function pairs(ctx, a, b, lag) {
    const xs = [];
    const ys = [];
    const pts = [];
    days(ctx, a).forEach((d) => {
      const x = atR(ctx, a, d);
      const y = atR(ctx, b, d + lag);
      if (x === undefined || y === undefined) return;
      xs.push(x);
      ys.push(y);
      pts.push([at(ctx, a, d), at(ctx, b, d + lag), d]);
    });
    return { xs, ys, pts };
  }
  AN.correlate = function (ctx, idA, idB, lag = 0) {
    const a = ctx.series.get(idA);
    const b = ctx.series.get(idB);
    if (!a || !b) return null;
    const { xs, ys, pts } = pairs(ctx, a, b, lag);
    const sp = spearman(xs, ys);
    const enough = !!sp && xs.length >= 10;
    let sentence;
    if (!enough) sentence = `Not enough days with both ${nameOf(a)} and ${nameOf(b)} ${lag ? '(' + lagPhrase(lag) + ')' : ''} to compare yet (${xs.length}; at least 10 are needed).`.replace(' )', ')');
    else sentence = corrSentence(a, b, lag, sp);
    return { n: xs.length, r: sp ? sp.r : NaN, p: sp ? sp.p : 1, enough, sentence, points: pts, a, b, lag };
  };
  function corrSentence(a, b, lag, sp) {
    const strength = Math.abs(sp.r) >= 0.5 ? 'clearly' : Math.abs(sp.r) >= 0.3 ? 'somewhat' : 'barely';
    const dir = sp.r > 0 ? 'higher' : 'lower';
    const both = a.type === 'bin' ? `On days with ${a.label.toLowerCase()}` : `When ${nameOf(a)} is higher`;
    return `${both}, ${nameOf(b)} ${lag ? lagPhrase(lag) : ''} tends to be ${strength} ${dir} (rank correlation ${sp.r.toFixed(2)}, ${sp.n} days). ${chance(sp.p)}`.replace('  ', ' ');
  }

  function chartFor(s, c, labelA, labelB) {
    if (c.type === 'bin') return { kind: 'rate', unit: '% of days', rows: [{ label: labelA, value: c.a.rate * 100, n: c.a.n, note: `${c.a.hits} of ${c.a.n} days` }, { label: labelB, value: c.b.rate * 100, n: c.b.n, note: `${c.b.hits} of ${c.b.n} days` }] };
    return { kind: 'mean', unit: s.unit, rows: [{ label: labelA, value: c.a.mean, n: c.a.n, note: `${c.a.n} days` }, { label: labelB, value: c.b.mean, n: c.b.n, note: `${c.b.n} days` }] };
  }

  /* ---------- Discover: scan every pair for patterns ----------
   * Tests every sensible pair, corrects for running many tests (Benjamini–Hochberg), and keeps only
   * findings that are both unlikely to be chance (q < 0.1) and big enough to matter.
   */
  AN.discover = function (ctx, opt = {}) {
    const minPairs = opt.minPairs || 14;
    const minEvents = opt.minEvents || 5;
    const maxQ = opt.maxQ || 0.05;
    const win = opt.window || 60;
    const all = [...ctx.series.values()];
    const nums = all.filter((s) => s.type === 'num' && s.group !== 'lab' && s.daily.size >= minPairs);
    const count1 = (s) => [...s.daily.values()].filter((v) => v === 1).length;
    const bins = all.filter((s) => s.type === 'bin' && s.group !== 'on' && count1(s) >= minEvents);
    const outcomesBin = bins.filter((s) => s.group === 'symptom');
    const same = (a, b) => a.src === b.src;
    const tests = [];

    // Number with number, the same day or 1–2 days later in either direction
    for (let i = 0; i < nums.length; i++)
      for (let j = i + 1; j < nums.length; j++) {
        const [a, b] = [nums[i], nums[j]];
        if (same(a, b)) continue;
        for (const [x, y, lag] of [[a, b, 0], [a, b, 1], [b, a, 1], [a, b, 2], [b, a, 2]]) {
          const { xs, ys } = pairs(ctx, x, y, lag);
          if (xs.length < minPairs) continue;
          const sp = spearman(xs, ys);
          if (!sp) continue;
          tests.push({ type: 'corr', a: x, b: y, lag, n: sp.n, r: sp.r, p: sp.p, effect: Math.abs(sp.r), keep: Math.abs(sp.r) >= 0.3 });
        }
      }

    // Something happening (a symptom, a yes/no tracker) followed by a symptom
    for (const e of bins)
      for (const o of outcomesBin) {
        if (same(e, o)) continue;
        for (const lag of [0, 1, 2]) {
          if (lag === 0 && e.group === 'symptom' && e.id > o.id) continue; // same-day pairs of symptoms once
          let a = 0;
          let b = 0;
          let c = 0;
          let d = 0;
          ctx.tracked.forEach((day) => {
            const x = at(ctx, e, day);
            const y = at(ctx, o, day + lag);
            if (x === undefined || y === undefined) return;
            if (x && y) a++;
            else if (x) b++;
            else if (y) c++;
            else d++;
          });
          if (a + b < minEvents || a + c < minEvents || c + d < minEvents) continue;
          const r1 = a / (a + b);
          const r0 = c / (c + d);
          const rr = (r1 + 0.01) / (r0 + 0.01);
          tests.push({ type: 'cooc', a: e, b: o, lag, n: a + b + c + d, cells: [a, b, c, d], r1, r0, p: fisher(a, b, c, d), effect: Math.abs(Math.log(rr)), keep: a >= 4 && (rr >= 1.5 || rr <= 1 / 1.5) });
        }
      }

    // Something happening, then a number the same or next day (e.g. alcohol, then sleep quality)
    for (const e of bins)
      for (const o of nums) {
        if (same(e, o)) continue;
        for (const lag of [0, 1]) {
          const yes = [];
          const no = [];
          const raw = [[], []];
          resid(o).forEach((y, day) => {
            const x = at(ctx, e, day - lag);
            if (x === undefined) return;
            (x ? yes : no).push(y);
            raw[x ? 0 : 1].push(o.daily.get(day));
          });
          if (yes.length < 8 || no.length < 8) continue;
          const t = mannWhitney(no, yes);
          tests.push({ type: 'shift', a: e, b: o, lag, n: yes.length + no.length, yes: raw[0], no: raw[1], p: t.p, d: t.d, effect: Math.abs(t.d), keep: Math.abs(t.d) >= 0.4 });
        }
      }

    // Starting, stopping or changing a medication or supplement: a jump at the change, beyond any drift
    for (const ch of ctx.changes)
      for (const o of nums.concat(outcomesBin)) {
        const ba = AN.beforeAfter(ctx, o.id, ch.day, win, ch.label);
        if (!ba || !ba.enough) continue;
        if (ba.type === 'bin') {
          const rr = (ba.b.rate + 0.01) / (ba.a.rate + 0.01);
          tests.push({ type: 'change', a: { id: 'chg:' + ch.type + ':' + ch.item + ':' + ch.day, label: ch.title, src: 'chg' }, b: o, ch, ba, n: ba.a.n + ba.b.n, p: ba.p, effect: Math.abs(Math.log(rr)), keep: ba.a.hits + ba.b.hits >= minEvents && (rr >= 1.5 || rr <= 1 / 1.5) });
        } else {
          // At least 10 readings a side, and the jump must point the same way as the plain averages,
          // so a sentence never says "lower" about a change the model calls a rise
          if (ba.a.n < 10 || ba.b.n < 10) continue;
          const agrees = Math.sign(ba.b.mean - ba.a.mean) === Math.sign(ba.step ? ba.step.c : 0);
          tests.push({ type: 'change', a: { id: 'chg:' + ch.type + ':' + ch.item + ':' + ch.day, label: ch.title, src: 'chg' }, b: o, ch, ba, n: ba.a.n + ba.b.n, p: ba.p, effect: Math.abs(ba.d), keep: agrees && Math.abs(ba.d) >= 0.5 });
        }
      }

    // Corrected within each family of questions (correlations, together-or-after, shifts, medication changes)
    ['corr', 'cooc', 'shift', 'change'].forEach((type) => {
      const fam = tests.filter((t) => t.type === type);
      const q = bh(fam.map((t) => t.p));
      fam.forEach((t, i) => (t.q = q[i]));
    });

    // Keep the clearest version of each pair
    const best = new Map();
    tests
      .filter((t) => t.keep && t.q < maxQ)
      .forEach((t) => {
        const k = [t.a.id, t.b.id].sort().join('|');
        const have = best.get(k);
        if (!have || t.q < have.q || (t.q === have.q && t.effect > have.effect)) best.set(k, t);
      });
    const findings = [...best.values()].sort((a, b) => a.q - b.q || b.effect - a.effect).map(describe);
    return { findings, tested: tests.length, trackedDays: ctx.tracked.size };
  };

  function describe(t) {
    const strength = t.q < 0.01 && t.n >= 30 ? 'Strong pattern' : 'Possible pattern';
    const a = t.a;
    const b = t.b;
    let sentence;
    let chart;
    if (t.type === 'corr') {
      sentence = corrSentence(a, b, t.lag, t).replace(/ A difference.*$/, '');
      chart = { kind: 'scatter' };
    } else if (t.type === 'cooc') {
      const [x, y, z, w] = t.cells;
      const lead = t.lag === 0 ? `on the same day as ${a.label.toLowerCase()}` : t.lag === 1 ? `the day after ${a.label.toLowerCase()}` : `${t.lag} days after ${a.label.toLowerCase()}`;
      sentence = `${b.label} was logged ${lead} ${pct(x, x + y)} of the time (${x} of ${x + y} days), compared with ${pct(z, z + w)} on other days (${z} of ${z + w}).`;
      const when = t.lag === 0 ? `With ${a.label.toLowerCase()}` : t.lag === 1 ? `Day after ${a.label.toLowerCase()}` : `${t.lag} days after ${a.label.toLowerCase()}`;
      chart = { kind: 'rate', unit: '% of days', rows: [{ label: when, value: (100 * x) / (x + y), note: `${x} of ${x + y} days` }, { label: 'Other days', value: (100 * z) / (z + w), note: `${z} of ${z + w} days` }] };
    } else if (t.type === 'shift') {
      const lead = t.lag === 0 ? `On days with ${a.label.toLowerCase()}` : `The day after ${a.label.toLowerCase()}`;
      sentence = `${lead}, average ${nameOf(b)} was ${fmt(mean(t.yes), b.unit)} (${t.yes.length} days), compared with ${fmt(mean(t.no), b.unit)} on other days (${t.no.length} days).`;
      chart = { kind: 'mean', unit: b.unit, rows: [{ label: t.lag ? `Day after ${a.label.toLowerCase()}` : `With ${a.label.toLowerCase()}`, value: mean(t.yes), note: `${t.yes.length} days` }, { label: 'Other days', value: mean(t.no), note: `${t.no.length} days` }] };
    } else {
      sentence = t.ba.sentence.replace(/ A difference this size.*$/, '');
      chart = t.ba.chart;
    }
    return { type: t.type, strength, sentence, q: t.q, p: t.p, n: t.n, lag: t.lag, a: a.id, b: b.id, aLabel: a.label, bLabel: b.label, chart, r: t.r, change: t.ch && { day: t.ch.day, item: t.ch.item, type: t.ch.type } };
  }
})();
