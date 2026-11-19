/* Health Log: focuses (what someone mainly wants to keep track of)
 * Chosen once when the log first opens, changeable in Settings. A focus shapes the log without changing how
 * anything is stored:
 *   shortcuts  readings that get a tile on Today (one tap opens a ready-filled entry)
 *   daily      what Today reminds about when it hasn't been logged yet today
 *   checkin    which check-in questions Today asks (the full check-in is still in "+ Log something")
 *   symptoms   symptoms suggested at set-up; the ones chosen get a tile on Today (two taps: tile, then how bad)
 *   series     what Trends and Insights put first
 * The choice is kept as one record of kind "prefs" (id "prefs"), so it syncs and is encrypted like any entry.
 */
(function () {
  const PHP = window.PHP;
  const L = PHP.log;

  const bp = { kind: 'measure', metric: 'bp', unit: 'mmHg' };
  const glucose = (context) => ({ kind: 'measure', metric: 'glucose', unit: 'mg/dL', context });
  const isMetric = (m) => (r) => r.kind === 'measure' && r.metric === m;

  L.FOCUSES = [
    {
      id: 'heart',
      label: 'Heart and blood pressure',
      blurb: 'Blood pressure, pulse and weight, with your medications.',
      shortcuts: [{ label: 'Blood pressure', tpl: bp }, { label: 'Pulse', tpl: { kind: 'measure', metric: 'pulse', unit: 'bpm' } }, { label: 'Weight', tpl: { kind: 'measure', metric: 'weight', unit: 'lb' } }],
      daily: [{ label: 'Blood pressure', match: isMetric('bp'), tpl: bp }],
      checkin: ['energy', 'stress', 'sleepHours'],
      symptoms: ['Chest pain', 'Shortness of breath', 'Palpitations', 'Dizziness', 'Swelling in legs or ankles', 'Fatigue'],
      series: ['m:bp', 'm:bp2', 'm:pulse', 'm:weight'],
    },
    {
      id: 'diabetes',
      label: 'Diabetes and blood sugar',
      blurb: 'Blood sugar before and after meals, A1c and weight.',
      shortcuts: [{ label: 'Blood sugar, fasting', tpl: glucose('Fasting') }, { label: 'Blood sugar, after a meal', tpl: glucose('After a meal') }, { label: 'Weight', tpl: { kind: 'measure', metric: 'weight', unit: 'lb' } }, { label: 'A1c result', tpl: { kind: 'lab', metric: 'a1c', unit: '%' } }],
      daily: [{ label: 'Blood sugar', match: isMetric('glucose'), tpl: glucose('Fasting') }],
      checkin: ['energy', 'mood', 'sleepHours'],
      symptoms: ['Shakiness or sweating', 'Excessive thirst', 'Frequent urination', 'Blurred vision', 'Numbness or tingling', 'Fatigue'],
      series: ['m:glucose', 'lab:a1c', 'm:weight'],
    },
    {
      id: 'pain',
      label: 'Pain, migraines and arthritis',
      blurb: 'When pain comes, how bad it is, and how it changes.',
      shortcuts: [],
      daily: [],
      checkin: ['mood', 'stress', 'pain', 'sleepHours', 'sleepQuality'],
      symptoms: ['Headache', 'Migraine', 'Joint pain', 'Back pain', 'Stiffness', 'Nausea'],
      series: ['c:pain', 'sy:headache', 'sy:migraine', 'sy:joint pain', 'sy:back pain', 'c:sleepHours'],
    },
    {
      id: 'mood',
      label: 'Mood, sleep and mental health',
      blurb: 'How you feel day to day and how you sleep.',
      shortcuts: [],
      daily: [],
      checkin: ['mood', 'energy', 'stress', 'sleepHours', 'sleepQuality'],
      symptoms: ['Anxiety', 'Panic attack', 'Low mood', 'Trouble sleeping', 'Fatigue', 'Brain fog'],
      series: ['c:mood', 'c:sleepHours', 'c:sleepQuality', 'c:energy', 'c:stress'],
    },
  ];
  L.focus = (id) => L.FOCUSES.find((f) => f.id === id);
  // Symptoms the chosen focuses suggest, without repeats
  L.suggestedSymptoms = (ids) => [...new Set(ids.map(L.focus).filter(Boolean).flatMap((f) => f.symptoms))];

  /* ---------- The saved choice ---------- */
  const DEFAULTS = { focuses: [], symptoms: [], simple: true, setupDone: false };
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

  // Series the chosen symptoms add (so Trends and Insights put them first too)
  L.focusSeries = () => [...new Set(L.chosen().flatMap((f) => f.series).concat(L.prefs().symptoms.map((n) => 'sy:' + n.toLowerCase())))];

  // Shortcuts for Today: the focuses' readings, then each symptom chosen at set-up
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
    L.prefs().symptoms.forEach((name) => {
      if (seen.has(name)) return;
      seen.add(name);
      out.push({ label: name, symptom: name });
    });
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
