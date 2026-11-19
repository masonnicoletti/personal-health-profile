/* Health Log: charts
 * Hand-drawn SVG, so they work offline with no library. Each chart measures its box and redraws when
 * the box changes width. Thin marks, recessive grid, one y-axis per chart, and a hover/focus readout;
 * every chart's numbers are also shown in a table under "Show the numbers", so nothing depends on hovering.
 * Text uses the text colors; the data colors are only on marks. Light only, like the rest of the app.
 */
(function () {
  const PHP = window.PHP;
  const L = PHP.log;
  const AN = L.an;
  const { h } = PHP.app;

  // Categorical colors in a fixed order (validated set), plus the few neutrals the charts need
  const C = {
    series: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#6250d6'],
    soft: '#86b6ef', // lighter step of blue: single readings under their average
    deep: '#1c5cab', // darker step of blue: the 7-day average
    grid: '#e6ebf1',
    axis: '#c6d1de',
    text: '#4f709b',
    ink: '#12305a',
    band: '#e3f1f8',
    critical: '#d03b3b',
    surface: '#ffffff',
  };
  const CH = (L.chart = { C });

  const NS = 'http://www.w3.org/2000/svg';
  function s(tag, attrs = {}, ...kids) {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) el.setAttribute(k, v);
    kids.flat().forEach((k) => k != null && k !== false && el.append(k.nodeType ? k : document.createTextNode(k)));
    return el;
  }

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dayLabel = (d) => PHP.fmtDate(AN.dstr(d));
  CH.dayLabel = dayLabel;

  // Clean round ticks between lo and hi
  function niceTicks(lo, hi, count = 4) {
    if (!isFinite(lo) || !isFinite(hi)) return [0, 1];
    if (lo === hi) {
      lo -= 1;
      hi += 1;
    }
    const raw = (hi - lo) / count;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((x) => x >= raw) || 10 * mag;
    const start = Math.floor(lo / step) * step;
    const out = [];
    for (let v = start; v <= hi + step * 0.5; v += step) out.push(Math.round(v * 1e6) / 1e6);
    if (out[out.length - 1] < hi) out.push(out[out.length - 1] + step);
    return out;
  }
  const tickText = (v) => (Math.abs(v) >= 10000 ? Math.round(v / 1000) + 'K' : v.toLocaleString('en-US'));

  // Month (or week) marks along a time axis
  function timeTicks(from, to, width) {
    const span = to - from;
    const out = [];
    if (span <= 45) {
      for (let d = from; d <= to; d += Math.max(1, Math.round(span / Math.max(2, Math.floor(width / 90))))) {
        const t = AN.dstr(d);
        out.push({ d, text: `${MONTHS[+t.slice(5, 7) - 1]} ${+t.slice(8, 10)}` });
      }
      return out;
    }
    const first = AN.dstr(from);
    let y = +first.slice(0, 4);
    let m = +first.slice(5, 7);
    const months = [];
    for (;;) {
      m++;
      if (m > 12) (m = 1), y++;
      const d = AN.dnum(`${y}-${String(m).padStart(2, '0')}-01`);
      if (d > to) break;
      months.push({ d, y, m });
    }
    const every = Math.max(1, Math.ceil(months.length / Math.max(2, Math.floor(width / 70))));
    months.forEach((x, i) => {
      if (i % every) return;
      out.push({ d: x.d, text: x.m === 1 || out.length === 0 ? `${MONTHS[x.m - 1]} ’${String(x.y).slice(2)}` : MONTHS[x.m - 1] });
    });
    return out;
  }

  // Draws into box, and again when its width changes
  function responsive(box, draw) {
    let last = 0;
    const run = () => {
      const w = Math.max(260, Math.round(box.clientWidth || 600));
      if (Math.abs(w - last) < 8) return;
      last = w;
      box.replaceChildren();
      draw(w);
    };
    run();
    if ('ResizeObserver' in window) new ResizeObserver(run).observe(box);
  }

  // One tooltip per chart; text only (names come from what people typed)
  function tooltip(box) {
    const tip = h('div', { class: 'chart-tip', role: 'status', hidden: true });
    box.append(tip);
    return {
      show(x, y, lines, w) {
        tip.replaceChildren(...lines.map((ln) => h('div', { class: ln.strong ? 'tip-v' : 'tip-l' }, ln.color ? h('span', { class: 'tip-key', style: `background:${ln.color}` }) : null, ln.text)));
        tip.hidden = false;
        const tw = tip.offsetWidth || 140;
        tip.style.left = Math.min(Math.max(0, x + 12), w - tw) + 'px';
        tip.style.top = Math.max(0, y - 10) + 'px';
      },
      hide() {
        tip.hidden = true;
      },
    };
  }

  /* ---------- Line chart: readings over time ----------
   * spec: { from, to, unit, band: [lo, hi] | null,
   *         series: [{ label, color, points: [{ d, v, out? }], dots: true, line: true, soft: bool }] }
   */
  CH.line = function (box, spec) {
    box.classList.add('chart');
    responsive(box, (W) => {
      const H = spec.height || 200;
      const M = { t: 12, r: 14, b: 26, l: 44 };
      const iw = W - M.l - M.r;
      const ih = H - M.t - M.b;
      const all = spec.series.flatMap((x) => x.points.map((p) => p.v)).filter(isFinite);
      let lo = Math.min(...all);
      let hi = Math.max(...all);
      if (spec.band) {
        if (spec.band[0] != null) lo = Math.min(lo, spec.band[0]);
        if (spec.band[1] != null) hi = Math.max(hi, spec.band[1]);
      }
      if (spec.zero) lo = Math.min(0, lo);
      const pad = (hi - lo) * 0.08 || 1;
      const ticks = niceTicks(lo - pad, hi + pad);
      const y0 = ticks[0];
      const y1 = ticks[ticks.length - 1];
      const x = (d) => M.l + ((d - spec.from) / Math.max(1, spec.to - spec.from)) * iw;
      const y = (v) => M.t + ih - ((v - y0) / (y1 - y0 || 1)) * ih;
      const g = s('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': spec.label || 'Chart' });

      // Typical range, then grid, then marks
      if (spec.band) {
        const top = spec.band[1] != null ? y(Math.min(spec.band[1], y1)) : M.t;
        const bot = spec.band[0] != null ? y(Math.max(spec.band[0], y0)) : M.t + ih;
        if (bot > top) g.append(s('rect', { x: M.l, y: top, width: iw, height: bot - top, fill: C.band }));
      }
      ticks.forEach((t) => {
        g.append(s('line', { x1: M.l, x2: M.l + iw, y1: y(t), y2: y(t), stroke: C.grid, 'stroke-width': 1 }));
        g.append(s('text', { x: M.l - 8, y: y(t) + 4, 'text-anchor': 'end', class: 'ax' }, tickText(t)));
      });
      timeTicks(spec.from, spec.to, iw).forEach((t) => g.append(s('text', { x: x(t.d), y: H - 6, 'text-anchor': 'middle', class: 'ax' }, t.text)));
      g.append(s('line', { x1: M.l, x2: M.l + iw, y1: M.t + ih, y2: M.t + ih, stroke: C.axis, 'stroke-width': 1 }));

      spec.series.forEach((sr) => {
        const pts = sr.points.filter((p) => isFinite(p.v) && p.d >= spec.from && p.d <= spec.to);
        if (sr.line && pts.length > 1)
          g.append(s('path', { d: pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.d).toFixed(1)},${y(p.v).toFixed(1)}`).join(''), fill: 'none', stroke: sr.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
        if (sr.dots)
          pts.forEach((p) =>
            g.append(s('circle', { cx: x(p.d), cy: y(p.v), r: pts.length > 120 ? 3 : 4, fill: p.out ? C.critical : sr.color, stroke: C.surface, 'stroke-width': 2 }))
          );
      });

      // Hover and keyboard: a crosshair snaps to the nearest day that has data
      const days = [...new Set(spec.series.flatMap((sr) => sr.points.filter((p) => p.d >= spec.from && p.d <= spec.to).map((p) => p.d)))].sort((a, b) => a - b);
      const cross = s('line', { y1: M.t, y2: M.t + ih, stroke: C.text, 'stroke-width': 1, visibility: 'hidden' });
      g.append(cross);
      const hit = s('rect', { x: M.l, y: M.t, width: iw, height: ih, fill: 'transparent', tabindex: 0, 'aria-label': 'Explore the readings with the arrow keys' });
      g.append(hit);
      box.append(g);
      const tip = tooltip(box);
      let idx = -1;
      const showAt = (i) => {
        if (!days.length) return;
        idx = Math.max(0, Math.min(days.length - 1, i));
        const d = days[idx];
        cross.setAttribute('x1', x(d));
        cross.setAttribute('x2', x(d));
        cross.setAttribute('visibility', 'visible');
        const lines = [{ text: dayLabel(d) }];
        spec.series.forEach((sr) => {
          const p = sr.points.find((q) => q.d === d);
          if (p && isFinite(p.v)) lines.push({ text: `${AN.fmt(p.v, spec.unit)}${p.out ? ' · outside typical range' : ''}  ${sr.label}`, color: sr.color, strong: !sr.soft });
        });
        tip.show(x(d), y(Math.max(...spec.series.map((sr) => (sr.points.find((q) => q.d === d) || {}).v).filter(isFinite))), lines, W);
      };
      const hide = () => {
        cross.setAttribute('visibility', 'hidden');
        tip.hide();
      };
      hit.addEventListener('pointermove', (e) => {
        const r = g.getBoundingClientRect();
        const px = e.clientX - r.left;
        let best = 0;
        days.forEach((d, i) => Math.abs(x(d) - px) < Math.abs(x(days[best]) - px) && (best = i));
        showAt(best);
      });
      hit.addEventListener('pointerleave', hide);
      hit.addEventListener('blur', hide);
      hit.addEventListener('focus', () => showAt(days.length - 1));
      hit.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowLeft') showAt(idx - 1), e.preventDefault();
        if (e.key === 'ArrowRight') showAt(idx + 1), e.preventDefault();
      });
    });
    if (spec.series.length > 1 || spec.band) box.after(legend(spec.series.map((sr) => ({ label: sr.label, color: sr.color, line: sr.line && !sr.dots })).concat(spec.band ? [{ label: 'Typical range', color: C.band, area: true }] : [])));
  };

  function legend(items) {
    return h(
      'div',
      { class: 'legend' },
      items.map((it) => h('span', { class: 'legend-item' }, h('span', { class: it.line ? 'key-line' : it.area ? 'key-area' : 'key-dot', style: `background:${it.color}` }), it.label))
    );
  }
  CH.legend = legend;

  /* ---------- Columns: how often something happened, by week or month ----------
   * spec: { from, to, bars: [{ d, end, v, label }], unit }
   */
  CH.columns = function (box, spec) {
    box.classList.add('chart');
    responsive(box, (W) => {
      const H = spec.height || 160;
      const M = { t: 12, r: 14, b: 26, l: 36 };
      const iw = W - M.l - M.r;
      const ih = H - M.t - M.b;
      const max = Math.max(1, ...spec.bars.map((b) => b.v));
      const ticks = niceTicks(0, max, 3).filter((t) => Number.isInteger(t));
      const y1 = ticks[ticks.length - 1];
      const x = (d) => M.l + ((d - spec.from) / Math.max(1, spec.to - spec.from + 1)) * iw;
      const y = (v) => M.t + ih - (v / y1) * ih;
      const g = s('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': spec.label || 'Chart' });
      ticks.forEach((t) => {
        g.append(s('line', { x1: M.l, x2: M.l + iw, y1: y(t), y2: y(t), stroke: C.grid }));
        g.append(s('text', { x: M.l - 8, y: y(t) + 4, 'text-anchor': 'end', class: 'ax' }, tickText(t)));
      });
      timeTicks(spec.from, spec.to, iw).forEach((t) => g.append(s('text', { x: x(t.d), y: H - 6, 'text-anchor': 'middle', class: 'ax' }, t.text)));
      box.append(g);
      const tip = tooltip(box);
      spec.bars.forEach((b) => {
        const bx = x(b.d) + 1;
        const bw = Math.max(2, Math.min(24, x(b.end + 1) - x(b.d) - 2));
        const top = y(b.v);
        const hgt = M.t + ih - top;
        if (b.v > 0) {
          const r = Math.min(4, bw / 2, hgt);
          g.append(s('path', { d: `M${bx},${M.t + ih}V${top + r}Q${bx},${top} ${bx + r},${top}H${bx + bw - r}Q${bx + bw},${top} ${bx + bw},${top + r}V${M.t + ih}Z`, fill: spec.color || C.series[0] }));
        }
        const hitR = s('rect', { x: bx - 2, y: M.t, width: bw + 4, height: ih, fill: 'transparent', tabindex: 0, 'aria-label': `${b.label}: ${b.v}` });
        const show = () => tip.show(bx, top, [{ text: b.label }, { text: `${b.v} ${b.v === 1 ? 'day' : 'days'}`, strong: true }], W);
        hitR.addEventListener('pointerenter', show);
        hitR.addEventListener('focus', show);
        hitR.addEventListener('pointerleave', tip.hide);
        hitR.addEventListener('blur', tip.hide);
        g.append(hitR);
      });
      g.append(s('line', { x1: M.l, x2: M.l + iw, y1: M.t + ih, y2: M.t + ih, stroke: C.axis }));
    });
  };

  /* ---------- Timeline: conditions, medicines and illnesses as bars; visits and symptoms as dots ----------
   * spec: { from, to, lanes: [{ label, color, rows: [{ label, start, end, dots: [{ d, tip }], ticks: [{ d, tip }] }] }] }
   */
  CH.timeline = function (box, spec) {
    box.classList.add('chart', 'timeline-chart');
    responsive(box, (W) => {
      const ROW = 30;
      const narrow = W < 520;
      const M = { t: 8, r: 14, b: 26, l: narrow ? 8 : 150 };
      const rows = [];
      spec.lanes.forEach((lane) => {
        rows.push({ heading: lane.label, color: lane.color });
        lane.rows.forEach((r) => rows.push({ ...r, color: lane.color }));
      });
      const rowH = (r) => (r.heading ? 26 : narrow ? ROW + 16 : ROW);
      const H = M.t + rows.reduce((t, r) => t + rowH(r), 0) + M.b;
      const iw = W - M.l - M.r;
      const x = (d) => M.l + ((Math.max(spec.from, Math.min(spec.to, d)) - spec.from) / Math.max(1, spec.to - spec.from)) * iw;
      const g = s('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Timeline' });
      const ticks = timeTicks(spec.from, spec.to, iw);
      ticks.forEach((t) => g.append(s('line', { x1: x(t.d), x2: x(t.d), y1: M.t, y2: H - M.b, stroke: C.grid })));
      ticks.forEach((t) => g.append(s('text', { x: x(t.d), y: H - 6, 'text-anchor': 'middle', class: 'ax' }, t.text)));
      box.append(g);
      const tip = tooltip(box);
      const hover = (el, cx, cy, lines) => {
        el.setAttribute('tabindex', 0);
        const show = () => tip.show(cx, cy, lines, W);
        el.addEventListener('pointerenter', show);
        el.addEventListener('focus', show);
        el.addEventListener('pointerleave', tip.hide);
        el.addEventListener('blur', tip.hide);
      };
      let top = M.t;
      rows.forEach((r) => {
        const hh = rowH(r);
        if (r.heading) {
          g.append(s('text', { x: 8, y: top + 18, class: 'lane' }, r.heading));
          top += hh;
          return;
        }
        const mid = top + (narrow ? 16 + ROW / 2 : ROW / 2);
        g.append(s('text', { x: narrow ? 8 : 12, y: narrow ? top + 13 : mid + 4, class: 'row-label' }, r.label.length > 22 && !narrow ? r.label.slice(0, 21) + '…' : r.label));
        if (r.start != null) {
          const x0 = x(r.start);
          const x1 = Math.max(x0 + 4, x(r.end == null ? spec.to : r.end));
          const bar = s('rect', { x: x0, y: mid - 6, width: x1 - x0, height: 12, rx: 4, fill: r.color });
          g.append(bar);
          hover(bar, x0, mid, [{ text: r.label }, { text: r.tip || '', strong: true }]);
        }
        (r.ticks || []).forEach((t) => {
          const tk = s('rect', { x: x(t.d) - 1.5, y: mid - 10, width: 3, height: 20, fill: C.ink });
          g.append(tk);
          hover(tk, x(t.d), mid, [{ text: dayLabel(t.d) }, { text: t.tip, strong: true }]);
        });
        (r.dots || []).forEach((dt) => {
          const c = s('circle', { cx: x(dt.d), cy: mid, r: 5, fill: r.color, stroke: C.surface, 'stroke-width': 2 });
          g.append(c);
          hover(c, x(dt.d), mid, [{ text: dayLabel(dt.d) }, { text: dt.tip, strong: true }]);
        });
        top += hh;
      });
    });
    box.after(legend(spec.lanes.map((l) => ({ label: l.label, color: l.color }))));
  };

  /* ---------- Compare: two or more groups side by side (horizontal bars with the value at the tip) ----------
   * spec: { unit, rows: [{ label, value, note }] }
   */
  CH.compare = function (box, spec) {
    box.classList.add('chart', 'compare-chart');
    const max = Math.max(...spec.rows.map((r) => r.value).filter(isFinite), 0) || 1;
    box.replaceChildren(
      ...spec.rows.map((r, i) =>
        h(
          'div',
          { class: 'cmp-row' },
          h('span', { class: 'cmp-label', text: r.label }),
          h(
            'span',
            { class: 'cmp-track' },
            // The bar shares its row with the value at its tip, so it uses the width left after the value
            h('span', { class: 'cmp-bar', style: `width:calc((100% - 96px) * ${isFinite(r.value) ? Math.max(0.01, r.value / max) : 0});background:${C.series[i === spec.rows.length - 1 ? 0 : 1]}` }),
            h('span', { class: 'cmp-value', text: spec.unit === '% of days' ? Math.round(r.value) + '%' : AN.fmt(r.value, spec.unit) })
          ),
          h('span', { class: 'cmp-note', text: r.note || '' })
        )
      )
    );
  };

  /* ---------- Scatter: one thing against another, a dot per day ----------
   * spec: { points: [[x, y, d]], xLabel, yLabel, xUnit, yUnit }
   */
  CH.scatter = function (box, spec) {
    box.classList.add('chart');
    responsive(box, (W) => {
      const H = Math.min(280, Math.round(W * 0.6));
      const M = { t: 12, r: 14, b: 40, l: 44 };
      const iw = W - M.l - M.r;
      const ih = H - M.t - M.b;
      const xs = spec.points.map((p) => p[0]);
      const ys = spec.points.map((p) => p[1]);
      const xt = niceTicks(Math.min(...xs), Math.max(...xs));
      const yt = niceTicks(Math.min(...ys), Math.max(...ys));
      const x = (v) => M.l + ((v - xt[0]) / (xt[xt.length - 1] - xt[0] || 1)) * iw;
      const y = (v) => M.t + ih - ((v - yt[0]) / (yt[yt.length - 1] - yt[0] || 1)) * ih;
      const g = s('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${spec.yLabel} against ${spec.xLabel}` });
      yt.forEach((t) => {
        g.append(s('line', { x1: M.l, x2: M.l + iw, y1: y(t), y2: y(t), stroke: C.grid }));
        g.append(s('text', { x: M.l - 8, y: y(t) + 4, 'text-anchor': 'end', class: 'ax' }, tickText(t)));
      });
      xt.forEach((t) => g.append(s('text', { x: x(t), y: M.t + ih + 16, 'text-anchor': 'middle', class: 'ax' }, tickText(t))));
      g.append(s('text', { x: M.l + iw / 2, y: H - 4, 'text-anchor': 'middle', class: 'ax-title' }, spec.xLabel));
      g.append(s('line', { x1: M.l, x2: M.l + iw, y1: M.t + ih, y2: M.t + ih, stroke: C.axis }));
      // Jitter repeated whole-number pairs (ratings) a little so stacked days stay visible
      const seen = new Map();
      box.append(g);
      const tip = tooltip(box);
      spec.points.forEach(([a, b, d]) => {
        const k = a + '|' + b;
        const n = seen.get(k) || 0;
        seen.set(k, n + 1);
        const jx = n ? Math.cos(n * 2.4) * Math.min(6, 2 + n) : 0;
        const jy = n ? Math.sin(n * 2.4) * Math.min(6, 2 + n) : 0;
        const c = s('circle', { cx: x(a) + jx, cy: y(b) + jy, r: 4, fill: C.series[0], 'fill-opacity': 0.55, stroke: C.surface, 'stroke-width': 1 });
        c.addEventListener('pointerenter', () => tip.show(x(a), y(b), [{ text: dayLabel(d) }, { text: `${spec.xLabel}: ${AN.fmt(a, spec.xUnit)}`, strong: true }, { text: `${spec.yLabel}: ${AN.fmt(b, spec.yUnit)}`, strong: true }], W));
        c.addEventListener('pointerleave', tip.hide);
        g.append(c);
      });
    });
    box.before(h('p', { class: 'chart-y', text: spec.yLabel }));
  };

  /* ---------- Table view: the same numbers without the chart ---------- */
  CH.table = function (head, rows) {
    return h(
      'details',
      { class: 'numbers' },
      h('summary', { text: 'Show the numbers' }),
      h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, head.map((t) => h('th', { text: t })))), h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c) => h('td', { text: c })))))))
    );
  };
})();
