/* Health Log: what can be logged
 * Single source of truth for the log's forms, lists, charts, analytics and report.
 *
 * Every record is { id, kind, createdAt, updatedAt, deleted?, ...fields }.
 *   Things you track (kept over time): condition, med, supplement, tracker
 *   Things that happen (dated):        symptom, measure, lab, checkin, dose, track, appointment, illness, procedure, note
 * Dates: "YYYY-MM-DD", or "YYYY-MM-DDTHH:MM" for a time of day (local time, no zone).
 * Numbers and ratings are stored as strings, as in the Profile.
 */
(function () {
  const PHP = (window.PHP = window.PHP || {});
  const L = (PHP.log = PHP.log || {});

  const f1 = (n) => Math.round(n * 10) / 10;

  /* ---------- Metrics: vitals, measurements and labs ----------
   * units[0] is the unit charts and analytics use; toBase converts the others.
   * range is a typical adult range, shown as a band; a lab result's own range wins. Either end may be null.
   */
  const lbKg = { kg: (v) => v / 0.45359237 };
  const METRICS = [
    { k: 'bp', label: 'Blood pressure', group: 'vital', units: ['mmHg'], range: [90, 129], range2: [60, 84], pair: ['Top number', 'Bottom number'] },
    { k: 'pulse', label: 'Pulse', group: 'vital', units: ['bpm'], range: [60, 100] },
    { k: 'temp', label: 'Temperature', group: 'vital', units: ['°F', '°C'], toBase: { '°C': (v) => (v * 9) / 5 + 32 }, range: [97, 99.5] },
    { k: 'spo2', label: 'Oxygen level (SpO₂)', group: 'vital', units: ['%'], range: [95, 100] },
    { k: 'glucose', label: 'Blood sugar', group: 'vital', units: ['mg/dL', 'mmol/L'], toBase: { 'mmol/L': (v) => v * 18 }, range: [70, 139], context: ['Fasting', 'Before a meal', 'After a meal', 'Bedtime', 'Other'] },
    { k: 'resp', label: 'Breathing rate', group: 'vital', units: ['breaths/min'], range: [12, 20] },

    { k: 'peakflow', label: 'Peak flow', group: 'vital', units: ['L/min'] },

    { k: 'weight', label: 'Weight', group: 'measure', units: ['lb', 'kg'], toBase: lbKg },
    { k: 'bodyfat', label: 'Body fat', group: 'measure', units: ['%'] },
    { k: 'bmi', label: 'BMI', group: 'measure', units: [''], range: [18.5, 24.9] },
    // No longer offered for new entries; kept so earlier entries still show, chart and edit
    { k: 'waist', label: 'Waist', group: 'measure', units: ['in', 'cm'], toBase: { cm: (v) => v / 2.54 }, retired: true },

    { k: 'steps', label: 'Steps', group: 'activity', units: ['steps'], decimals: 0, meter: { max: 30000, step: 500, tickEvery: 10000 } },
    // Minutes add up over a day (several workouts); the kind of workout is the reading's `workout`
    { k: 'exercise', label: 'Exercise', group: 'activity', units: ['min'], decimals: 0, sum: true, meter: { max: 180, step: 5, tickEvery: 60 } },

    { k: 'a1c', label: 'A1c', group: 'lab', units: ['%'], range: [4, 5.6] },
    { k: 'chol', label: 'Total cholesterol', group: 'lab', units: ['mg/dL'], range: [null, 199] },
    { k: 'ldl', label: 'LDL cholesterol', group: 'lab', units: ['mg/dL'], range: [null, 99] },
    { k: 'hdl', label: 'HDL cholesterol', group: 'lab', units: ['mg/dL'], range: [40, null] },
    { k: 'trig', label: 'Triglycerides', group: 'lab', units: ['mg/dL'], range: [null, 149] },
    { k: 'egfr', label: 'eGFR (kidney function)', group: 'lab', units: ['mL/min'], range: [60, null] },
    { k: 'creat', label: 'Creatinine', group: 'lab', units: ['mg/dL'], range: [0.6, 1.3] },
    { k: 'tsh', label: 'TSH (thyroid)', group: 'lab', units: ['mIU/L'], range: [0.4, 4] },
    { k: 'inr', label: 'INR', group: 'lab', units: [''], range: [0.8, 1.2] },
    { k: 'hgb', label: 'Hemoglobin', group: 'lab', units: ['g/dL'], range: [12, 17.5] },
    { k: 'vitd', label: 'Vitamin D', group: 'lab', units: ['ng/mL'], range: [30, 100] },
    { k: 'b12', label: 'Vitamin B12', group: 'lab', units: ['pg/mL'], range: [200, 900] },
    { k: 'k', label: 'Potassium', group: 'lab', units: ['mmol/L'], range: [3.5, 5.1] },
    { k: 'na', label: 'Sodium', group: 'lab', units: ['mmol/L'], range: [135, 145] },
    { k: 'alt', label: 'ALT (liver)', group: 'lab', units: ['U/L'], range: [7, 56] },
    { k: 'psa', label: 'PSA', group: 'lab', units: ['ng/mL'], range: [null, 4] },
  ];
  L.METRICS = METRICS;
  L.metric = (k) => METRICS.find((m) => m.k === k);
  const metricsIn = (g) => METRICS.filter((m) => m.group === g);
  L.metricLabel = (rec) => {
    const m = L.metric(rec.metric);
    return m ? m.label : String(rec.metricOther || rec.name || '').trim() || 'Reading';
  };
  // The value in the metric's chart unit, or NaN
  L.toBase = (metricKey, value, unit) => {
    const n = parseFloat(value);
    if (!isFinite(n)) return NaN;
    const m = L.metric(metricKey);
    const conv = m && m.toBase && unit && m.toBase[unit];
    return conv ? f1(conv(n) * 10) / 10 : n;
  };
  // Typical range for a reading; a lab result's own low/high wins
  L.rangeFor = (rec, second) => {
    const own = [parseFloat(rec.low), parseFloat(rec.high)].map((x) => (isFinite(x) ? x : null));
    if (own[0] != null || own[1] != null) return own;
    const m = L.metric(rec.metric);
    if (!m) return null;
    if (m.k === 'glucose') return rec.context === 'Fasting' ? [70, 99] : m.range;
    return (second ? m.range2 : m.range) || null;
  };

  /* ---------- Shared choices ---------- */
  // Common symptoms, offered at set-up and as suggestions when typing
  const SYMPTOMS = ['Headache', 'Migraine', 'Dizziness', 'Fatigue', 'Nausea', 'Shortness of breath', 'Chest pain', 'Palpitations', 'Swelling in legs or ankles', 'Joint pain', 'Back pain', 'Stiffness', 'Numbness or tingling', 'Blurred vision', 'Excessive thirst', 'Frequent urination', 'Shakiness or sweating', 'Stomach pain', 'Heartburn', 'Bloating', 'Diarrhea', 'Constipation', 'Cough', 'Congestion', 'Sore throat', 'Fever', 'Rash', 'Itching', 'Anxiety', 'Panic attack', 'Low mood', 'Trouble sleeping', 'Brain fog'];
  L.SYMPTOMS = SYMPTOMS;
  const FREQ = ['Once daily', 'Twice daily', 'Three times daily', 'At bedtime', 'Every other day', 'Once weekly', 'As needed', 'Other'];
  const DOSE_UNITS = ['mg', 'mcg', 'g', 'mL', 'units', 'IU', 'Other'];
  const STATUS = ['Active', 'Managed', 'Resolved'];
  L.WORKOUTS = ['Walking', 'Running', 'Cycling', 'Swimming', 'Strength training', 'Yoga', 'Pilates', 'Stretching', 'Hiking', 'Dancing', 'Sports', 'Other'];
  const OUTCOMES = ['New prescription', 'Medication change', 'New diagnosis', 'Tests ordered', 'Referral', 'Follow-up visit'];

  const names = (kind) => () => L.recent ? L.recent(kind) : [];
  const itemsOf = (kinds) => () => (L.all ? L.all().filter((r) => kinds.includes(r.kind)) : []);
  // Select options that store an id or key but show a name
  const itemOpts = (kinds) => () => itemsOf(kinds)().map((r) => ({ v: r.id, t: r.name || 'Unnamed' }));
  // A retired metric is offered only to an entry that already uses it
  const metricOpts = (groups, current) => METRICS.filter((m) => groups.includes(m.group) && (!m.retired || m.k === current)).map((m) => ({ v: m.k, t: m.label })).concat({ v: 'Other', t: 'Something else' });
  // Readings come in three groups, each with its own name; an entry's group is its metric's (or _group, set when it is started)
  L.READING_GROUPS = [
    { id: 'vital', label: 'Vitals', one: 'Vitals', blurb: 'Blood pressure, pulse, temperature, oxygen, blood sugar' },
    { id: 'measure', label: 'Body measurements', one: 'Body measurement', blurb: 'Weight, body fat, BMI' },
    { id: 'activity', label: 'Activity', one: 'Activity', blurb: 'Steps and exercise' },
  ];
  L.readingGroup = (r) => r._group || (L.metric(r.metric) || {}).group || '';
  const groupsFor = (v) => {
    const g = L.readingGroup(v);
    return g && g !== 'any' ? [g] : ['vital', 'measure', 'activity'];
  };
  const itemName = (id) => {
    const r = L.get && L.get(id);
    return (r && r.name) || '';
  };
  L.itemName = itemName;

  // Providers to offer on an appointment: the Profile's Providers (current first, with their office and
  // address as the location), then anyone from earlier appointments. Read only; nothing is copied into the Profile.
  const addr = (p) => [p.office, [p.street, p.unit].filter(Boolean).join(' '), [p.city, PHP.ov(p, 'state')].filter(Boolean).join(', '), p.zip].filter((x) => PHP.isFilled(x)).join(', ').replace(/, (\d{5})/, ' $1');
  L.knownProviders = () => {
    const out = new Map();
    const add = (name, place) => {
      const n = String(name || '').trim();
      if (n && !out.has(n.toLowerCase())) out.set(n.toLowerCase(), { name: n, place: place || '' });
      else if (n && place && !out.get(n.toLowerCase()).place) out.get(n.toLowerCase()).place = place;
    };
    const fromProfile = PHP.providers && PHP.getState && PHP.getState() ? PHP.providers().slice().sort((a, b) => Number(PHP.isCurrent(b)) - Number(PHP.isCurrent(a))) : [];
    fromProfile.forEach((p) => add(PHP.providerName(p) || p.office, addr(p)));
    (L.all ? L.all() : [])
      .filter((r) => r.kind === 'appointment')
      .sort((a, b) => (String(a.at) < String(b.at) ? 1 : -1))
      .forEach((r) => add(PHP.ov(r, 'provider'), r.place));
    return [...out.values()];
  };
  // The Profile's conditions (Medical History) and medications, current first. Read only, as suggestions.
  const PROFILE_SECTION = { condition: 'conditions', med: 'meds', supplement: 'meds' };
  L.profileItems = (kind) => {
    const st = PHP.getState && PHP.getState();
    const d = st && st.data && st.data[PROFILE_SECTION[kind]];
    const list = ((d && d.lists && d.lists.main) || []).filter((e) => PHP.isFilled(e.name));
    return list.slice().sort((a, b) => Number(PHP.isCurrent(b)) - Number(PHP.isCurrent(a)));
  };
  const nameOpts = (kind) => (v) => {
    const names = [...new Set(L.profileItems(kind).map((e) => String(e.name).trim()))];
    if (PHP.isFilled(v.name) && v.name !== 'Other' && !names.includes(v.name)) names.push(v.name);
    return names.concat('Other');
  };
  // A name box that is a dropdown of the Profile's entries (Other to type one), or a text box when it has none
  const linkedName = (kind, label, opts) => [
    { k: 'name', label, type: 'text', w: 'full', showIf: () => !L.profileItems(kind).length, ...opts },
    { k: 'name', label, type: 'select', w: 'full', linked: true, opts: nameOpts(kind), showIf: () => L.profileItems(kind).length > 0 },
  ];
  L.linkedName = linkedName;
  const fullDay = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) ? d : '');
  const pick = (list, v) => (!PHP.isFilled(v) ? {} : list.includes(v) ? { v } : { v: 'Other', other: v });
  // Picking one fills in what the Profile knows, leaving anything already typed
  L.profileFill = (kind) => (e, k) => {
    if (k !== 'name') return null;
    const p = L.profileItems(kind).find((x) => String(x.name).trim() === PHP.ov(e, 'name'));
    if (!p) return null;
    const out = {};
    const put = (key, v) => PHP.isFilled(v) && !PHP.isFilled(e[key]) && (out[key] = v);
    const current = PHP.isCurrent(p);
    if (kind === 'condition') {
      put('status', current ? 'Active' : 'Resolved');
      put('at', fullDay(p.diagnosed));
      if (!current) put('end', fullDay(p.resolved));
    } else {
      put('strength', p.strength);
      const u = pick(DOSE_UNITS, p.unit);
      put('unit', u.v);
      put('unitOther', u.other);
      const f = pick(FREQ, p.freq === 'Other' ? p.freqOther : p.freq);
      put('freq', f.v);
      put('freqOther', f.other);
      put('purpose', p.prnFor);
      if (kind === 'med') put('by', p.prescriber);
      put('at', fullDay(p.start));
      if (!current) {
        put('end', fullDay(p.end));
        if (kind === 'med') put('reason', p.reason);
      }
    }
    return out;
  };
  L.findProvider = (name) => L.knownProviders().find((p) => p.name.toLowerCase() === String(name || '').trim().toLowerCase());
  L.providerOpts = (v) => {
    const names = L.knownProviders().map((p) => p.name);
    if (PHP.isFilled(v.provider) && v.provider !== 'Other' && !names.includes(v.provider)) names.push(v.provider);
    return names.concat('Other');
  };

  // Fields use the Profile's field types (js/fields.js) plus datetime, day and rating
  const notes = { k: 'notes', label: 'Notes', type: 'long', w: 'full' };
  // Date and time: a "Today" checkbox first; unticked, a date and a time of day or exact time (whenField in js/fields.js).
  // A new entry starts with Today ticked, unless start is 'other' (an exact date and time, for appointments)
  const when = (label, opts) => ({ k: 'at', label: label || 'When', type: 'datetime', w: 'full', ...opts });
  L.PARTS = [
    ['Morning', '09:00'],
    ['Afternoon', '14:00'],
    ['Evening', '19:00'],
    ['Night', '23:00'],
  ];
  const doseFields = [
    { k: 'strength', label: 'Strength', type: 'number', w: 'third', ph: 'e.g. 10' },
    { k: 'unit', label: 'Unit', type: 'select', opts: DOSE_UNITS, w: 'third' },
    { k: 'freq', label: 'How often', type: 'select', opts: FREQ, w: 'third' },
  ];
  L.doseText = (r) => [[r.strength, r.strength && PHP.ov(r, 'unit')].filter((x) => PHP.isFilled(x)).join(' '), PHP.ov(r, 'freq')].filter(Boolean).join(', ');

  const range = (a, b) => (a || b ? [a ? PHP.fmtDate(a) : '?', b ? PHP.fmtDate(b) : 'now'].join(' – ') : '');
  // "Nov 19, 2026", "Nov 19, 2026, morning", "Nov 19, 2026, 2:15 pm"
  L.fmtWhen = (at, part) => {
    if (!at) return '';
    const [d, t] = String(at).split('T');
    if (!t) return PHP.fmtDate(d);
    if (part) return `${PHP.fmtDate(d)}, ${part.toLowerCase()}`;
    const [hh, mm] = t.split(':').map(Number);
    const ampm = hh >= 12 ? 'pm' : 'am';
    return `${PHP.fmtDate(d)}, ${((hh + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${ampm}`;
  };
  const sev = (r) => (PHP.isFilled(r.severity) ? `severity ${r.severity}/10` : '');

  /* ---------- Kinds ----------
   * track: true for things kept over time (listed under "Things I track"); others are dated entries.
   * date(r) is the day an entry belongs to. title/sub describe it in lists.
   */
  const KINDS = [
    {
      id: 'symptom',
      label: 'Symptom',
      blurb: 'Headache, dizziness, pain, fatigue',
      fields: [
        { k: 'name', label: 'Symptom', type: 'text', w: 'full', suggest: () => [...new Set(names('symptom')().concat(SYMPTOMS))] },
        when('When', { parts: true }),
        { k: 'severity', label: 'How bad (0 = none, 10 = worst)', type: 'rating', w: 'full', ends: ['None', 'Worst'] },
        { k: 'duration', label: 'How long it lasted', type: 'text', w: 'half', ph: 'e.g. 2 hours' },
        { k: 'where', label: 'Where on the body', type: 'text', w: 'half' },
        notes,
      ],
      title: (r) => r.name || 'Symptom',
      sub: (r) => [L.fmtWhen(r.at, r.atPart), sev(r), r.duration].filter(Boolean).join(' · '),
    },
    {
      id: 'measure',
      label: 'Vitals or measurement',
      // "Vitals", "Body measurement" or "Activity", from the reading's group
      labelOf: (r) => (L.READING_GROUPS.find((g) => g.id === L.readingGroup(r)) || { one: 'Vitals or measurement' }).one,
      blurb: 'Blood pressure, pulse, blood sugar, weight',
      fields: [
        { k: 'metric', label: 'What you measured', type: 'select', w: 'full', noOther: true, redraw: true, opts: (v) => metricOpts(groupsFor(v), v.metric) },
        { k: 'metricOther', label: 'Name', type: 'text', w: 'full', showIf: (v) => v.metric === 'Other', suggest: () => (L.recent ? L.recent('measure', 'metricOther') : []) },
        when('When', { parts: true }),
        { k: 'value', label: 'Reading', type: 'number', w: 'third' },
        { k: 'value2', label: 'Bottom number', type: 'number', w: 'third', showIf: (v) => v.metric === 'bp' },
        { k: 'unit', label: 'Unit', type: 'select', w: 'third', noOther: true, opts: (v) => ((L.metric(v.metric) || {}).units || []).filter(Boolean), showIf: (v) => ((L.metric(v.metric) || {}).units || []).filter(Boolean).length > 1 },
        { k: 'unitOther', label: 'Unit', type: 'text', w: 'third', showIf: (v) => v.metric === 'Other' },
        { k: 'context', label: 'When was it taken', type: 'select', w: 'half', opts: (L.metric('glucose') || {}).context, showIf: (v) => v.metric === 'glucose' },
        { k: 'workout', label: 'Workout', type: 'select', w: 'half', opts: L.WORKOUTS, showIf: (v) => v.metric === 'exercise' },
        notes,
      ],
      title: (r) => (r.metric === 'exercise' && PHP.ov(r, 'workout')) || L.metricLabel(r),
      sub: (r) => [L.readingText(r), L.fmtWhen(r.at, r.atPart), r.context].filter(Boolean).join(' · '),
    },
    {
      id: 'checkin',
      label: 'Daily check-in',
      blurb: 'Mood, energy, stress, pain and sleep',
      fields: [
        { k: 'at', label: 'Day', type: 'day', w: 'full', today: true },
        { k: 'mood', label: 'Mood', type: 'slider', w: 'full', ends: ['Very low', 'Very good'] },
        { k: 'energy', label: 'Energy', type: 'slider', w: 'full', ends: ['None', 'Full of energy'] },
        { k: 'stress', label: 'Stress', type: 'slider', w: 'full', ends: ['None', 'Extreme'] },
        { k: 'pain', label: 'Pain', type: 'slider', w: 'full', ends: ['None', 'Worst'] },
        { k: 'painWhere', label: 'Where it hurts', type: 'text', w: 'full', showIf: (v) => PHP.isFilled(v.pain) && v.pain !== '0' },
        { k: 'sleepHours', label: 'Hours slept last night', type: 'slider', w: 'full', max: 12, step: 0.5, tickEvery: 2, unit: 'h' },
        { k: 'sleepQuality', label: 'Sleep quality', type: 'slider', w: 'full', ends: ['Very poor', 'Very good'] },
        notes,
      ],
      title: () => 'Daily check-in',
      sub: (r) => [PHP.fmtDate(r.at), ...CHECKIN.filter((c) => PHP.isFilled(r[c.k])).map((c) => `${c.short} ${r[c.k]}${c.unit ? ' ' + c.unit : ''}`)].join(' · '),
    },
    {
      id: 'dose',
      label: 'Medication or supplement change',
      blurb: 'A new dose, or how often you take it',
      fields: [
        { k: 'item', label: 'Medication or supplement', type: 'select', w: 'full', opts: itemOpts(['med', 'supplement']) },
        { k: 'at', label: 'Changed on', type: 'day', w: 'full', today: true },
        ...doseFields,
        { k: 'why', label: 'Why it changed', type: 'text', w: 'full' },
      ],
      title: (r) => `${itemName(r.item) || 'Medication'}: dose changed`,
      sub: (r) => [L.doseText(r), PHP.fmtDate(r.at), r.why].filter(Boolean).join(' · '),
    },
    {
      id: 'track',
      label: 'Tracker entry',
      blurb: 'A value for something you track yourself',
      fields: [
        { k: 'item', label: 'Tracker', type: 'select', w: 'full', redraw: true, opts: itemOpts(['tracker']) },
        when('When', { parts: true }),
        { k: 'value', label: 'Value', type: 'number', w: 'half', showIf: (v) => ['Number', 'Count'].includes(trackerType(v.item)) },
        { k: 'value', label: 'Rating', type: 'rating', w: 'full', showIf: (v) => trackerType(v.item) === 'Rating (0–10)' },
        { k: 'value', label: 'Answer', type: 'select', opts: ['Yes', 'No'], w: 'half', showIf: (v) => trackerType(v.item) === 'Yes or no' },
        notes,
      ],
      title: (r) => itemName(r.item) || 'Tracker',
      // "1 cup", "2 cups"
      sub: (r) => [PHP.isFilled(r.value) ? r.value + (trackerUnit(r.item) ? ' ' + (r.value === '1' ? trackerUnit(r.item).replace(/s$/, '') : trackerUnit(r.item)) : '') : '', L.fmtWhen(r.at, r.atPart)].filter(Boolean).join(' · '),
    },
    {
      id: 'appointment',
      label: 'Appointment',
      blurb: 'Who you saw and what came of it',
      fields: [
        when('Date', { start: 'other' }),
        // A dropdown of known providers (with Other to type one), or a text box when none are known yet
        { k: 'provider', label: 'Who you saw', type: 'select', w: 'half', opts: (v) => L.providerOpts(v), showIf: () => L.knownProviders().length > 0 },
        { k: 'provider', label: 'Who you saw', type: 'text', w: 'half', showIf: () => !L.knownProviders().length },
        { k: 'place', label: 'Location', type: 'text', w: 'half', suggest: () => [...new Set(L.knownProviders().map((p) => p.place).filter(Boolean).concat(L.recent ? L.recent('appointment', 'place') : []))] },
        { k: 'reason', label: 'Reason for the visit', type: 'text', w: 'full' },
        { k: 'outcomes', label: 'From this visit', type: 'checklist', w: 'full', items: OUTCOMES.map((o, i) => ({ k: 'o' + i, label: o })) },
        { k: 'followUp', label: 'Next visit', type: 'day', w: 'half' },
        notes,
      ],
      // Picking a provider fills in Location with their office and address, unless a location was typed
      autofill: (e, k) => {
        if (k !== 'provider' && k !== 'providerOther') return null;
        const p = L.findProvider(PHP.ov(e, 'provider'));
        const place = (p && p.place) || '';
        if (PHP.isFilled(e.place) && e.place !== e._autoPlace) return null;
        e._autoPlace = place;
        return { place };
      },
      title: (r) => PHP.ov(r, 'provider') || r.place || 'Appointment',
      sub: (r) => [L.fmtWhen(r.at, r.atPart), PHP.ov(r, 'provider') && r.place, r.reason].filter(Boolean).join(' · '),
    },
    {
      id: 'lab',
      label: 'Lab result',
      blurb: 'Blood work and other tests',
      fields: [
        { k: 'metric', label: 'Test', type: 'select', w: 'full', noOther: true, redraw: true, opts: (v) => metricOpts(['lab'], v.metric) },
        { k: 'metricOther', label: 'Test name', type: 'text', w: 'full', showIf: (v) => v.metric === 'Other', suggest: () => L.recent ? L.recent('lab', 'metricOther') : [] },
        { k: 'at', label: 'Date of the test', type: 'day', w: 'full', today: true },
        { k: 'value', label: 'Result', type: 'number', w: 'third' },
        { k: 'unit', label: 'Unit', type: 'text', w: 'third', ph: 'e.g. mg/dL' },
        { k: 'low', label: 'Normal from', type: 'number', w: 'third' },
        { k: 'high', label: 'Normal up to', type: 'number', w: 'third' },
        { k: 'textResult', label: 'Or a written result', type: 'text', w: 'full', ph: 'e.g. negative' },
        notes,
      ],
      title: (r) => L.metricLabel(r),
      sub: (r) => [L.readingText(r) || r.textResult, PHP.fmtDate(r.at)].filter(Boolean).join(' · '),
    },
    {
      id: 'illness',
      label: 'Illness',
      blurb: 'A cold, flu, infection or flare-up',
      fields: [
        { k: 'name', label: 'Illness', type: 'text', w: 'full', suggest: names('illness') },
        { k: 'at', label: 'Started', type: 'day', w: 'full', today: true },
        { k: 'end', label: 'Got better', type: 'day', w: 'half' },
        { k: 'severity', label: 'How bad at its worst', type: 'rating', w: 'full', ends: ['Mild', 'Severe'] },
        notes,
      ],
      title: (r) => r.name || 'Illness',
      sub: (r) => [range(r.at, r.end), sev(r)].filter(Boolean).join(' · '),
    },
    {
      id: 'procedure',
      label: 'Procedure',
      blurb: 'Surgery, scan, injection or test',
      fields: [
        { k: 'name', label: 'Procedure', type: 'text', w: 'full', suggest: names('procedure') },
        { k: 'at', label: 'Date', type: 'day', w: 'full', today: true },
        { k: 'where', label: 'Where', type: 'text', w: 'half' },
        { k: 'result', label: 'Result or outcome', type: 'long', w: 'full' },
        notes,
      ],
      title: (r) => r.name || 'Procedure',
      sub: (r) => [PHP.fmtDate(r.at), r.where].filter(Boolean).join(' · '),
    },
    {
      id: 'note',
      label: 'Note',
      blurb: 'Anything else worth remembering',
      fields: [when('When', { parts: true }), { k: 'text', label: 'Note', type: 'long', w: 'full' }],
      title: (r) => String(r.text || '').split('\n')[0].slice(0, 70) || 'Note',
      sub: (r) => L.fmtWhen(r.at, r.atPart),
    },

    // Things you track
    {
      id: 'condition',
      label: 'Condition or diagnosis',
      track: true,
      blurb: 'Diabetes, high blood pressure, arthritis',
      fields: [
        ...linkedName('condition', 'Condition', { suggest: names('condition') }),
        { k: 'status', label: 'Status', type: 'select', opts: STATUS, w: 'half' },
        { k: 'at', label: 'Diagnosed', type: 'day', w: 'half' },
        { k: 'end', label: 'Resolved', type: 'day', w: 'half', showIf: (v) => v.status === 'Resolved' },
        { k: 'by', label: 'Diagnosed by', type: 'text', w: 'half' },
        notes,
      ],
      autofill: L.profileFill('condition'),
      title: (r) => r.name || 'Condition',
      sub: (r) => [r.status, r.at && 'since ' + PHP.fmtDate(r.at)].filter(Boolean).join(' · '),
      current: (r) => r.status !== 'Resolved',
    },
    {
      id: 'med',
      label: 'Medication',
      track: true,
      blurb: 'Prescriptions and over-the-counter medicines',
      fields: [
        ...linkedName('med', 'Medication', { suggest: names('med') }),
        ...doseFields,
        { k: 'purpose', label: 'What it is for', type: 'text', w: 'half' },
        { k: 'by', label: 'Prescribed by', type: 'text', w: 'half' },
        { k: 'at', label: 'Started', type: 'day', w: 'half' },
        { k: 'end', label: 'Stopped', type: 'day', w: 'half' },
        { k: 'reason', label: 'Why you stopped', type: 'text', w: 'full', showIf: (v) => PHP.isFilled(v.end) },
        notes,
      ],
      autofill: L.profileFill('med'),
      title: (r) => r.name || 'Medication',
      sub: (r) => [L.doseText(L.currentDose(r)), range(r.at, r.end)].filter(Boolean).join(' · '),
      current: (r) => !PHP.isFilled(r.end) || r.end > PHP.todayISO(),
    },
    {
      id: 'supplement',
      label: 'Supplement',
      track: true,
      blurb: 'Vitamins, minerals, herbs',
      fields: [
        ...linkedName('supplement', 'Supplement', { suggest: names('supplement') }),
        ...doseFields,
        { k: 'purpose', label: 'What it is for', type: 'text', w: 'full' },
        { k: 'at', label: 'Started', type: 'day', w: 'half' },
        { k: 'end', label: 'Stopped', type: 'day', w: 'half' },
        notes,
      ],
      autofill: L.profileFill('supplement'),
      title: (r) => r.name || 'Supplement',
      sub: (r) => [L.doseText(L.currentDose(r)), range(r.at, r.end)].filter(Boolean).join(' · '),
      current: (r) => !PHP.isFilled(r.end) || r.end > PHP.todayISO(),
    },
    {
      id: 'tracker',
      label: 'Custom tracker',
      track: true,
      blurb: 'Coffee, alcohol, exercise, anything you choose',
      fields: [
        { k: 'name', label: 'What to track', type: 'text', w: 'full', ph: 'e.g. Coffee, Alcohol, Walk' },
        { k: 'ttype', label: 'Kind of answer', type: 'select', opts: ['Yes or no', 'Count', 'Number', 'Rating (0–10)'], w: 'half' },
        { k: 'unit', label: 'Unit', type: 'text', w: 'half', ph: 'e.g. cups, minutes', showIf: (v) => ['Count', 'Number'].includes(v.ttype) },
        notes,
      ],
      title: (r) => r.name || 'Tracker',
      sub: (r) => [r.ttype, r.unit].filter(Boolean).join(' · '),
      current: (r) => !r.archived,
    },
  ];
  L.KINDS = KINDS;
  L.kind = (id) => KINDS.find((k) => k.id === id);
  // An entry's kind name, e.g. "Vitals" or "Body measurement" for a reading
  L.kindLabel = (r) => {
    const K = L.kind(r.kind);
    return (K.labelOf && K.labelOf(r)) || K.label;
  };

  // Daily check-in questions, in the order they appear in charts and analytics
  const CHECKIN = [
    { k: 'mood', label: 'Mood', short: 'Mood', max: 10 },
    { k: 'energy', label: 'Energy', short: 'Energy', max: 10 },
    { k: 'stress', label: 'Stress', short: 'Stress', max: 10 },
    { k: 'pain', label: 'Pain', short: 'Pain', max: 10 },
    { k: 'sleepHours', label: 'Hours slept', short: 'Slept', unit: 'h' },
    { k: 'sleepQuality', label: 'Sleep quality', short: 'Sleep quality', max: 10 },
  ];
  L.CHECKIN = CHECKIN;

  function trackerType(id) {
    const r = L.get && L.get(id);
    return (r && r.ttype) || 'Number';
  }
  function trackerUnit(id) {
    const r = L.get && L.get(id);
    return (r && r.unit) || '';
  }
  L.trackerType = trackerType;

  L.readingText = (r) => {
    if (!PHP.isFilled(r.value)) return '';
    const m = L.metric(r.metric);
    const unit = r.metric === 'Other' ? r.unitOther : r.unit || (m && m.units[0]) || '';
    const v = r.metric === 'bp' && PHP.isFilled(r.value2) ? `${r.value}/${r.value2}` : r.value;
    return [v, unit].filter(Boolean).join(' ');
  };

  // A medication's dose today: the latest change on or before today, else what was entered when it was added
  L.currentDose = (item, day) => {
    const d = day || PHP.todayISO();
    const changes = (L.all ? L.all() : []).filter((r) => r.kind === 'dose' && r.item === item.id && r.at && r.at <= d).sort((a, b) => (a.at < b.at ? -1 : 1));
    return changes.length ? changes[changes.length - 1] : item;
  };

  // Day an entry belongs to
  L.dayOf = (r) => String(r.at || '').slice(0, 10);
})();
