/* Health Log: focuses (what someone mainly wants to keep track of)
 * Chosen once when the log first opens, changeable in Settings. A focus shapes the log without changing how
 * anything is stored:
 *   shortcuts  big buttons on Today (one tap opens a ready-filled entry, or logs a tracker straight away)
 *   daily      what Today reminds about when it hasn't been logged yet today
 *   checkin    which check-in questions Today asks (the full check-in is still in "+ Log something")
 *   trackers   custom trackers offered at set-up, the usual suspects Insights then checks
 *   series     what Trends and Insights put first
 * The choice is kept as one record of kind "prefs" (id "prefs"), so it syncs and is encrypted like any entry.
 */
(function () {
  const PHP = window.PHP;
  const L = PHP.log;

  const bp = { kind: 'measure', metric: 'bp', unit: 'mmHg' };
  const glucose = (context) => ({ kind: 'measure', metric: 'glucose', unit: 'mg/dL', context });
  const symptom = (name) => ({ label: name, tpl: { kind: 'symptom', name } });
  const isMetric = (m) => (r) => r.kind === 'measure' && r.metric === m;

  L.FOCUSES = [
    {
      id: 'heart',
      label: 'Heart and blood pressure',
      blurb: 'Blood pressure, pulse and weight, with your medications.',
      shortcuts: [{ label: 'Blood pressure', tpl: bp }, { label: 'Pulse', tpl: { kind: 'measure', metric: 'pulse', unit: 'bpm' } }, { label: 'Weight', tpl: { kind: 'measure', metric: 'weight', unit: 'lb' } }, symptom('Dizziness')],
      daily: [{ label: 'Blood pressure', match: isMetric('bp'), tpl: bp }],
      checkin: ['energy', 'stress', 'sleepHours'],
      trackers: [
        { name: 'Exercise', ttype: 'Number', unit: 'minutes' },
        { name: 'Salty meal', ttype: 'Yes or no' },
        { name: 'Alcohol', ttype: 'Yes or no' },
      ],
      series: ['m:bp', 'm:bp2', 'm:pulse', 'm:weight'],
    },
    {
      id: 'diabetes',
      label: 'Diabetes and blood sugar',
      blurb: 'Blood sugar before and after meals, A1c and weight.',
      shortcuts: [{ label: 'Blood sugar, fasting', tpl: glucose('Fasting') }, { label: 'Blood sugar, after a meal', tpl: glucose('After a meal') }, { label: 'Weight', tpl: { kind: 'measure', metric: 'weight', unit: 'lb' } }, { label: 'A1c result', tpl: { kind: 'lab', metric: 'a1c', unit: '%' } }],
      daily: [{ label: 'Blood sugar', match: isMetric('glucose'), tpl: glucose('Fasting') }],
      checkin: ['energy', 'mood', 'sleepHours'],
      trackers: [
        { name: 'Exercise', ttype: 'Number', unit: 'minutes' },
        { name: 'Sweet or starchy meal', ttype: 'Yes or no' },
        { name: 'Skipped meal', ttype: 'Yes or no' },
      ],
      series: ['m:glucose', 'lab:a1c', 'm:weight'],
    },
    {
      id: 'pain',
      label: 'Pain, migraines and arthritis',
      blurb: 'When pain comes, how bad it is, and what tends to set it off.',
      shortcuts: [symptom('Headache'), symptom('Migraine'), symptom('Joint pain'), symptom('Back pain')],
      daily: [],
      checkin: ['mood', 'stress', 'pain', 'sleepHours', 'sleepQuality'],
      trackers: [
        { name: 'Alcohol', ttype: 'Yes or no' },
        { name: 'Caffeine', ttype: 'Count', unit: 'cups' },
        { name: 'Skipped meal', ttype: 'Yes or no' },
        { name: 'Screen time', ttype: 'Number', unit: 'hours' },
      ],
      series: ['c:pain', 'sy:headache', 'sy:migraine', 'sy:joint pain', 'sy:back pain', 'c:sleepHours'],
    },
    {
      id: 'mood',
      label: 'Mood, sleep and mental health',
      blurb: 'How you feel day to day, how you sleep, and what helps.',
      shortcuts: [symptom('Anxiety'), symptom('Low mood'), symptom('Trouble sleeping')],
      daily: [],
      checkin: ['mood', 'energy', 'stress', 'sleepHours', 'sleepQuality'],
      trackers: [
        { name: 'Exercise', ttype: 'Number', unit: 'minutes' },
        { name: 'Time outdoors', ttype: 'Number', unit: 'minutes' },
        { name: 'Caffeine', ttype: 'Count', unit: 'cups' },
        { name: 'Alcohol', ttype: 'Yes or no' },
      ],
      series: ['c:mood', 'c:sleepHours', 'c:sleepQuality', 'c:energy', 'c:stress'],
    },
  ];
  L.focus = (id) => L.FOCUSES.find((f) => f.id === id);

  /* ---------- The saved choice ---------- */
  const DEFAULTS = { focuses: [], simple: true, setupDone: false };
  L.prefs = () => ({ ...DEFAULTS, ...((L.raw && L.raw('prefs') && !L.raw('prefs').deleted && L.raw('prefs')) || {}) });
  L.setPrefs = async (patch) => {
    const p = { ...L.prefs(), ...patch, id: 'prefs', kind: 'prefs' };
    // Settings are never "undone" with an entry's Undo, and save even when the log is read-only
    const ro = L.readOnly;
    L.readOnly = false;
    try {
      await L.save(p, { undoable: false });
    } finally {
      L.readOnly = ro;
    }
  };
  L.chosen = () => L.prefs().focuses.map(L.focus).filter(Boolean);

  // Check-in questions for the chosen focuses, in the usual order; all of them with no focus
  L.checkinKeys = () => {
    const want = new Set(L.chosen().flatMap((f) => f.checkin));
    return want.size ? L.CHECKIN.map((c) => c.k).filter((k) => want.has(k)) : L.CHECKIN.map((c) => c.k);
  };
  // Series the chosen focuses care about, in order
  L.focusSeries = () => [...new Set(L.chosen().flatMap((f) => f.series))];

  // A tracker by name (the focus suggests names; the person may already have one)
  L.trackerNamed = (name) => L.byKind('tracker').find((t) => String(t.name || '').trim().toLowerCase() === name.toLowerCase());

  // Shortcuts for Today: the focuses' own, then their trackers, without repeats
  L.shortcuts = () => {
    const out = [];
    const seen = new Set();
    L.chosen().forEach((f) =>
      f.shortcuts.forEach((s) => {
        if (seen.has(s.label)) return;
        seen.add(s.label);
        out.push(s);
      })
    );
    L.chosen().forEach((f) =>
      f.trackers.forEach((t) => {
        const tr = L.trackerNamed(t.name);
        if (!tr || seen.has(tr.name)) return;
        seen.add(tr.name);
        out.push({ label: tr.name, tracker: tr });
      })
    );
    return out;
  };

  // What the focuses usually log each day that hasn't been logged today
  L.notYetToday = () => {
    const day = PHP.todayISO();
    const todays = L.all().filter((r) => L.dayOf(r) === day);
    const out = [];
    const seen = new Set();
    L.chosen().forEach((f) =>
      f.daily.forEach((d) => {
        if (seen.has(d.label) || todays.some(d.match)) return;
        seen.add(d.label);
        out.push(d);
      })
    );
    return out;
  };
})();
