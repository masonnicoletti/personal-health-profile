/* Health Log: screens
 * Tabs: Log (a sidebar: Daily, Appointments, Lab results, Conditions and symptoms, Procedures, Notes), History, Things I track, Trends, Timeline, Insights. Entries open in a dialog built from
 * js/log/schema.js with the Profile's field builder (A.fieldGrid), so the two look and behave alike.
 * Plain wording, large tap targets, no icons (the app's design conventions).
 */
(function () {
  const PHP = window.PHP;
  const L = PHP.log;
  const A = PHP.app;
  const AN = L.an;
  const CH = L.chart;
  const { h, btn, toast, $, getMeta, setMeta, plural } = A;

  const TABS = [
    ['today', 'Log'],
    ['history', 'History'],
    ['tracking', 'Things I track'],
    ['trends', 'Trends'],
    ['timeline', 'Timeline'],
    ['insights', 'Insights'],
  ];
  // The simple view (the default) keeps three tabs; the rest sit under More
  const SIMPLE = ['today', 'trends', 'insights', 'more'];
  const UNDER_MORE = ['history', 'tracking', 'timeline'];
  const visibleTabs = () => (L.prefs().simple ? SIMPLE.map((id) => TABS.find((t) => t[0] === id) || ['more', 'More']) : TABS);
  const RANGES = [
    [30, '30 days'],
    [90, '90 days'],
    [365, '1 year'],
    [0, 'All'],
  ];
  let tab = TABS.some(([id]) => id === getMeta().logTab) || getMeta().logTab === 'more' ? getMeta().logTab : 'today';
  let rangeDays = [30, 90, 365, 0].includes(getMeta().logRange) ? getMeta().logRange : 90;
  // The Log tab's sidebar: one page of daily logging, then a page for each kind of event
  const PAGES = [
    ['daily', 'Daily'],
    ['appointments', 'Appointments'],
    ['procedures', 'Procedures'],
    ['health', 'Conditions'],
    ['labs', 'Lab results'],
    ['notes', 'Notes'],
  ];
  let page = PAGES.some(([id]) => id === getMeta().logPage) ? getMeta().logPage : 'daily';
  const pageMore = {}; // how many entries each page shows; on screen only
  let started = false;
  const checkin = { day: '', open: false, step: 0 };
  const activity = { day: '', open: false, step: 0 }; // the Activity card on Daily, the same way
  const revealed = new Set(); // which reading cards (Vitals, Body measurements) are open; on screen only // Today's check-in: open or closed, and which question; on screen only
  let quiet = false; // set while this screen saves its own typing, so it isn't redrawn under the cursor
  let ctxCache = null;
  const ctx = () => ctxCache || (ctxCache = AN.build(L.all()));

  const pad = (n) => String(n).padStart(2, '0');
  const nowAt = () => {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  const sortKey = (r) => String(r.at || '');
  const EVENT_KINDS = L.KINDS.filter((k) => !k.track).map((k) => k.id);
  const TRACK_KINDS = L.KINDS.filter((k) => k.track).map((k) => k.id);

  /* ---------- Start ---------- */
  L.start = async function () {
    if (!started) {
      started = true;
      await L.open();
      $('#logHomeBtn').addEventListener('click', A.goHome);
      $('#logSettingsBtn').addEventListener('click', openSettings);
      $('#logReportBtn').addEventListener('click', () => L.report.open());
      L.onChange(() => {
        ctxCache = null;
        if (!quiet) render();
      });
      if (L.sync) L.sync.onStatus(status);
    }
    ctxCache = null;
    // With accounts on, the log opens only once this device is unlocked for a signed-in account
    if (cloudOn()) return L.account.ensure(render);
    render();
  };
  const cloudOn = () => L.cloudOn && L.cloudOn();
  const locked = () => cloudOn() && !L.account.isUnlocked();
  function status() {
    if (locked()) return;
    $('#logStatus').textContent = L.memoryOnly() ? 'Not saving' : cloudOn() ? L.sync.text() || 'Saved on this device' : 'Saved on this device';
  }

  function setTab(id) {
    tab = id;
    setMeta({ logTab: id });
    render();
    window.scrollTo({ top: 0 });
  }

  function render() {
    if (locked()) return;
    status();
    const main = $('#logMain');
    main.replaceChildren();
    // First time: what would you like to keep track of?
    const prefs = L.prefs();
    $('#logTabs').hidden = !prefs.setupDone;
    if (!prefs.setupDone) return setup(main);
    const tabs = visibleTabs();
    if (!tabs.some(([id]) => id === tab) && !(prefs.simple && UNDER_MORE.includes(tab))) tab = 'today';
    const shown = prefs.simple && UNDER_MORE.includes(tab) ? 'more' : tab;
    $('#logTabs').replaceChildren(
      ...tabs.map(([id, label]) => h('button', { type: 'button', role: 'tab', class: 'log-tab', id: 'logtab-' + id, 'aria-controls': 'logMain', 'aria-selected': String(id === shown), text: label, onclick: () => setTab(id) }))
    );
    // On a phone the tabs scroll sideways: keep the chosen one in view
    const b = $('#logtab-' + shown);
    if (b && b.scrollIntoView) b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    main.classList.toggle('with-nav', tab === 'today');
    ({ today, history, tracking, trends, timeline, insights, more })[tab](main);
  }
  L.render = render;

  /* ---------- Small pieces ---------- */
  const card = (title, ...kids) => h('section', { class: 'card log-card' }, title && h('h2', { text: title }), ...kids);
  const empty = (title, text) => h('div', { class: 'log-empty' }, h('b', { text: title }), h('p', { text: text }));
  const notice = (title, text, actions) => h('div', { class: 'notice' }, h('div', { class: 'notice-txt' }, h('b', { text: title }), h('p', { text: text })), actions && h('div', { class: 'notice-actions' }, actions));

  function row(r, { showKind, extra } = {}) {
    const K = L.kind(r.kind);
    return h(
      'div',
      { class: 'log-row' },
      h(
        'button',
        { type: 'button', class: 'log-row-main', onclick: () => openEditor(r) },
        h('span', { class: 't', text: K.title(r) }),
        h('span', { class: 's', text: [showKind && L.kindLabel(r), K.sub(r)].filter(Boolean).join(' · ') })
      ),
      extra && h('span', { class: 'log-row-actions' }, extra)
    );
  }

  // A single-choice row of buttons (time range, etc.)
  function choiceRow(label, options, value, onPick) {
    return h(
      'div',
      { class: 'log-filters', role: 'radiogroup', 'aria-label': label },
      options.map(([v, text]) =>
        h('button', { type: 'button', role: 'radio', class: 'preset', 'aria-checked': String(v === value), text, onclick: () => onPick(v) })
      )
    );
  }
  const rangeRow = () =>
    choiceRow('Time range', RANGES, rangeDays, (v) => {
      rangeDays = v;
      setMeta({ logRange: v });
      render();
    });
  function bounds(c) {
    const to = c.tdn;
    if (rangeDays) return [to - rangeDays + 1, to];
    let first = to - 30;
    c.series.forEach((s) => s.daily.forEach((_, d) => (first = Math.min(first, d))));
    c.items.forEach((it) => /^\d{4}-\d{2}-\d{2}/.test(it.at || '') && (first = Math.min(first, AN.dnum(it.at))));
    return [first, to];
  }

  function select(label, options, value, onChange, cls = 'f') {
    const id = 'ls' + A.nextId();
    const sel = h('select', { id }, options.map(([v, t]) => h('option', { value: v, text: t })));
    sel.value = String(value);
    sel.addEventListener('change', () => onChange(sel.value));
    return h('div', { class: cls }, h('label', { for: id, text: label }), sel);
  }

  /* ---------- Entry dialog ---------- */
  let dlg;
  function dialog() {
    if (!dlg) {
      dlg = h('dialog', { class: 'panel log-dialog', 'aria-labelledby': 'logDlgTitle' });
      document.body.append(dlg);
    }
    return dlg;
  }
  const deps = (id) => L.all().filter((r) => r.item === id);

  function openEditor(rec) {
    const isNew = !rec.id || !L.get(rec.id);
    const obj = JSON.parse(JSON.stringify(rec));
    const K = L.kind(obj.kind);
    const atField = K.fields.find((f) => f.k === 'at');
    // A new entry starts with Today ticked (the whole day), or for appointments on a date and exact time
    if (isNew && atField && !K.track && !obj.at) {
      const start = atField.start === 'other' ? 'other' : 'day';
      obj.at = start === 'day' ? PHP.todayISO() : nowAt();
      obj._when = start;
    }
    if (obj.kind === 'measure' && !obj.unit && L.metric(obj.metric)) obj.unit = L.metric(obj.metric).units[0];
    if (obj.kind === 'measure' && !obj._group) obj._group = L.readingGroup(obj) || 'any';
    const d = dialog();
    const body = h('div');
    const sig = () => K.fields.filter((f) => f.redraw).map((f) => obj[f.k] || '').join('|');
    let last = sig();
    const draw = () => body.replaceChildren(A.fieldGrid(K.fields, obj, changed, K.autofill));
    function changed() {
      const now = sig();
      if (now === last) return;
      last = now;
      // A different measurement brings its own units
      if (obj.kind === 'measure') obj.unit = (L.metric(obj.metric) || { units: [''] }).units[0];
      if (obj.kind === 'track') delete obj.value;
      draw();
    }
    draw();
    const name = L.kindLabel(obj);
    const title = isNew ? name : 'Edit ' + name.charAt(0).toLowerCase() + name.slice(1);
    const save = async () => {
      // A name typed under Other (conditions and medications from the Profile) is kept as the name
      K.fields.filter((f) => f.linked && obj[f.k] === 'Other').forEach((f) => {
        obj[f.k] = String(obj[f.k + 'Other'] || '').trim();
        delete obj[f.k + 'Other'];
      });
      const filled = K.fields.some((f) => f.k !== 'at' && f.k !== 'item' && f.k !== 'metric' && PHP.fieldFilled(f, obj));
      if (!filled || (K.track && !PHP.isFilled(obj.name))) {
        d.querySelector('.log-dlg-msg').textContent = K.track ? 'Add a name first.' : 'Fill in at least one box first.';
        return;
      }
      if ((obj.kind === 'dose' || obj.kind === 'track') && !obj.item) {
        d.querySelector('.log-dlg-msg').textContent = 'Choose which one first.';
        return;
      }
      // A provider typed under Other is kept as the name, so it is offered next time
      if (obj.kind === 'appointment' && obj.provider === 'Other') {
        obj.provider = String(obj.providerOther || '').trim();
        delete obj.providerOther;
      }
      d.close();
      await L.save(obj);
      toast(isNew ? 'Added.' : 'Saved.', () => L.undo());
    };
    const del = async () => {
      const kids = deps(obj.id);
      const what = K.title(obj);
      const ok = await A.askConfirm(
        `Delete ${what}?`,
        kids.length ? `Its ${kids.length} ${plural('entry', kids.length)} (dose changes or tracker values) will be deleted too.` : 'This entry will be deleted.',
        'Delete',
        true
      );
      if (!ok) return;
      d.close();
      await L.remove([obj.id, ...kids.map((k) => k.id)]);
      toast('Deleted.', () => L.undo());
    };
    d.replaceChildren(
      h(
        'form',
        { method: 'dialog', class: 'dialog-body', onsubmit: (e) => (e.preventDefault(), save()) },
        h('div', { class: 'panel-head' }, h('h2', { id: 'logDlgTitle', text: title }), h('button', { value: 'cancel', class: 'btn ghost', formnovalidate: true, text: 'Cancel', onclick: (e) => (e.preventDefault(), d.close()) })),
        body,
        h('p', { class: 'log-dlg-msg', role: 'alert' }),
        h(
          'div',
          { class: 'dialog-actions' },
          !isNew && h('button', { type: 'button', class: 'link danger', text: 'Delete', onclick: del }),
          h('span', { class: 'spacer' }),
          h('button', { type: 'submit', class: 'btn primary', text: 'Save' })
        )
      )
    );
    d.showModal();
    const first = body.querySelector('input:not([type=date]):not([type=time]), select, textarea');
    if (first && isNew) first.focus();
  }
  L.openEditor = openEditor;

  // What to log: everything, grouped
  function openPicker() {
    const d = dialog();
    const hasMeds = L.byKind('med', 'supplement').length > 0;
    const hasTrackers = L.byKind('tracker').length > 0;
    const pick = (kind) => () => {
      d.close();
      if (kind === 'dose') return openEditor({ kind: 'dose', at: PHP.todayISO() });
      openEditor({ kind });
    };
    const opt = (K) => {
      if (K.id === 'measure')
        return L.READING_GROUPS.map((g) =>
          h('button', { type: 'button', class: 'setting', onclick: () => (d.close(), openEditor({ kind: 'measure', _group: g.id })) }, h('b', { text: g.label }), h('span', { text: g.blurb }))
        );
      const off = (K.id === 'dose' && !hasMeds) || (K.id === 'track' && !hasTrackers);
      return h(
        'button',
        { type: 'button', class: 'setting', disabled: off, onclick: pick(K.id) },
        h('b', { text: K.label }),
        h('span', { text: off ? (K.id === 'dose' ? 'Add a medication or supplement first.' : 'Add a custom tracker first.') : K.blurb })
      );
    };
    d.replaceChildren(
      h(
        'div',
        { class: 'dialog-body' },
        h('div', { class: 'panel-head' }, h('h2', { id: 'logDlgTitle', text: 'Log something' }), h('button', { type: 'button', class: 'btn ghost', text: 'Close', onclick: () => d.close() })),
        h('p', { class: 'log-group-label', text: 'Something that happened' }),
        h('div', { class: 'settings-list picker' }, L.KINDS.filter((k) => !k.track).flatMap(opt)),
        h('p', { class: 'log-group-label', text: 'Something to keep track of' }),
        h('div', { class: 'settings-list picker' }, L.KINDS.filter((k) => k.track).map(opt))
      )
    );
    d.showModal();
  }
  L.openPicker = openPicker;

  /* ---------- Log tab: a sidebar of pages ---------- */
  function setPage(id) {
    page = id;
    setMeta({ logPage: id });
    render();
    window.scrollTo({ top: 0 });
  }
  const PAGE_KINDS = { appointments: ['appointment'], labs: ['lab'], health: ['condition', 'illness', 'symptom'], procedures: ['procedure'], notes: ['note'] };
  function today(main) {
    const pane = h('div', { class: 'log-page' });
    const nav = h(
      'nav',
      { class: 'log-side', 'aria-label': 'Log' },
      h(
        'ul',
        {},
        PAGES.map(([id, label]) => {
          const n = PAGE_KINDS[id] ? L.byKind(...PAGE_KINDS[id]).length : 0;
          return h(
            'li',
            {},
            h('button', { type: 'button', class: 'nav-link' + (id === page ? ' active' : ''), 'data-page': id, 'aria-current': id === page ? 'page' : null, onclick: () => setPage(id) }, h('span', { text: label }), n ? h('span', { class: 'count', text: String(n) }) : null)
          );
        })
      )
    );
    main.append(h('div', { class: 'log-layout' }, nav, pane));
    ({ daily, appointments, labs, health, procedures, notes })[page](pane);
    // On a phone the pages scroll sideways: keep the chosen one in view
    const cur = nav.querySelector('.active');
    if (cur && cur.scrollIntoView && window.innerWidth <= 960) cur.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  // A page's head: its title and its add buttons
  const pageHead = (title, adds) =>
    card(null, h('div', { class: 'log-card-head' }, h('h2', { text: title }), h('div', { class: 'log-adds' }, adds.map(([label, tpl], i) => btn(i ? 'ghost' : 'primary', label, () => openEditor({ ...tpl }))))));
  // A list of entries, newest first, with dates as headings and "Show more" for long ones
  function entryList(key, recs, { days = true } = {}) {
    const limit = pageMore[key] || 30;
    const out = [];
    let lastDay = null;
    recs.slice(0, limit).forEach((r) => {
      const d = L.dayOf(r);
      if (days && d !== lastDay) out.push(h('h3', { class: 'log-day', text: d ? PHP.fmtDate(d) : 'No date' }));
      lastDay = d;
      out.push(row(r));
    });
    if (recs.length > limit)
      out.push(
        btn('ghost', `Show more (${recs.length - limit} left)`, () => {
          pageMore[key] = limit + 100;
          render();
        })
      );
    return h('div', { class: 'log-list' }, out);
  }
  const newest = (kinds) => L.byKind(...kinds).sort((a, b) => (sortKey(a) < sortKey(b) ? 1 : -1));

  function appointments(main) {
    const day = PHP.todayISO();
    main.append(pageHead('Appointments', [['+ Add appointment', { kind: 'appointment' }]]));
    const all = newest(['appointment']);
    const soon = all.filter((r) => L.dayOf(r) > day).reverse();
    const past = all.filter((r) => !(L.dayOf(r) > day));
    if (!all.length) return main.append(card(null, empty('No appointments yet', 'Who you saw, why, and what came of it.')));
    if (soon.length) main.append(card('Coming up', entryList('apptSoon', soon)));
    if (past.length) main.append(card('Past', entryList('apptPast', past)));
  }
  function labs(main) {
    main.append(pageHead('Lab results', [['+ Add lab result', { kind: 'lab' }]]));
    const all = newest(['lab']);
    main.append(card(null, all.length ? entryList('labs', all) : empty('No lab results yet', 'Blood work and other tests, with their normal ranges.')));
  }
  function health(main) {
    main.append(
      pageHead('Conditions', [
        ['+ Symptom', { kind: 'symptom' }],
        ['+ Illness', { kind: 'illness' }],
        ['+ Condition', { kind: 'condition' }],
      ])
    );
    const K = L.kind('condition');
    const conds = L.byKind('condition').sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    const cur = conds.filter(K.current);
    const past = conds.filter((r) => !K.current(r));
    main.append(
      card(
        'Diagnoses',
        cur.length ? h('div', { class: 'log-list' }, cur.map((r) => row(r))) : !past.length ? empty('None yet', 'Diagnoses you live with, such as diabetes or arthritis.') : null,
        past.length ? h('details', { class: 'log-past' }, h('summary', { text: `Past (${past.length})` }), h('div', { class: 'log-list' }, past.map((r) => row(r)))) : null
      )
    );
    const ill = newest(['illness']);
    main.append(card('Illnesses', ill.length ? entryList('illness', ill, { days: false }) : empty('None yet', 'A cold, flu, infection or flare-up.')));
    const sym = newest(['symptom']);
    main.append(card('Symptoms', sym.length ? entryList('symptom', sym) : empty('None yet', 'Headaches, dizziness, pain, fatigue.')));
  }
  function procedures(main) {
    main.append(pageHead('Procedures', [['+ Add procedure', { kind: 'procedure' }]]));
    const all = newest(['procedure']);
    main.append(card(null, all.length ? entryList('procedures', all, { days: false }) : empty('No procedures yet', 'Surgery, scans, injections and tests.')));
  }
  function notes(main) {
    main.append(pageHead('Notes', [['+ Add note', { kind: 'note' }]]));
    const all = newest(['note']);
    main.append(card(null, all.length ? entryList('notes', all) : empty('No notes yet', 'Anything else worth remembering.')));
  }

  // Vitals and Body measurements on Daily: closed until tapped, then a row per measure with today's reading
  function readingCard(g, day) {
    const todays = L.byKind('measure').filter((r) => L.dayOf(r) === day);
    const open = revealed.has(g.id);
    const metrics = L.METRICS.filter((m) => m.group === g.id && !m.retired);
    const n = todays.filter((r) => metrics.some((m) => m.k === r.metric)).length;
    const box = h('section', { class: 'card log-card reveal' + (open ? ' open' : ''), id: 'logReadings-' + g.id });
    const head = h(
      'button',
      {
        type: 'button',
        class: 'reveal-head',
        'aria-expanded': String(open),
        onclick: () => {
          if (revealed.has(g.id)) revealed.delete(g.id);
          else revealed.add(g.id);
          box.replaceWith(readingCard(g, day));
          const again = document.getElementById('logReadings-' + g.id);
          again && again.querySelector('.reveal-head').focus();
        },
      },
      h('h2', { text: g.label }),
      h('span', { class: 'sub', text: n ? `${n} today` : '' })
    );
    const rows = metrics.map((m) => {
      const mine = todays.filter((r) => r.metric === m.k).sort((x, y) => (sortKey(x) < sortKey(y) ? -1 : 1));
      const last = mine[mine.length - 1];
      return h(
        'button',
        { type: 'button', class: 'reading-row' + (last ? ' done' : ''), onclick: () => openEditor({ kind: 'measure', metric: m.k, unit: m.units[0], _group: g.id }) },
        h('b', { text: m.label }),
        last ? h('span', { text: L.readingText(last) + (mine.length > 1 ? ` (${mine.length} today)` : '') }) : null
      );
    });
    box.append(head);
    if (open) box.append(h('div', { class: 'reading-list' }, rows));
    return box;
  }

  // Activity on Daily: a closed card with one button; opened, steps then exercise, each a meter, saved as you go
  function activityCard(day) {
    const steps = L.METRICS.find((m) => m.k === 'steps');
    const ex = L.METRICS.find((m) => m.k === 'exercise');
    const todays = L.byKind('measure').filter((r) => L.dayOf(r) === day);
    const copy = (r) => JSON.parse(JSON.stringify(r));
    const fresh = () => ({ kind: 'measure', metric: 'exercise', unit: 'min', at: day });
    const stepsRec = copy(todays.find((r) => r.metric === 'steps') || { kind: 'measure', metric: 'steps', unit: 'steps', at: day });
    const exRecs = todays.filter((r) => r.metric === 'exercise').sort((x, y) => (x.createdAt < y.createdAt ? -1 : 1)).map(copy);
    if (!exRecs.length) exRecs.push(fresh());
    const gone = []; // exercises removed while open
    if (activity.day !== day) Object.assign(activity, { day, open: false, step: 0 });
    const num = (v) => Number(v).toLocaleString('en-US');
    const stepsField = { k: 'value', label: 'Steps', type: 'slider', w: 'full', max: steps.meter.max, step: steps.meter.step, tickEvery: steps.meter.tickEvery, fmt: num, tickFmt: (v) => (v ? v / 1000 + 'k' : '0') };
    const exFields = [
      { k: 'value', label: 'Minutes', type: 'slider', w: 'twothird', max: ex.meter.max, step: ex.meter.step, tickEvery: ex.meter.tickEvery, unit: 'min' },
      { k: 'workout', label: 'Workout', type: 'select', w: 'third', opts: L.WORKOUTS },
    ];
    const filled = (r) => PHP.isFilled(r.value) || PHP.isFilled(r.workout);
    let timer;
    const status = h('span', { class: 'sub log-saved', 'aria-live': 'polite' });
    const store = async () => {
      clearTimeout(timer);
      quiet = true;
      try {
        const jobs = [];
        for (const r of [stepsRec, ...exRecs]) {
          if (filled(r)) jobs.push(L.save(r, { undoable: false }).then((saved) => saved && (r.id = saved.id)));
          else if (r.id && L.get(r.id)) jobs.push(L.remove([r.id]).then(() => delete r.id));
        }
        const ids = gone.splice(0).filter((id) => L.get(id));
        if (ids.length) jobs.push(L.remove(ids));
        const p = Promise.all(jobs);
        quiet = false;
        await p;
      } finally {
        quiet = false;
      }
      status.textContent = 'Saved';
    };
    const changed = () => {
      status.textContent = '';
      clearTimeout(timer);
      timer = setTimeout(store, 500);
    };
    const box = h('section', { class: 'card log-card checkin activity', id: 'logActivity' });
    const pills = () => {
      const out = [];
      if (PHP.isFilled(stepsRec.value)) out.push(`${num(stepsRec.value)} steps`);
      exRecs.filter(filled).forEach((r) => out.push([PHP.ov(r, 'workout') || 'Exercise', PHP.isFilled(r.value) ? r.value + ' min' : ''].filter(Boolean).join(' ')));
      return out;
    };
    const STEPS = 2;
    const draw = (opts = {}) => {
      const head = h('div', { class: 'log-card-head' }, h('h2', { text: 'Activity' }), status);
      box.classList.toggle('open', activity.open);
      if (!activity.open) {
        const done = pills();
        box.classList.toggle('done', done.length > 0);
        box.replaceChildren(
          head,
          ...(done.length ? [h('div', { class: 'checkin-sum' }, done.map((t) => h('span', { class: 'checkin-pill', text: t })))] : []),
          btn(done.length ? 'ghost' : 'primary big', done.length ? 'Edit activity' : 'Log activity', () => {
            activity.open = true;
            activity.step = 0;
            draw({ dir: 1 });
            box.querySelector('input, select')?.focus({ preventScroll: true });
          })
        );
        return;
      }
      const i = Math.min(activity.step, STEPS - 1);
      const last = i === STEPS - 1;
      const go = (d) => {
        activity.step = i + d;
        draw({ dir: d });
        box.querySelector('input, select')?.focus({ preventScroll: true });
      };
      const next = btn('primary', '', () => {
        if (!last) return go(1);
        store();
        activity.open = false;
        draw({ cheer: true });
      });
      const label = () => (next.textContent = last ? 'Done' : PHP.isFilled(stepsRec.value) ? 'Next' : 'Skip');
      label();
      const onChange = () => {
        changed();
        label();
      };
      let body;
      if (i === 0) body = A.fieldGrid([stepsField], stepsRec, onChange);
      else
        body = h(
          'div',
          { class: 'ex-list' },
          exRecs.map((r, n) =>
            h(
              'div',
              { class: 'ex-item' },
              A.fieldGrid(exFields, r, onChange),
              exRecs.length > 1
                ? h('button', {
                    type: 'button',
                    class: 'slider-clear ex-remove',
                    text: 'Remove',
                    onclick: () => {
                      if (r.id) gone.push(r.id);
                      exRecs.splice(n, 1);
                      changed();
                      draw();
                    },
                  })
                : null
            )
          ),
          btn('ghost', '+ Add exercise', () => {
            exRecs.push(fresh());
            draw();
            const items = box.querySelectorAll('.ex-item');
            items[items.length - 1].querySelector('input')?.focus({ preventScroll: true });
          })
        );
      box.replaceChildren(
        head,
        h(
          'div',
          { class: 'checkin-progress', role: 'progressbar', 'aria-valuemin': 1, 'aria-valuemax': STEPS, 'aria-valuenow': i + 1, 'aria-label': 'Question' },
          [0, 1].map((n) => h('span', { class: n < i ? 'past' : n === i ? 'now' : '' }))
        ),
        h('div', { class: 'checkin-step' }, body),
        h(
          'div',
          { class: 'checkin-nav' },
          i > 0
            ? btn('ghost', 'Back', () => go(-1))
            : btn('ghost', 'Close', () => {
                store();
                activity.open = false;
                draw();
              }),
          next
        )
      );
    };
    draw();
    return box;
  }

  /* ---------- Daily ---------- */
  function daily(main) {
    const day = PHP.todayISO();
    if (L.memoryOnly()) main.append(notice('This browser is not letting the Health Log save', 'Entries will be lost when this page closes. Private browsing can cause this.'));
    if (L.readOnly) main.append(notice('Your Health Log is read-only', 'Your subscription has ended. You can still see every entry, use Trends and Insights, make reports and save a backup.'));
    const n = L.retiredFromProfile();
    if (n && !getMeta().logImportDone)
      main.append(
        notice('Bring in your earlier logs', `Your profile kept ${n} appointment, vitals or supplement ${plural('entry', n)} from before the Health Log. Copy them in?`, [
          btn('primary', 'Bring them in', async () => {
            setMeta({ logImportDone: 1 });
            const k = await L.importRetired();
            toast(`${k} ${plural('entry', k)} added.`);
          }),
          btn('ghost', 'No thanks', () => {
            setMeta({ logImportDone: 1 });
            render();
          }),
        ])
      );

    // What the chosen focuses usually log each day, if not yet logged today
    const chosen = L.chosen();
    const existingCheckin = L.byKind('checkin').find((r) => L.dayOf(r) === day);
    const prompts = L.notYetToday().map((d) => h('button', { type: 'button', class: 'chip', text: d.label, onclick: () => openEditor({ ...d.tpl }) }));
    if (chosen.length && !(existingCheckin && L.checkinKeys().some((k) => PHP.isFilled(existingCheckin[k]))))
      prompts.push(
        h('button', {
          type: 'button',
          class: 'chip',
          text: 'Daily check-in',
          onclick: () => {
            const b = document.getElementById('logCheckin');
            if (!checkin.open) b.querySelector('.btn')?.click();
            b.scrollIntoView({ behavior: 'smooth', block: 'start' });
          },
        })
      );
    if (prompts.length) main.append(card(null, h('h2', { text: 'Not yet today' }), h('div', { class: 'chips' }, prompts)));

    // Quick logging: the things logged most recently, one tap to start a new entry
    const seen = new Set();
    const quick = [];
    // Plain readings have their own cards below; the Log card keeps symptoms and readings with a context
    const shortcuts = L.shortcuts().filter((s) => !(s.tpl && s.tpl.kind === 'measure' && !s.tpl.context));
    shortcuts.forEach((s) => seen.add(s.label.toLowerCase()));
    L.all()
      .filter((r) => ['symptom', 'measure', 'track', 'lab'].includes(r.kind))
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
      .forEach((r) => {
        const key = r.kind + '|' + (r.name || r.metric + (r.metricOther || '') || r.item || '').toLowerCase();
        const label = L.kind(r.kind).title(r);
        if (seen.has(key) || seen.has(label.toLowerCase()) || quick.length >= (shortcuts.length ? 4 : 8)) return;
        seen.add(key);
        const tpl = { kind: r.kind };
        ['name', 'metric', 'metricOther', 'unit', 'unitOther', 'item', 'context', 'where'].forEach((k) => r[k] && (tpl[k] = r[k]));
        quick.push(h('button', { type: 'button', class: 'chip', text: L.kind(r.kind).title(r), onclick: () => openEditor(tpl) }));
      });
    if (shortcuts.length)
      main.append(
        h(
          'section',
          { class: 'card log-card', id: 'logQuick' },
          h('h2', { text: 'Log' }),
          h('div', { class: 'shortcuts' }, shortcuts.map((s) => shortcut(s, day)), h('button', { type: 'button', class: 'shortcut other', onclick: openPicker }, h('b', { text: '+ Something else' }), h('span', { text: 'Visits, medicines, labs, notes' }))),
          quick.length ? h('div', {}, h('p', { class: 'log-group-label', text: 'Again' }), h('div', { class: 'chips' }, quick)) : null
        )
      );
    else
      main.append(
        card(
          null,
          h('div', { class: 'log-hero' }, h('div', {}, h('h2', { text: 'Log something' }), h('p', { class: 'sub', text: 'A symptom, a reading, a visit, a dose change. It takes a few seconds.' })), btn('primary big', '+ Log something', openPicker)),
          quick.length ? h('div', {}, h('p', { class: 'log-group-label', text: 'Again' }), h('div', { class: 'chips' }, quick)) : null
        )
      );

    // Daily check-in: a closed card with one button. Opened, it asks one question at a time, saving as you go.
    const existing = L.byKind('checkin').find((r) => L.dayOf(r) === day);
    const obj = existing ? JSON.parse(JSON.stringify(existing)) : { kind: 'checkin', at: day };
    // Only the questions the chosen focuses ask (all of them with no focus); "Where it hurts" goes with Pain
    const keys = L.checkinKeys();
    const all = L.kind('checkin').fields;
    const fieldOf = (k) => all.find((f) => f.k === k);
    const steps = keys.map((k) => (k === 'pain' ? [fieldOf('pain'), fieldOf('painWhere')] : [fieldOf(k)])).concat([[fieldOf('notes')]]);
    const fields = steps.flat();
    if (checkin.day !== day) Object.assign(checkin, { day, open: false, step: 0 });
    let timer;
    const status = h('span', { class: 'sub log-saved', 'aria-live': 'polite' });
    const store = async () => {
      clearTimeout(timer);
      if (!obj.id && !fields.some((f) => PHP.fieldFilled(f, obj))) return;
      quiet = true;
      const p = L.save(obj, { undoable: false });
      quiet = false;
      const saved = await p;
      obj.id = saved.id;
      status.textContent = 'Saved';
    };
    const changed = () => {
      status.textContent = '';
      clearTimeout(timer);
      timer = setTimeout(store, 500);
    };
    const box = h('section', { class: 'card log-card checkin', id: 'logCheckin' });
    const fmt = (c) => `${c.short} ${obj[c.k]}${c.unit ? ' ' + c.unit : ''}`;
    const draw = (opts = {}) => {
      const head = h('div', { class: 'log-card-head' }, h('h2', { text: "Today's check-in" }), status);
      box.classList.toggle('open', checkin.open);
      if (!checkin.open) {
        const answered = L.CHECKIN.filter((c) => keys.includes(c.k) && PHP.isFilled(obj[c.k]));
        const done = answered.length === keys.length;
        box.classList.toggle('done', done);
        box.replaceChildren(
          head,
          ...(answered.length ? [h('div', { class: 'checkin-sum' }, answered.map((c) => h('span', { class: 'checkin-pill', text: fmt(c) })))] : []),
          btn(done ? 'ghost' : 'primary big', done ? 'Edit check-in' : 'Complete check-in', () => {
            checkin.open = true;
            checkin.step = done ? 0 : Math.max(0, steps.findIndex((st) => !PHP.fieldFilled(st[0], obj)));
            draw({ dir: 1 });
            box.querySelector('input, textarea')?.focus({ preventScroll: true });
          })
        );
        return;
      }
      const i = Math.min(checkin.step, steps.length - 1);
      const last = i === steps.length - 1;
      const go = (d) => {
        checkin.step = i + d;
        draw({ dir: d });
        box.querySelector('input, textarea')?.focus({ preventScroll: true });
      };
      const next = btn('primary', '', () => {
        if (!last) return go(1);
        store();
        checkin.open = false;
        draw({ cheer: true });
      });
      const label = () => (next.textContent = last ? 'Done' : PHP.fieldFilled(steps[i][0], obj) ? 'Next' : 'Skip');
      label();
      const progress = h(
        'div',
        { class: 'checkin-progress', role: 'progressbar', 'aria-valuemin': 1, 'aria-valuemax': steps.length, 'aria-valuenow': i + 1, 'aria-label': 'Question' },
        steps.map((st, n) => h('span', { class: n < i ? 'past' : n === i ? 'now' : '' }))
      );
      box.replaceChildren(
        head,
        progress,
        h(
          'div',
          { class: 'checkin-step' },
          A.fieldGrid(steps[i], obj, () => {
            changed();
            label();
          })
        ),
        h(
          'div',
          { class: 'checkin-nav' },
          i > 0 ? btn('ghost', 'Back', () => go(-1)) : btn('ghost', 'Close', () => {
            store();
            checkin.open = false;
            draw();
          }),
          next
        )
      );
    };
    draw();
    main.append(box);

    main.append(activityCard(day));
    ['vital', 'measure'].forEach((id) => main.append(readingCard(L.READING_GROUPS.find((g) => g.id === id), day)));

    // Today's entries and what is coming up
    const todays = L.all()
      .filter((r) => EVENT_KINDS.includes(r.kind) && r.kind !== 'checkin' && L.dayOf(r) === day)
      .sort((a, b) => (sortKey(a) < sortKey(b) ? 1 : -1));
    main.append(card('Logged today', todays.length ? h('div', { class: 'log-list' }, todays.map((r) => row(r, { showKind: true }))) : empty('Nothing yet today', 'What you log appears here.')));
    const soon = L.byKind('appointment')
      .flatMap((r) => [r.at && L.dayOf(r) > day && { r, d: L.dayOf(r), what: L.kind('appointment').title(r) }, r.followUp && r.followUp >= day && { r, d: r.followUp, what: `Next visit: ${L.kind('appointment').title(r)}` }])
      .filter(Boolean)
      .sort((a, b) => (a.d < b.d ? -1 : 1));
    if (soon.length)
      main.append(
        card(
          'Coming up',
          h(
            'div',
            { class: 'log-list' },
            soon.slice(0, 5).map((x) => h('div', { class: 'log-row' }, h('button', { type: 'button', class: 'log-row-main', onclick: () => openEditor(x.r) }, h('span', { class: 't', text: x.what }), h('span', { class: 's', text: PHP.fmtDate(x.d) }))))
          )
        )
      );
  }

  // A big button on Today: a symptom logs in two taps (the tile, then how bad); a reading opens a ready-filled entry
  function shortcut(s, day) {
    const todays = L.all().filter((r) => L.dayOf(r) === day);
    if (s.symptom) {
      const n = todays.filter((r) => r.kind === 'symptom' && String(r.name || '').toLowerCase() === s.symptom.toLowerCase());
      const last = n[n.length - 1];
      return h(
        'button',
        { type: 'button', class: 'shortcut' + (n.length ? ' done' : ''), onclick: () => quickSymptom(s.symptom) },
        h('b', { text: s.symptom }),
        h('span', { text: n.length ? `${n.length} today${last && PHP.isFilled(last.severity) ? ', last ' + last.severity + '/10' : ''}` : 'Tap to log' })
      );
    }
    const tpl = s.tpl;
    const n = todays.filter((r) => r.kind === tpl.kind && r.metric === tpl.metric && (!tpl.context || r.context === tpl.context)).length;
    return h('button', { type: 'button', class: 'shortcut' + (n ? ' done' : ''), onclick: () => openEditor({ ...tpl }) }, h('b', { text: s.label }), h('span', { text: n ? `${n} today` : 'Tap to log' }));
  }

  // "How bad is it?" One tap on a number saves the symptom for right now
  function quickSymptom(name) {
    const d = dialog();
    const save = async (sev) => {
      d.close();
      const saved = await L.save({ kind: 'symptom', name, at: nowAt(), severity: sev == null ? undefined : String(sev) });
      if (saved) toast(`${name} logged${sev == null ? '' : `, ${sev} out of 10`}.`, () => L.undo());
    };
    d.replaceChildren(
      h(
        'div',
        { class: 'dialog-body quick' },
        h('div', { class: 'panel-head' }, h('h2', { id: 'logDlgTitle', text: name }), h('button', { type: 'button', class: 'btn ghost', text: 'Cancel', onclick: () => d.close() })),
        h('p', { class: 'quick-q', text: 'How bad is it right now?' }),
        h('div', { class: 'rating quick-rating' }, Array.from({ length: 11 }, (_, i) => h('button', { type: 'button', class: 'rate', text: String(i), 'aria-label': `${i} out of 10`, onclick: () => save(i) }))),
        h('div', { class: 'rating-ends' }, h('span', { text: 'None' }), h('span', { text: 'Worst' })),
        h(
          'div',
          { class: 'dialog-actions' },
          h('button', { type: 'button', class: 'link', text: 'Add details (time, how long, notes)', onclick: () => (d.close(), openEditor({ kind: 'symptom', name })) }),
          h('span', { class: 'spacer' }),
          btn('ghost', 'Log without a number', () => save(null))
        )
      )
    );
    d.showModal();
  }
  L.quickSymptom = quickSymptom;

  /* ---------- Set-up: what would you like to keep track of? ---------- */
  function setup(main, again) {
    const prefs = L.prefs();
    const picked = new Set(prefs.focuses);
    // Symptoms: what the focuses suggest, plus the person's own choices either way
    const was = new Set(prefs.symptoms);
    const on = new Set(again ? prefs.symptoms.filter((n) => !L.suggestedSymptoms([...picked]).includes(n)) : []);
    const off = new Set(again ? L.suggestedSymptoms([...picked]).filter((n) => !was.has(n)) : []);
    const extra = prefs.symptoms.filter((n) => !L.SYMPTOMS.includes(n));
    const isOn = (n) => on.has(n) || (L.suggestedSymptoms([...picked]).includes(n) && !off.has(n));
    const symBox = h('div');
    const drawSymptoms = () => {
      const sugg = L.suggestedSymptoms([...picked]);
      const rest = L.SYMPTOMS.concat(extra).filter((n) => !sugg.includes(n));
      const box = (n) => {
        const id = 'sym-' + n.replace(/\W/g, '');
        const cb = h('input', { type: 'checkbox', id });
        cb.checked = isOn(n);
        cb.addEventListener('change', () => {
          on.delete(n);
          off.delete(n);
          if (cb.checked && !sugg.includes(n)) on.add(n);
          if (!cb.checked && sugg.includes(n)) off.add(n);
        });
        return h('label', { class: 'check', for: id }, cb, n);
      };
      const own = h('input', { type: 'text', id: 'symOwn', placeholder: 'Another symptom', 'aria-label': 'Another symptom' });
      const addOwn = () => {
        const n = own.value.trim();
        if (!n) return;
        const known = L.SYMPTOMS.concat(extra).find((x) => x.toLowerCase() === n.toLowerCase());
        if (!known) extra.push(n);
        on.add(known || n);
        off.delete(known || n);
        drawSymptoms();
      };
      own.addEventListener('keydown', (e) => e.key === 'Enter' && (e.preventDefault(), addOwn()));
      symBox.replaceChildren(
        h('p', { class: 'log-group-label', text: 'Symptoms to track' }),
        h('p', { class: 'sub', text: sugg.length ? 'Each one you tick gets its own button on the Daily page: tap it, then tap how bad it is. These fit what you chose; add any others below.' : 'Each one you tick gets its own button on the Daily page: tap it, then tap how bad it is.' }),
        sugg.length ? h('div', { class: 'checklist' }, sugg.map(box)) : null,
        h('details', { class: 'more-symptoms', open: !sugg.length || rest.some(isOn) }, h('summary', { text: sugg.length ? 'More symptoms' : 'Symptoms' }), h('div', { class: 'checklist' }, rest.map(box))),
        h('div', { class: 'own-symptom' }, own, btn('ghost', 'Add', addOwn))
      );
    };
    const opts = L.FOCUSES.map((f) =>
      h(
        'button',
        {
          type: 'button',
          class: 'setting focus-opt',
          'aria-pressed': String(picked.has(f.id)),
          onclick: (e) => {
            picked.has(f.id) ? picked.delete(f.id) : picked.add(f.id);
            e.currentTarget.setAttribute('aria-pressed', String(picked.has(f.id)));
            drawSymptoms();
          },
        },
        h('b', { text: f.label }),
        h('span', { text: f.blurb })
      )
    );
    drawSymptoms();
    const done = async (skip) => {
      const focuses = skip ? [] : [...picked];
      const symptoms = skip ? [] : L.SYMPTOMS.concat(extra).filter(isOn);
      quiet = true; // no redraw until it's saved
      try {
        await L.setPrefs({ focuses, symptoms, setupDone: true });
      } finally {
        quiet = false;
      }
      tab = 'today';
      ctxCache = null;
      render();
      if (again) toast('Your Health Log is set up for what you track.');
    };
    main.append(
      card(
        again ? 'What you keep track of' : 'What would you like to keep track of?',
        h('p', { class: 'sub', text: 'Choose one or more. This puts shortcuts on the Daily page and keeps the daily check-in short. You can change it any time in Settings.' }),
        h('div', { class: 'settings-list focus-list' }, opts),
        symBox,
        h(
          'div',
          { class: 'dialog-actions' },
          btn('primary', 'Done', () => done(false)),
          h('span', { class: 'spacer' }),
          again ? btn('ghost', 'Cancel', () => render()) : h('button', { type: 'button', class: 'link', text: 'Skip: show me everything', onclick: () => done(true) })
        )
      )
    );
  }
  L.setupAgain = () => {
    const main = $('#logMain');
    main.replaceChildren();
    $('#logTabs').hidden = true;
    setup(main, true);
    window.scrollTo({ top: 0 });
  };

  // The simple view's fourth tab
  function more(main) {
    const go = (id, title, text) => h('button', { type: 'button', class: 'setting', onclick: () => setTab(id) }, h('b', { text: title }), h('span', { text: text }));
    main.append(
      card(
        'More',
        h(
          'div',
          { class: 'settings-list' },
          go('history', 'History', 'Every entry, newest first, with search.'),
          go('tracking', 'Things I track', 'Conditions, medications, supplements and your own trackers.'),
          go('timeline', 'Timeline', 'Conditions, medicines, illnesses, visits and symptoms on one set of dates.'),
          h('button', { type: 'button', class: 'setting', onclick: () => L.setPrefs({ simple: false }) }, h('b', { text: 'Show all tabs' }), h('span', { text: 'Put these on the tab bar instead. You can switch back in Settings.' }))
        )
      )
    );
  }

  /* ---------- History ---------- */
  const hist = { kind: '', q: '', days: 90, limit: 100 };
  function history(main) {
    const listBox = h('div', { class: 'log-list' });
    const draw = () => {
      // A search looks through everything, whatever the time range
      const q = hist.q.trim().toLowerCase();
      const from = hist.days && !q ? AN.dstr(AN.dnum(PHP.todayISO()) - hist.days + 1) : '';
      const recs = L.all()
        .filter((r) => EVENT_KINDS.includes(r.kind) && (!hist.kind || r.kind === hist.kind))
        .filter((r) => !from || !r.at || L.dayOf(r) >= from)
        .filter((r) => !q || JSON.stringify(Object.values(r)).toLowerCase().includes(q) || L.kind(r.kind).title(r).toLowerCase().includes(q))
        .sort((a, b) => (sortKey(a) < sortKey(b) ? 1 : -1));
      if (!recs.length) return listBox.replaceChildren(empty('Nothing found', L.isEmpty() ? 'Entries you log appear here, newest first.' : 'Try a different type, word or time range.'));
      const out = [];
      let lastDay = null;
      recs.slice(0, hist.limit).forEach((r) => {
        const d = L.dayOf(r);
        if (d !== lastDay) out.push(h('h3', { class: 'log-day', text: d ? PHP.fmtDate(d) : 'No date' }));
        lastDay = d;
        out.push(row(r, { showKind: true }));
      });
      if (recs.length > hist.limit)
        out.push(
          btn('ghost', `Show more (${recs.length - hist.limit} left)`, () => {
            hist.limit += 200;
            draw();
          })
        );
      listBox.replaceChildren(...out);
    };
    const search = h('input', { type: 'search', id: 'logSearch', placeholder: 'Search', 'aria-label': 'Search entries' });
    search.value = hist.q;
    search.addEventListener('input', () => {
      hist.q = search.value;
      hist.limit = 100;
      draw();
    });
    main.append(
      card(
        'History',
        h(
          'div',
          { class: 'grid log-controls' },
          h('div', { class: 'f third' }, h('label', { for: 'logSearch', text: 'Search' }), search),
          select('Type', [['', 'Everything']].concat(L.KINDS.filter((k) => !k.track).map((k) => [k.id, k.label])), hist.kind, (v) => ((hist.kind = v), (hist.limit = 100), draw()), 'f third'),
          select('Time range', [[30, 'Last 30 days'], [90, 'Last 90 days'], [365, 'Last year'], [0, 'All time']], hist.days, (v) => ((hist.days = +v), (hist.limit = 100), draw()), 'f third')
        ),
        listBox
      )
    );
    draw();
  }

  /* ---------- Things I track ---------- */
  const TRACK_TITLES = { condition: 'Conditions', med: 'Medications', supplement: 'Supplements', tracker: 'Custom trackers' };
  const TRACK_HELP = {
    condition: 'Diagnoses and long-term conditions, with when they started.',
    med: 'What you take, with dose changes over time. Used by Insights to compare before and after a change.',
    supplement: 'Vitamins, minerals and herbs, with when you started and stopped.',
    tracker: 'Anything else you want to follow: coffee, alcohol, exercise, screen time.',
  };
  function tracking(main) {
    TRACK_KINDS.forEach((kind) => {
      const K = L.kind(kind);
      const all = L.byKind(kind).sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
      const cur = all.filter(K.current);
      const past = all.filter((r) => !K.current(r));
      const extra = (r) => {
        if (kind === 'med' || kind === 'supplement') {
          const dose = L.currentDose(r);
          return btn('ghost small', 'Change dose', () => openEditor({ kind: 'dose', item: r.id, at: PHP.todayISO(), strength: dose.strength, unit: dose.unit, unitOther: dose.unitOther, freq: dose.freq, freqOther: dose.freqOther }));
        }
        if (kind === 'tracker') return btn('ghost small', 'Log', () => openEditor({ kind: 'track', item: r.id }));
        return null;
      };
      main.append(
        card(
          null,
          h('div', { class: 'log-card-head' }, h('h2', { text: TRACK_TITLES[kind] }), btn('ghost', '+ Add', () => openEditor({ kind }))),
          h('p', { class: 'sub', text: TRACK_HELP[kind] }),
          cur.length ? h('div', { class: 'log-list' }, cur.map((r) => row(r, { extra: extra(r) }))) : !past.length ? empty('None yet', '') : null,
          past.length ? h('details', { class: 'log-past' }, h('summary', { text: `Past (${past.length})` }), h('div', { class: 'log-list' }, past.map((r) => row(r)))) : null
        )
      );
    });
  }

  /* ---------- Trends ---------- */
  const GROUP_ORDER = ['vital', 'measure', 'activity', 'checkin', 'symptom', 'tracker', 'lab'];
  const GROUP_TITLES = { vital: 'Vitals', measure: 'Body measurements', activity: 'Activity', checkin: 'Daily check-in', symptom: 'Symptoms', tracker: 'Custom trackers', lab: 'Lab results' };
  function trends(main) {
    main.append(rangeRow());
    const c = ctx();
    const [from, to] = bounds(c);
    const list = AN.seriesList(c).filter((s) => s.group !== 'on' && s.id !== 'm:bp2' && !s.id.startsWith('sx:'));
    if (!list.length) return main.append(card(null, empty('Nothing to chart yet', 'Log a few readings, symptoms or check-ins and they appear here as charts.')));
    let any = false;
    // What the chosen focuses care about comes first
    const mine = L.focusSeries().filter((id) => list.some((s) => s.id === id));
    if (mine.length) {
      const cards = mine.map((id) => trendCard(c, c.series.get(id), from, to)).filter(Boolean);
      if (cards.length) {
        any = true;
        main.append(h('h2', { class: 'log-section-title', text: 'Your focus' }), ...cards);
      }
    }
    GROUP_ORDER.forEach((g) => {
      const cards = list
        .filter((s) => s.group === g && !mine.includes(s.id))
        .map((s) => trendCard(c, c.series.get(s.id), from, to))
        .filter(Boolean);
      if (!cards.length) return;
      any = true;
      main.append(h('h2', { class: 'log-section-title', text: GROUP_TITLES[g] }), ...cards);
    });
    if (!any) main.append(card(null, empty('Nothing in this time range', 'Choose a longer range above.')));
  }

  function tile(label, value, note) {
    return h('div', { class: 'tile' }, h('span', { class: 'tile-label', text: label }), h('span', { class: 'tile-value', text: value }), note && h('span', { class: 'tile-note', text: note }));
  }
  const signed = (v, unit) => (v > 0 ? '+' : v < 0 ? '−' : '') + AN.fmt(Math.abs(v), unit);

  function trendCard(c, s, from, to) {
    const tr = AN.trend(c, s.id, from, to);
    if (!tr || !tr.n) return null;
    const box = h('div', { class: 'chart-box' });
    const period = rangeDays ? `previous ${rangeDays} days` : '';
    if (tr.type === 'bin') {
      const sev = s.group === 'symptom' ? AN.trend(c, 'sx:' + s.id.slice(3), from, to) : null;
      // Weekly counts (monthly over long ranges)
      const monthly = to - from > 200;
      const bars = [];
      if (monthly) {
        let d = from;
        while (d <= to) {
          const t = AN.dstr(d);
          const next = AN.dnum(+t.slice(5, 7) === 12 ? `${+t.slice(0, 4) + 1}-01-01` : `${t.slice(0, 4)}-${pad(+t.slice(5, 7) + 1)}-01`);
          const end = Math.min(to, next - 1);
          bars.push({ d, end, v: tr.points.filter((p) => p.v === 1 && p.d >= d && p.d <= end).length, label: CH.dayLabel(d).replace(/^(\w+) \d+, /, '$1 ') });
          d = next;
        }
      } else
        for (let d = from; d <= to; d += 7) {
          const end = Math.min(to, d + 6);
          bars.push({ d, end, v: tr.points.filter((p) => p.v === 1 && p.d >= d && p.d <= end).length, label: 'Week of ' + CH.dayLabel(d) });
        }
      const el = card(
        null,
        h('div', { class: 'log-card-head' }, h('h3', { text: s.label })),
        h(
          'div',
          { class: 'tiles' },
          tile('Days with it', String(tr.n), tr.trackedDays ? `of ${tr.trackedDays} days with entries` : ''),
          tile('Last time', tr.last ? PHP.fmtDate(tr.last) : '–'),
          sev && sev.n ? tile('Average severity', AN.fmt(sev.mean) + ' of 10', `worst ${AN.fmt(sev.max)}`) : null
        ),
        h('p', { class: 'chart-y', text: monthly ? 'Days per month' : 'Days per week' }),
        box,
        CH.table([monthly ? 'Month' : 'Week', 'Days'], bars.slice().reverse().map((b) => [b.label, String(b.v)]))
      );
      CH.columns(box, { from, to, bars, label: `${s.label}, days per ${monthly ? 'month' : 'week'}` });
      return el;
    }
    const bp = s.id === 'm:bp';
    const unit = s.unit;
    const rng = tr.range;
    const flag = (v) => !!rng && ((rng[1] != null && v > rng[1]) || (rng[0] != null && v < rng[0]));
    let series;
    let title = s.label;
    const tiles = [];
    if (bp) {
      title = 'Blood pressure';
      const t2 = AN.trend(c, 'm:bp2', from, to);
      series = [
        { label: 'Top number', color: CH.C.series[0], dots: true, points: tr.points },
        { label: 'Bottom number', color: CH.C.series[1], dots: true, points: t2 ? t2.points : [] },
      ];
      if (tr.n >= 10) series.push({ label: 'Top, 7-day average', color: CH.C.series[0], line: true, soft: true, points: tr.rolling }, { label: 'Bottom, 7-day average', color: CH.C.series[1], line: true, soft: true, points: t2 ? t2.rolling : [] });
      tiles.push(tile('Latest', `${AN.fmt(tr.last)}/${t2 && t2.n ? AN.fmt(t2.last) : '–'} ${unit}`, PHP.fmtDate(tr.lastDay)), tile('Average', `${AN.fmt(tr.mean)}/${t2 && t2.n ? AN.fmt(t2.mean) : '–'}`, `${tr.n} ${plural('day', tr.n)}`));
      const above = tr.above + (t2 ? t2.above : 0);
      if (above) tiles.push(tile('Above typical range', `▲ ${above}`, `${plural('reading', above)} above 129/84`));
    } else {
      series = [{ label: s.group === 'checkin' || s.group === 'tracker' ? 'Each day' : 'Readings', color: tr.n >= 10 ? CH.C.soft : CH.C.series[0], dots: true, soft: tr.n >= 10, points: tr.points.map((p) => ({ ...p, out: flag(p.v) })) }];
      if (tr.n >= 10) series.push({ label: '7-day average', color: CH.C.deep, line: true, points: tr.rolling });
      tiles.push(tile('Latest', AN.fmt(tr.last, unit), PHP.fmtDate(tr.lastDay)), tile('Average', AN.fmt(tr.mean, unit), `range ${AN.fmt(tr.min)} to ${AN.fmt(tr.max)}`));
      if (tr.above) tiles.push(tile('Above typical range', `▲ ${tr.above}`, plural('reading', tr.above)));
      if (tr.below) tiles.push(tile('Below typical range', `▼ ${tr.below}`, plural('reading', tr.below)));
    }
    if (isFinite(tr.prevMean) && period) tiles.push(tile('Change', signed(tr.mean - tr.prevMean, unit), `average vs ${period}`));
    const el = card(
      null,
      h('div', { class: 'log-card-head' }, h('h3', { text: title }), h('span', { class: 'sub', text: unit && unit !== 'of 10' ? unit : unit === 'of 10' ? '0 to 10' : '' })),
      h('div', { class: 'tiles' }, tiles),
      box,
      CH.table(
        ['Date', bp ? 'Top' : s.label].concat(bp ? ['Bottom'] : []),
        tr.points
          .slice()
          .reverse()
          .map((p) => [PHP.fmtDate(p.day), AN.fmt(p.v)].concat(bp ? [AN.fmt(c.series.has('m:bp2') ? c.series.get('m:bp2').daily.get(p.d) : NaN)] : []))
      )
    );
    CH.line(box, { from, to, unit, band: bp ? null : rng, series, label: title });
    return el;
  }

  /* ---------- Timeline ---------- */
  let overlay = '';
  function timeline(main) {
    main.append(rangeRow());
    const c = ctx();
    const [from, to] = bounds(c);
    const dn = (s) => (/^\d{4}-\d{2}-\d{2}/.test(s || '') ? AN.dnum(s.slice(0, 10)) : null);
    const overlaps = (a, b) => a != null && a <= to && (b == null || b >= from);
    const lanes = [];
    const conds = L.byKind('condition')
      .filter((r) => overlaps(dn(r.at), r.status === 'Resolved' ? dn(r.end) : null))
      .map((r) => ({ label: r.name || 'Condition', start: dn(r.at), end: r.status === 'Resolved' ? dn(r.end) : null, tip: [r.status, 'since ' + PHP.fmtDate(r.at)].filter(Boolean).join(', ') }));
    if (conds.length) lanes.push({ label: 'Conditions', rows: conds });
    const meds = L.byKind('med', 'supplement')
      .filter((r) => overlaps(dn(r.at), dn(r.end)))
      .map((r) => ({
        label: r.name || 'Medication',
        start: dn(r.at),
        end: dn(r.end),
        tip: [L.doseText(L.currentDose(r)), PHP.isFilled(r.end) ? `${PHP.fmtDate(r.at)} to ${PHP.fmtDate(r.end)}` : 'since ' + PHP.fmtDate(r.at)].filter(Boolean).join(', '),
        ticks: L.byKind('dose')
          .filter((x) => x.item === r.id && dn(x.at) != null)
          .map((x) => ({ d: dn(x.at), tip: 'Dose changed: ' + L.doseText(x) })),
      }));
    if (meds.length) lanes.push({ label: 'Medications and supplements', rows: meds });
    const ill = L.byKind('illness')
      .filter((r) => overlaps(dn(r.at), dn(r.end) || dn(r.at)))
      .map((r) => ({ label: r.name || 'Illness', start: dn(r.at), end: dn(r.end) || dn(r.at), tip: L.kind('illness').sub(r) }));
    if (ill.length) lanes.push({ label: 'Illnesses', rows: ill });
    const dots = (kinds) =>
      L.byKind(...kinds)
        .filter((r) => dn(r.at) != null && dn(r.at) >= from && dn(r.at) <= to)
        .map((r) => ({ d: dn(r.at), tip: L.kind(r.kind).title(r) + (r.reason ? ': ' + r.reason : '') }));
    const visits = [
      { label: 'Appointments', dots: dots(['appointment']) },
      { label: 'Procedures', dots: dots(['procedure']) },
    ].filter((r) => r.dots.length);
    if (visits.length) lanes.push({ label: 'Visits and procedures', rows: visits });
    const sym = AN.seriesList(c, { groups: ['symptom'], type: 'bin' })
      .map((s) => ({ s, pts: AN.points(c, s.id, from, to).filter((p) => p.v === 1) }))
      .filter((x) => x.pts.length)
      .sort((a, b) => b.pts.length - a.pts.length)
      .slice(0, 6)
      .map(({ s, pts }) => ({
        label: s.label,
        dots: pts.map((p) => {
          const sev = (c.series.get('sx:' + s.id.slice(3)) || { daily: new Map() }).daily.get(p.d);
          return { d: p.d, tip: s.label + (sev != null ? `, severity ${sev}` : '') };
        }),
      }));
    if (sym.length) lanes.push({ label: 'Symptoms', rows: sym });
    lanes.forEach((l, i) => (l.color = CH.C.series[i]));
    if (!lanes.length) return main.append(card(null, empty('Nothing to show yet', 'Conditions, medications, illnesses, visits and symptoms appear here on one timeline.')));
    const box = h('div', { class: 'chart-box' });
    main.append(card('Timeline', h('p', { class: 'sub', text: 'Bars show how long something lasted; dots are single days; dark marks on a medication are dose changes.' }), box));
    CH.timeline(box, { from, to, lanes });

    // A reading underneath, on the same dates
    const nums = AN.seriesList(c, { type: 'num' }).filter((s) => s.id !== 'm:bp2');
    if (nums.length) {
      const sub = h('div', { class: 'chart-box' });
      const drawOverlay = () => {
        sub.replaceChildren();
        const next = sub.nextSibling;
        if (next && next.classList && next.classList.contains('legend')) next.remove();
        if (!overlay || !c.series.get(overlay)) return;
        const s = c.series.get(overlay);
        const pts = AN.points(c, overlay, from, to);
        if (!pts.length) return sub.append(empty('Nothing logged in this time range', ''));
        CH.line(sub, { from, to, unit: s.unit, series: [{ label: s.label, color: CH.C.series[0], dots: true, points: pts }], label: s.label, height: 160 });
      };
      main.append(card('Compare with a reading', h('p', { class: 'sub', text: 'Shown on the same dates as the timeline above, to see what changed around the same time.' }), h('div', { class: 'grid' }, select('Reading', [['', 'Choose']].concat(nums.map((s) => [s.id, s.label])), overlay, (v) => ((overlay = v), drawOverlay()), 'f half')), sub));
      drawOverlay();
    }
  }

  /* ---------- Insights ---------- */
  const tool = { change: '', date: '', outcome: '', win: 60, a: '', b: '', lag: 0 };
  function insights(main) {
    const c = ctx();
    main.append(
      card(
        'Insights',
        h('p', { text: 'The Health Log looks through your entries for things that tend to go together, like headaches after poor sleep, or blood pressure after a medication change.' }),
        h('p', { class: 'caveat', text: AN.CAVEAT })
      )
    );
    if (c.tracked.size < 14)
      main.append(notice('Keep logging', `Patterns need a few weeks of entries; you have ${c.tracked.size} ${plural('day', c.tracked.size)} so far. A daily check-in helps most, because it tells the log what a normal day looks like.`));

    // Patterns found
    if (!c.disc) {
      c.disc = AN.discover(c);
      // Patterns about what the chosen focuses track come first (keeping their order otherwise)
      const mine = new Set(L.focusSeries());
      const rel = (f) => (mine.has(f.a) || mine.has(f.b) ? 1 : 0);
      c.disc.findings = c.disc.findings.map((f, i) => [f, i]).sort((x, y) => rel(y[0]) - rel(x[0]) || x[1] - y[1]).map((x) => x[0]);
    }
    const disc = c.disc;
    const found = card(
      'Patterns found',
      disc.findings.length
        ? h('div', { class: 'findings' }, disc.findings.slice(0, 12).map((f) => finding(c, f, disc)))
        : empty('No clear patterns yet', disc.tested ? `${disc.tested} ${plural('comparison', disc.tested)} checked; none was clear enough to show. That can change as you log more.` : 'Not enough entries to compare yet.')
    );
    main.append(found);
    main.append(beforeAfterTool(c), compareTool(c), howItWorks());
  }

  function finding(c, f, disc) {
    const box = h('div', { class: 'chart-box small' });
    const el = h(
      'article',
      { class: 'finding' },
      h('span', { class: 'strength ' + (f.strength === 'Strong pattern' ? 'strong' : 'possible'), text: f.strength }),
      h('p', { class: 'finding-text', text: f.sentence }),
      box,
      h(
        'details',
        { class: 'numbers' },
        h('summary', { text: 'How sure is this?' }),
        h('p', {
          class: 'sub',
          text: `Based on ${f.n} days. Out of ${disc.tested} comparisons checked, a pattern this strong would come up by chance less than ${f.q < 0.001 ? '0.1' : Math.max(0.1, Math.round(f.q * 1000) / 10)}% of the time (adjusted p-value ${f.q < 0.001 ? 'under 0.001' : f.q.toFixed(3)}). "Strong" means under 1% and at least 30 days.`,
        })
      )
    );
    if (f.type === 'corr') {
      const r = AN.correlate(c, f.a, f.b, f.lag);
      CH.scatter(box, { points: r.points, xLabel: f.aLabel, yLabel: f.bLabel + (f.lag ? (f.lag === 1 ? ', next day' : `, ${f.lag} days later`) : ''), xUnit: c.series.get(f.a).unit, yUnit: c.series.get(f.b).unit });
    } else CH.compare(box, f.chart);
    return el;
  }

  function beforeAfterTool(c) {
    const out = h('div', { class: 'tool-result' });
    const outcomes = AN.seriesList(c).filter((s) => s.group !== 'on');
    const changes = c.changes.filter((ch) => ch.day >= AN.dstr(c.tdn - 3650));
    if (!tool.change) tool.change = changes.length ? '0' : 'date';
    if (!tool.outcome && outcomes.length) tool.outcome = outcomes[0].id;
    const dateIn = h('input', { type: 'date', id: 'baDate' });
    dateIn.value = tool.date;
    const dateBox = h('div', { class: 'f third', hidden: tool.change !== 'date' }, h('label', { for: 'baDate', text: 'Date' }), dateIn);
    const run = () => {
      out.replaceChildren();
      const ch = tool.change === 'date' ? null : changes[+tool.change];
      const day = ch ? ch.day : tool.date;
      if (!day || !tool.outcome) return out.append(h('p', { class: 'sub', text: 'Choose a change and something to look at.' }));
      const r = AN.beforeAfter(c, tool.outcome, day, tool.win, ch ? ch.label : PHP.fmtDate(day));
      if (!r) return;
      const box = h('div', { class: 'chart-box small' });
      out.append(h('p', { class: 'finding-text', text: r.sentence }), box);
      if (r.enough) CH.compare(box, r.chart);
      // The readings themselves, with the change marked by the gap between before and after
      if (r.enough && r.series.type === 'num') {
        const lb = h('div', { class: 'chart-box' });
        out.append(lb);
        const pts = AN.points(c, tool.outcome, r.from, r.to);
        CH.line(lb, { from: r.from, to: r.to, unit: r.series.unit, label: r.series.label, height: 170, series: [{ label: 'Before', color: CH.C.series[1], dots: true, points: pts.filter((p) => p.d < r.at) }, { label: 'After', color: CH.C.series[0], dots: true, points: pts.filter((p) => p.d > r.at) }] });
      }
    };
    dateIn.addEventListener('change', () => ((tool.date = dateIn.value), run()));
    const el = card(
      'Before and after a change',
      h('p', { class: 'sub', text: 'Did something change after you started, stopped or changed a medicine? Compares the weeks before with the weeks after, allowing for any trend already under way.' }),
      h(
        'div',
        { class: 'grid' },
        select('Change', changes.map((ch, i) => [String(i), `${ch.title} (${PHP.fmtDate(ch.day)})`]).concat([['date', 'A date I choose']]), tool.change, (v) => ((tool.change = v), (dateBox.hidden = v !== 'date'), run()), 'f third'),
        dateBox,
        select('Look at', outcomes.map((s) => [s.id, s.label]), tool.outcome, (v) => ((tool.outcome = v), run()), 'f third'),
        select('Weeks on each side', [[30, 'About 4 weeks'], [60, 'About 8 weeks'], [90, 'About 13 weeks']], tool.win, (v) => ((tool.win = +v), run()), 'f third')
      ),
      out
    );
    if (!outcomes.length) return card('Before and after a change', empty('Nothing to compare yet', 'Log readings, symptoms or check-ins first.'));
    run();
    return el;
  }

  function compareTool(c) {
    const opts = AN.seriesList(c).filter((s) => s.group !== 'on');
    if (opts.length < 2) return card('Compare two things', empty('Nothing to compare yet', 'Once you log two or more kinds of things, compare them here.'));
    if (!tool.a) tool.a = opts[0].id;
    if (!tool.b) tool.b = opts[1].id;
    const out = h('div', { class: 'tool-result' });
    const run = () => {
      out.replaceChildren();
      if (tool.a === tool.b) return out.append(h('p', { class: 'sub', text: 'Choose two different things.' }));
      const r = AN.correlate(c, tool.a, tool.b, tool.lag);
      out.append(h('p', { class: 'finding-text', text: r.sentence }));
      if (!r.enough) return;
      const box = h('div', { class: 'chart-box' });
      out.append(box);
      if (r.a.type === 'num' && r.b.type === 'num') CH.scatter(box, { points: r.points, xLabel: r.a.label, yLabel: r.b.label + (tool.lag ? (tool.lag === 1 ? ', next day' : ', 2 days later') : ''), xUnit: r.a.unit, yUnit: r.b.unit });
      else {
        // Group by whichever one is a yes/no
        const byA = r.a.type === 'bin';
        const grp = (want) => r.points.filter((p) => (byA ? p[0] : p[1]) === want).map((p) => (byA ? p[1] : p[0]));
        const yes = grp(1);
        const no = grp(0);
        const other = byA ? r.b : r.a;
        const which = byA ? r.a : r.b;
        const val = (arr) => (other.type === 'bin' ? (100 * arr.filter((v) => v === 1).length) / Math.max(1, arr.length) : AN.stats.mean(arr));
        CH.compare(box, { unit: other.type === 'bin' ? '% of days' : other.unit, rows: [{ label: `Without ${which.label.toLowerCase()}`, value: val(no), note: `${no.length} days` }, { label: `With ${which.label.toLowerCase()}`, value: val(yes), note: `${yes.length} days` }] });
      }
    };
    const el = card(
      'Compare two things',
      h('p', { class: 'sub', text: 'Do two things move together? For example sleep and pain, or coffee and blood pressure. Compares them day by day, allowing for slow changes over the months.' }),
      h(
        'div',
        { class: 'grid' },
        select('First', opts.map((s) => [s.id, s.label]), tool.a, (v) => ((tool.a = v), run()), 'f third'),
        select('Second', opts.map((s) => [s.id, s.label]), tool.b, (v) => ((tool.b = v), run()), 'f third'),
        select('When', [[0, 'Same day'], [1, 'Second one the next day'], [2, 'Second one 2 days later']], tool.lag, (v) => ((tool.lag = +v), run()), 'f third')
      ),
      out
    );
    run();
    return el;
  }

  function howItWorks() {
    return h(
      'details',
      { class: 'card log-card how' },
      h('summary', { text: 'How Insights works' }),
      h('p', { text: 'Each day with any entry counts as a tracked day. On a tracked day, a symptom or yes/no tracker with no entry counts as not happening.' }),
      h('p', { text: 'Numbers are compared as day-to-day ups and downs around their own 4-week average, so two things that both drift over months are not reported as linked.' }),
      h('p', { text: 'Medication changes are checked by fitting the readings before and after with a trend line and looking for a jump at the change. Other changes nearby are allowed for, so one medicine does not get credit for another.' }),
      h('p', { text: 'Many comparisons are checked at once, so some would look strong by luck. The Health Log adjusts for this (the Benjamini–Hochberg method) and only shows patterns that pass, and that are big enough to matter.' }),
      h('p', { text: 'Everything is worked out on this device. Nothing is sent anywhere.' })
    );
  }

  /* ---------- Settings for the log ---------- */
  let fileIn = null;
  function openSettings() {
    const d = dialog();
    if (!fileIn) {
      fileIn = h('input', { type: 'file', accept: 'application/json,.json', hidden: true });
      fileIn.addEventListener('change', async () => {
        const f = fileIn.files[0];
        fileIn.value = '';
        if (!f) return;
        try {
          const recs = L.readBackup(await f.text());
          const n = await L.merge(recs);
          toast(`Backup restored: ${n} ${plural('entry', n)} added or updated.`);
        } catch (e) {
          toast('That file is not a Health Log backup.');
        }
      });
      document.body.append(fileIn);
    }
    const close = () => d.close();
    const hasSample = L.all().some((r) => /^s-\d+$/.test(r.id));
    const everywhere = cloudOn() ? 'on all your devices' : 'on this device';
    const account = cloudOn() ? L.account.settingsItems(close) : { main: [], erase: [] };
    A.settingsPanel(d, 'Health Log Settings', [
      { title: 'Account', items: account.main },
      {
        title: 'Your Log',
        items: [
          {
            label: 'What You Keep Track Of',
            text: () => (L.chosen().length || L.prefs().symptoms.length ? 'Now: ' + L.chosen().map((f) => f.label).concat(L.prefs().symptoms).join(', ') + '.' : 'Now: everything, with no focus chosen.') + ' Your focus and symptoms decide the shortcuts on the Daily page and the questions in the daily check-in.',
            actions: [{ label: 'Change', run: () => (close(), L.setupAgain()) }],
          },
          {
            label: 'Simple View',
            value: () => (L.prefs().simple ? 'On' : 'Off'),
            text: 'Shows just Log, Trends and Insights, with History, Things I Track and Timeline under More. Turn it off to put all six on the tab bar.',
            toggle: { label: 'Simple view', on: () => L.prefs().simple, set: (on) => L.setPrefs({ simple: on }) },
          },
        ],
      },
      {
        title: 'Entries',
        items: [
          {
            label: 'Save a Backup',
            text: 'Download a copy of your Health Log as a file. Your profile has its own backup.',
            actions: [
              {
                label: 'Save Backup',
                run: () => {
                  close();
                  A.download(new Blob([L.backupJSON()], { type: 'application/json' }), `health-log-backup-${PHP.todayISO()}.json`);
                  toast('Backup file saved.');
                },
              },
            ],
          },
          {
            label: 'Restore From Backup',
            text: 'Add the entries from a saved Health Log backup. Where an entry is in both, the newer version is kept.',
            actions: [{ label: 'Choose Backup File', run: () => (close(), fileIn.click()) }],
          },
          {
            label: 'Sample Entries',
            value: () => (hasSample ? 'On' : 'Off'),
            text: hasSample ? 'Made-up entries are in your log to show what the charts and Insights can do. Removing them keeps your own entries.' : 'Fill the log with a made-up year of entries to see what the charts and Insights can do. You can remove them here afterwards.',
            actions: [
              hasSample
                ? {
                    label: 'Remove Sample Entries',
                    run: async () => {
                      close();
                      await L.remove(L.all().filter((r) => /^s-\d+$/.test(r.id)).map((r) => r.id));
                      toast('Sample entries removed.', () => L.undo());
                    },
                  }
                : {
                    label: 'Add Sample Entries',
                    run: async () => {
                      close();
                      await loadScript('js/log/sample.js');
                      const n = await L.merge(L.sampleRecords());
                      toast(`${n} sample entries added.`);
                    },
                  },
            ],
          },
        ],
      },
      {
        title: 'Erase',
        items: [
          {
            label: 'Erase the Health Log',
            danger: true,
            text: `Delete every Health Log entry ${everywhere}. Your profile is not touched. This can’t be undone, so save a backup first if you might want it.`,
            actions: [
              {
                label: 'Erase the Health Log',
                danger: true,
                run: async () => {
                  close();
                  if (await A.askConfirm('Erase the Health Log?', `Every Health Log entry ${everywhere} will be deleted. This cannot be undone.`, 'Erase', true)) {
                    await L.eraseAll();
                    toast('Health Log erased.');
                  }
                },
              },
            ],
          },
        ].concat(account.erase),
      },
    ]);
    if (!d.open) d.showModal();
  }
  function loadScript(src) {
    if (src === 'js/log/sample.js' && L.sampleRecords) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const el = h('script', { src });
      el.onload = resolve;
      el.onerror = reject;
      document.head.append(el);
    });
  }
})();
