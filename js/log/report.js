/* Health Log: report for a doctor's visit (PDF) and a spreadsheet of every entry (CSV)
 *   L.report.build(records, { days })  the jsPDF document, a summary of the chosen period
 *   L.report.csv(records)               every entry as comma-separated text
 * Uses the same jsPDF and AutoTable the Profile's PDF uses, and the same colors.
 */
(function () {
  const PHP = window.PHP;
  const L = PHP.log;
  const AN = L.an;
  const A = PHP.app;
  const { h, toast } = A;
  const C = { text: [18, 48, 90], sub: [79, 112, 155], border: [214, 222, 232], head: [241, 245, 248], bar: [18, 48, 90], onBar: [243, 245, 248], onBarSub: [184, 199, 220], line: [42, 120, 214], band: [227, 241, 248], flag: [208, 59, 59] };
  const R = (L.report = {});

  R.build = function (records, { days = 90, today } = {}) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'pt', format: 'letter' });
    const W = doc.internal.pageSize.getWidth();
    const H = doc.internal.pageSize.getHeight();
    const M = 48;
    const BOTTOM = H - 56;
    const font = (style, size, color) => {
      doc.setFont('helvetica', style);
      doc.setFontSize(size);
      doc.setTextColor(...color);
    };
    const c = AN.build(records, today);
    const to = c.tdn;
    const from = days ? to - days + 1 : Math.min(to, ...[...c.series.values()].flatMap((s) => [...s.daily.keys()]));
    const inR = (r) => {
      const d = /^\d{4}-\d{2}-\d{2}/.test(r.at || '') ? AN.dnum(r.at.slice(0, 10)) : null;
      return d != null && d >= from && d <= to;
    };
    const live = records.filter((r) => !r.deleted);
    const of = (...k) => live.filter((r) => k.includes(r.kind));

    // Title band
    doc.setFillColor(...C.bar);
    doc.rect(0, 0, W, 64, 'F');
    font('bold', 19, C.onBar);
    doc.text('Health Log Report', M, 39);
    font('normal', 9, C.onBarSub);
    doc.text('Made ' + PHP.fmtDate(c.today), W - M, 36, { align: 'right' });
    let y = 94;
    font('normal', 11, C.sub);
    doc.text(`${PHP.fmtDate(AN.dstr(from))} to ${PHP.fmtDate(c.today)}`, M, y);
    y += 26;

    const ensure = (need) => {
      if (y + need > BOTTOM) {
        doc.addPage();
        y = M;
      }
    };
    const heading = (t) => {
      ensure(60);
      font('bold', 13, C.text);
      doc.text(t.replace(/(^|[\s(\-])(\p{Ll})/gu, (m, a, b) => a + b.toUpperCase()), M, y); // every word capitalized, as on screen
      y += 8;
    };
    const table = (head, body, columnStyles = {}) => {
      if (!body.length) return;
      doc.autoTable({
        startY: y,
        margin: { left: M, right: M, top: M, bottom: H - BOTTOM },
        theme: 'plain',
        rowPageBreak: 'avoid',
        head: [head],
        body,
        columnStyles,
        styles: { font: 'helvetica', fontSize: 8.5, textColor: C.text, cellPadding: { top: 4, bottom: 4, left: 5, right: 5 }, overflow: 'linebreak', valign: 'top' },
        headStyles: { fontStyle: 'bold', fontSize: 7.5, textColor: C.sub, fillColor: C.head },
        bodyStyles: { lineColor: C.border, lineWidth: { bottom: 0.5 } },
      });
      y = doc.lastAutoTable.finalY + 22;
    };
    const f = (v, unit) => AN.fmt(v, unit === 'of 10' ? '' : unit);
    const rangeText = (rg) => (!rg ? '' : rg[0] != null && rg[1] != null ? `${rg[0]} to ${rg[1]}` : rg[0] != null ? `${rg[0]} or more` : `up to ${rg[1]}`);

    // Conditions
    const conds = of('condition').filter((r) => r.status !== 'Resolved' || inR({ at: r.end }));
    if (conds.length) {
      heading('Conditions');
      table(['Condition', 'Status', 'Since', 'Notes'], conds.map((r) => [r.name || '', r.status || '', PHP.fmtDate(r.at), r.notes || '']), { 2: { cellWidth: 80 } });
    }

    // Medications and supplements, with changes during the period
    const meds = of('med', 'supplement').filter((r) => !PHP.isFilled(r.end) || r.end >= AN.dstr(from));
    if (meds.length) {
      heading('Medications and supplements');
      table(
        ['Name', 'Dose now', 'For', 'Dates', 'Changes in this period'],
        meds.map((r) => {
          const ch = of('dose').filter((x) => x.item === r.id && inR(x)).sort((a, b) => (a.at < b.at ? -1 : 1));
          const events = [inR(r) && `Started ${PHP.fmtDate(r.at)}`, ...ch.map((x) => `${PHP.fmtDate(x.at)}: ${L.doseText(x)}${x.why ? ' (' + x.why + ')' : ''}`), PHP.isFilled(r.end) && inR({ at: r.end }) && `Stopped ${PHP.fmtDate(r.end)}${r.reason ? ' (' + r.reason + ')' : ''}`].filter(Boolean);
          return [(r.name || '') + (r.kind === 'supplement' ? ' (supplement)' : ''), L.doseText(L.currentDose(r, c.today)), r.purpose || '', [r.at ? 'since ' + PHP.fmtDate(r.at) : '', r.end ? 'until ' + PHP.fmtDate(r.end) : ''].filter(Boolean).join(', '), events.join('\n')];
        })
      );
    }

    // Readings: a summary table, then a small chart for the busiest ones
    const readings = AN.seriesList(c).filter((s) => ['vital', 'measure', 'activity'].includes(s.group));
    const rows = [];
    const charts = [];
    readings.forEach((s) => {
      const tr = AN.trend(c, s.id, from, to);
      if (!tr || !tr.n) return;
      const out = [tr.above && `${tr.above} above`, tr.below && `${tr.below} below`].filter(Boolean).join(', ');
      rows.push([s.label, String(tr.readings), f(tr.mean, s.unit), f(tr.min, s.unit), f(tr.max, s.unit), `${f(tr.last, s.unit)} (${PHP.fmtDate(tr.lastDay)})`, out || (tr.range ? 'none' : '')]);
      if (tr.n >= 5 && charts.length < 4 && s.id !== 'm:bp2') charts.push({ s, tr });
    });
    if (rows.length) {
      heading('Vitals, measurements and activity');
      table(['Measure', 'Readings', 'Average', 'Lowest', 'Highest', 'Latest', 'Outside typical range'], rows, { 0: { cellWidth: 120 } });
      charts.forEach(({ s, tr }) => {
        ensure(110);
        font('bold', 9, C.text);
        doc.text(s.id === 'm:bp' ? 'Blood pressure, top number' : s.label, M, y);
        font('normal', 8, C.sub);
        doc.text(s.unit || '', W - M, y, { align: 'right' });
        miniChart(doc, M, y + 6, W - 2 * M, 70, from, to, tr);
        y += 100;
      });
    }

    // Labs in the period, newest first
    const labs = of('lab').filter(inR).sort((a, b) => (a.at < b.at ? 1 : -1));
    if (labs.length) {
      heading('Lab results');
      table(
        ['Test', 'Date', 'Result', 'Normal range', ''],
        labs.map((r) => {
          const rg = L.rangeFor(r);
          const v = parseFloat(r.value);
          const flag = rg && isFinite(v) ? (rg[1] != null && v > rg[1] ? 'High' : rg[0] != null && v < rg[0] ? 'Low' : '') : '';
          return [L.metricLabel(r), PHP.fmtDate(r.at), L.readingText(r) || r.textResult || '', rangeText(rg), flag];
        })
      );
    }

    // Symptoms
    const sym = AN.seriesList(c, { groups: ['symptom'], type: 'bin' })
      .map((s) => {
        const tr = AN.trend(c, s.id, from, to);
        const sev = AN.trend(c, 'sx:' + s.id.slice(3), from, to);
        return tr && tr.n ? [s.label, `${tr.n} of ${tr.trackedDays}`, sev && sev.n ? f(sev.mean) : '', sev && sev.n ? f(sev.max) : '', PHP.fmtDate(tr.last)] : null;
      })
      .filter(Boolean);
    if (sym.length) {
      heading('Symptoms');
      table(['Symptom', 'Days (of days with entries)', 'Average severity (0–10)', 'Worst', 'Last'], sym);
    }

    // Daily check-in
    const chk = L.CHECKIN.map((q) => {
      const tr = AN.trend(c, 'c:' + q.k, from, to);
      return tr && tr.n ? [q.label, String(tr.n), f(tr.mean, q.unit || ''), f(tr.min, q.unit || ''), f(tr.max, q.unit || '')] : null;
    }).filter(Boolean);
    if (chk.length) {
      heading('Daily check-in');
      table(['Question', 'Days answered', 'Average', 'Lowest', 'Highest'], chk);
    }

    // Custom trackers
    const trk = AN.seriesList(c, { groups: ['tracker'] })
      .map((s) => {
        const tr = AN.trend(c, s.id, from, to);
        if (!tr || !tr.n) return null;
        return tr.type === 'bin' ? [s.label, `Yes on ${tr.n} of ${tr.trackedDays} days`] : [s.label, `Average ${f(tr.mean, s.unit)} over ${tr.n} days (lowest ${f(tr.min)}, highest ${f(tr.max)})`];
      })
      .filter(Boolean);
    if (trk.length) {
      heading('Trackers');
      table(['Tracker', 'In this period'], trk, { 0: { cellWidth: 140 } });
    }

    // Visits, procedures and illnesses
    const visits = of('appointment', 'procedure', 'illness')
      .filter(inR)
      .sort((a, b) => (a.at < b.at ? 1 : -1));
    if (visits.length) {
      heading('Visits, procedures and illnesses');
      table(
        ['Date', 'What', 'Details'],
        visits.map((r) => {
          const K = L.kind(r.kind);
          const outcomes = r.kind === 'appointment' ? K.fields.find((x) => x.k === 'outcomes').items.filter((it) => r[it.k]).map((it) => it.label + (r[it.k + 'Note'] ? ` (${r[it.k + 'Note']})` : '')) : [];
          return [PHP.fmtDate(L.dayOf(r)), `${L.kindLabel(r)}: ${K.title(r)}`, [r.reason, r.result, r.kind === 'illness' && K.sub(r), outcomes.join(', '), r.notes].filter(Boolean).join('\n')];
        }),
        { 0: { cellWidth: 80 } }
      );
    }

    // Patterns found
    const disc = AN.discover(c);
    if (disc.findings.length) {
      heading('Patterns found in the log');
      table(['', 'Pattern'], disc.findings.slice(0, 6).map((x) => [x.strength.replace(' pattern', ''), x.sentence]), { 0: { cellWidth: 60 } });
      ensure(30);
      font('italic', 8, C.sub);
      doc.text(doc.splitTextToSize(AN.CAVEAT, W - 2 * M), M, y - 10);
      y += 14;
    }

    // Notes
    const notes = of('note').filter(inR).sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 15);
    if (notes.length) {
      heading('Notes');
      table(['Date', 'Note'], notes.map((r) => [PHP.fmtDate(L.dayOf(r)), r.text || '']), { 0: { cellWidth: 80 } });
    }

    if (y < 140) {
      font('normal', 11, C.sub);
      doc.text('Nothing was logged in this period.', M, y);
    }

    const n = doc.getNumberOfPages();
    for (let i = 1; i <= n; i++) {
      doc.setPage(i);
      font('normal', 8, C.sub);
      doc.text('Health Log report', M, H - 28);
      if (n > 1) doc.text(`Page ${i} of ${n}`, W - M, H - 28, { align: 'right' });
    }
    return doc;
  };

  // A compact line chart: daily values as a thin line with dots, the typical range as a band
  function miniChart(doc, x, y, w, hgt, from, to, tr) {
    const vals = tr.points.map((p) => p.v);
    let lo = Math.min(...vals);
    let hi = Math.max(...vals);
    if (tr.range) {
      if (tr.range[0] != null) lo = Math.min(lo, tr.range[0]);
      if (tr.range[1] != null) hi = Math.max(hi, tr.range[1]);
    }
    const pad = (hi - lo) * 0.1 || 1;
    lo -= pad;
    hi += pad;
    const L0 = 34;
    const px = (d) => x + L0 + ((d - from) / Math.max(1, to - from)) * (w - L0);
    const py = (v) => y + hgt - ((v - lo) / (hi - lo)) * hgt;
    if (tr.range) {
      const top = tr.range[1] != null ? py(tr.range[1]) : y;
      const bot = tr.range[0] != null ? py(tr.range[0]) : y + hgt;
      doc.setFillColor(...C.band);
      doc.rect(x + L0, top, w - L0, bot - top, 'F');
    }
    doc.setDrawColor(...C.border);
    doc.setLineWidth(0.5);
    doc.line(x + L0, y + hgt, x + w, y + hgt);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...C.sub);
    doc.text(AN.fmt(hi - pad), x + L0 - 4, y + 6, { align: 'right' });
    doc.text(AN.fmt(lo + pad), x + L0 - 4, y + hgt, { align: 'right' });
    doc.text(PHP.fmtDate(AN.dstr(from)), x + L0, y + hgt + 10);
    doc.text(PHP.fmtDate(AN.dstr(to)), x + w, y + hgt + 10, { align: 'right' });
    const line = tr.points.length >= 10 ? tr.rolling : tr.points;
    doc.setDrawColor(...C.line);
    doc.setLineWidth(1.2);
    for (let i = 1; i < line.length; i++) doc.line(px(line[i - 1].d), py(line[i - 1].v), px(line[i].d), py(line[i].v));
    tr.points.forEach((p) => {
      const out = tr.range && ((tr.range[1] != null && p.v > tr.range[1]) || (tr.range[0] != null && p.v < tr.range[0]));
      doc.setFillColor(...(out ? C.flag : C.line));
      doc.circle(px(p.d), py(p.v), 1.4, 'F');
    });
  }

  // Every entry as a spreadsheet row
  R.csv = function (records) {
    const esc = (v) => {
      const s = String(v == null ? '' : v);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const rows = [['Date', 'Time', 'Type', 'What', 'Value', 'Second value', 'Unit', 'Severity or rating', 'Details', 'Notes']];
    records
      .filter((r) => !r.deleted)
      .sort((a, b) => (String(a.at || '') < String(b.at || '') ? 1 : -1))
      .forEach((r) => {
        const K = L.kind(r.kind);
        if (!K) return;
        const [d, t] = String(r.at || '').split('T');
        if (r.kind === 'checkin') {
          L.CHECKIN.forEach((q) => PHP.isFilled(r[q.k]) && rows.push([d, '', K.label, q.label, r[q.k], '', q.unit || (q.max ? 'of 10' : ''), '', q.k === 'pain' ? r.painWhere || '' : '', '']));
          if (PHP.isFilled(r.notes)) rows.push([d, '', K.label, 'Notes', '', '', '', '', '', r.notes]);
          return;
        }
        const unit = r.kind === 'measure' ? (r.metric === 'Other' ? r.unitOther : r.unit || ((L.metric(r.metric) || {}).units || [''])[0]) : r.kind === 'lab' ? r.unit : r.kind === 'track' ? (L.get(r.item) || {}).unit : '';
        rows.push([d || '', r.atPart || t || '', L.kindLabel(r), K.title(r), r.value || '', r.value2 || '', unit || '', r.severity || '', K.sub(r), r.notes || r.text || '']);
      });
    return rows.map((r) => r.map(esc).join(',')).join('\r\n');
  };

  /* ---------- The Report dialog ---------- */
  let days = 90;
  R.open = function () {
    let d = document.getElementById('logReportDialog');
    if (!d) {
      d = h('dialog', { class: 'panel', id: 'logReportDialog', 'aria-labelledby': 'logReportTitle' });
      document.body.append(d);
    }
    const opts = [
      [30, 'Last 30 days'],
      [90, 'Last 3 months'],
      [180, 'Last 6 months'],
      [365, 'Last year'],
    ];
    const group = h(
      'div',
      { class: 'pdf-presets', role: 'radiogroup', 'aria-label': 'Period' },
      opts.map(([v, t]) =>
        h('button', {
          type: 'button',
          role: 'radio',
          class: 'preset',
          'aria-checked': String(v === days),
          text: t,
          onclick: (e) => {
            days = v;
            group.querySelectorAll('.preset').forEach((b) => b.setAttribute('aria-checked', String(b === e.currentTarget)));
          },
        })
      )
    );
    const save = () => {
      d.close();
      R.build(L.all(), { days }).save(`health-log-report-${PHP.todayISO()}.pdf`);
      toast('Report saved.');
    };
    const csv = () => {
      d.close();
      A.download(new Blob([R.csv(L.all())], { type: 'text/csv' }), `health-log-${PHP.todayISO()}.csv`);
      toast('Spreadsheet saved.');
    };
    d.replaceChildren(
      h(
        'div',
        { class: 'dialog-body' },
        h('div', { class: 'panel-head' }, h('h2', { id: 'logReportTitle', text: 'Report' }), h('button', { type: 'button', class: 'btn ghost', text: 'Close', onclick: () => d.close() })),
        h('p', { class: 'sub', text: 'A summary to bring to an appointment: medications and changes, readings with charts, labs, symptoms, visits and patterns found.' }),
        h('p', { class: 'pdf-row-label', text: 'Period' }),
        group,
        h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'btn ghost', text: 'Download spreadsheet (CSV)', onclick: csv }), h('span', { class: 'spacer' }), h('button', { type: 'button', class: 'btn primary', text: 'Save PDF', onclick: save }))
      )
    );
    d.showModal();
  };
})();
