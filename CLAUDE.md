# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Personal Health Profile: a static, offline-capable web app where people record their health information and export it as a PDF for appointments. Plain HTML/CSS/JS with no framework, build step, package manager or backend. All user data lives in the browser's `localStorage`; nothing is sent anywhere. Deployed with GitHub Pages from `main` (root folder) at https://masonnicoletti.github.io/personal-health-profile/.

## Commands

```
python3 -m http.server 8765      # run locally, then open http://localhost:8765
```

- `http://localhost:8765/#form` opens the form directly, skipping the home screen.
- There is no build or lint step.

Browser tests (headless Chrome via `puppeteer-core`, which uses the installed Chrome; set `CHROME_PATH` if it isn't in the default place):

```
cd tests && npm install          # first time only
npm test                         # serves the app on a free port and runs every *.test.js
npm test -- form                 # only test files whose name contains "form"
BASE_URL=http://localhost:8765/ node form.test.js   # one file against a server you started yourself
npm run icons                    # regenerate icons/ from the SVG in tools/make-icons.js
```

- `log.test.js`: the Health Log in the browser (device-only mode). `log-sync.test.js`: accounts and sync across several devices on a fake backend. `log-analytics.test.js` and `log-crypto.test.js`: analytics and encryption in Node. `cloud-live.test.js`: against a real Supabase project, skipped unless `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_KEY` are set.
- `form.test.js`: sections, fields, checklists, autofill, migration of old saved data, PDF generation. `home.test.js`: home screen, tutorial, Settings, erase confirmation. `offline.test.js`: manifest, service worker, offline use, install tip, backup reminder.
- Each file prints PASS/FAIL lines and exits non-zero on any failure. Screenshots and a sample PDF are written to `tests/out/` (gitignored) for checking by eye.
- Tests reach into the page through `PHP._debug.state` (live state) and `PHP.buildPdf(state, ids, { save: false })`. Timing matters: `<dialog>` close events are asynchronous, so wait briefly before asserting what a closed dialog led to.
- When changing fields or sections, update the matching assertions (labels, section order, migration cases) and `js/sample.js`.
- `js/sample.js` (a fictional, fully filled profile) is not loaded by the app. Tests load it with `useSample(page)` from `tests/env.js`. To see it in a browser, run this in the console: `s=document.createElement('script');s.src='js/sample.js';s.onload=()=>{localStorage.setItem('php.profile.v1',JSON.stringify(PHP.sampleData()));location.reload()};document.head.append(s)`
- A push to `main` is live for testers within minutes. Commit locally, then confirm with the user before pushing.

## Architecture

Scripts live in `js/` (except `sw.js`, which must stay at the root to control the whole site) and load in order from `index.html`, sharing one global namespace, `window.PHP`: `vendor/` (jsPDF 2.5.1 + AutoTable 3.8.2, kept local so the app works offline) → `schema.js` → `pdf.js` → `core.js` → `fields.js` → `sections.js` → `screens.js` → `pdf-panel.js` → `main.js`. `sample.js` is not loaded by the app.

**`js/schema.js` is the single source of truth.** `PHP.SECTIONS` declares every section and field. The form (the app files below) and the PDF (`js/pdf.js`) are both generated from it, so adding, removing or renaming a field is normally a schema-only change. It also holds the shared data helpers (`fieldFilled`, `fieldText`, `entryHasData`, `sectionHasData`, `outputCols`) and `PHP.migrate`.

- **Section kinds:**
  - `profile`: a single record of `fields`.
  - `list`: repeating entries, configured on `list`. Options:
    - `kind: 'history'` with `sortBy`: newest first.
    - `split: 'current'`: Current and Past groups, driven by a `current` checkbox field that has `meta: true` and `defaultOn: true` and comes first in the fields.
    - `questionnaire`: Medical History's condition checklist; each checked item becomes an entry linked by `e.q`.
    - `choices`: Allergies; the whole section is a checklist whose entries carry `q`, and `'Other'` allows several.
    - `noneLabel`: a "No known …" checkbox.
- **Field types:** `text`, `long`, `date`, `phone`, `number` (optional `unit`), `height`, `select`, `check`, `checklist`, `heading`, `group` (a repeating set of sub-fields stored as an array on the entry, e.g. a relative's conditions; `format(item)` controls its PDF text).
  - Field options: `showIf(values)` for conditional fields, `suggest()` for datalist suggestions, `pdfLabel` for a shorter PDF label.
  - `choices(values)` on a `text` field makes it a dropdown of names from another section, with Other to type one, whenever there are any (otherwise a plain text box). The value stays plain text, so earlier typed names show as their own choice. Used for Prescribed by and Pharmacy (Medications), Hospital or surgeon (Surgeries), Administered at (Immunizations), Hospital, Eye doctor and Dentist, from `PHP.providerChoices`, `PHP.officeChoices`, `PHP.careChoices` and `PHP.pharmacyNames` (current providers first).
  - `units: ['lb', 'kg']` on a number field (and the built-in ft/in or cm choice on `height`) adds a unit dropdown. The choice is stored as `<key>Unit` (absent means the first unit), and switching converts the value (`PHP.convertWeight`, `PHP.convertHeight`).
  - `{ type: 'heading', collapsible: true }` turns the fields below it, up to the next heading, into a group that opens and closes (Lifestyle). Groups start closed and show "N answered"; open state is on-screen only. `ungrouped: true` keeps a field outside any group.
  - Any `select` whose options include `'Other'` automatically gets a text box stored at `<key>Other`. Use `PHP.ov(obj, key)` to read the effective value.
  - Select `opts` can be a function (e.g. offices and providers come from the Providers section via `PHP.getState()`).
- **List options:** `merge` combines several fields into one PDF column (names, addresses), and `autofill(entry, changedKey)` pre-fills fields (providers copy address and phone from a matching office).
- **Order:** set by the `ORDER` array at the bottom of the section list, following a doctor's history (Personal Information, Medical History, Allergies, Medications, Surgeries, Family, Lifestyle, then Providers, Insurance, Emergency Contacts). Optional sections (rows under "Additional Sections" until added) are listed in `ORDER` beside their natural partner, e.g. Immunizations after Surgeries. Notes & Questions is always last.
- **Profile vs Health Log:** the Profile stays a simple form. The Log reads (never writes) the Profile's providers, conditions and medications to offer them as choices. Tracking over time (appointment, vitals and symptom logs, supplements as their own list) belongs in the separate Health Log, and the two never share data. The Appointment Log, Vitals Log and Supplements sections were removed: `PHP.migrate` turns supplements into over-the-counter medications and visits and readings into dated notes, and keeps the original entries in `data._retired` for the Health Log to import.
- **Stored value formats:**
  - Dates: `"YYYY-MM-DD"`, where any part may be blank (`"2014--"`).
  - Height: `"ft-in"`.
  - Phone: stored already formatted as `(XXX) XXX-XXXX`.
  - "Empty" means `PHP.isFilled` returns false.

**Data and storage.** State is `{ v, data: { [sectionId]: { values, lists: { main: [entries] }, none } }, added: [optional section ids], open: {…} }`, saved with a debounced write to `localStorage['php.profile.v1']`. Tips and reminder state (install tip dismissed, last backup, snooze) live separately in `php.meta.v1`, so erasing or restoring a profile doesn't bring them back.

**Every structural change to saved data must keep old data working.**
- `normalize()` in `js/core.js` runs `PHP.migrate()` on every load and on backup restore. Migrations must be idempotent, so guard them on the presence of old keys.
- Never silently drop user text. When a field is removed, the convention is to append its value to the entry's `notes` (e.g. `"Managed by: …"`).
- Renamed or merged sections also need their `open`/`added` ids mapped in `normalize()`.

**The form app** is split by job. Each file is an IIFE sharing `const A = (PHP.app = PHP.app || {})`:
- `core.js`: helpers (`h`, `$`, `uid`, `nextId`, `btn`), state, load/save, undo and toast, `getMeta`/`setMeta` for `php.meta.v1`.
- `fields.js`: one form field of each type, `fieldGrid`, dates, phones, checklists.
- `sections.js`: sections, list entries, add/remove actions, nav and Additional Sections.
- `screens.js`: home, form and Health Log screens (`goLog` loads the log's scripts), quick actions, tutorial, Settings (backup, restore, erase), Share, notices.
- `pdf-panel.js`: the Save PDF panel and preview.
- `main.js`: start-up only.

Rules for working across these files:
- `state` is reassigned (undo, restore, erase, another tab), so it always lives on `A.state`; never keep a local copy. `PHP.getState()` and `PHP._debug.state` return it.
- Each file exports what others need (`A.renderAll = …`). Call another file's function as `A.fn()` at call time. Destructuring at load time is only safe for `core.js` exports, because later files have not run yet.
- Only `main.js` runs start-up code that calls into other files.

Behaviour:
- Renders three screens, toggled by `location.hash` (`#form`, `#log`) with `history` entries so the back gesture works:
  - Home: two matching cards. Health Profile: Get Started, which opens the tutorial, or Update Profile plus quick actions. Health Log: "Create an account" with a "Sign in" link (each opens that screen directly), or "Open Health Log" once this browser has signed in (`logAccount` in `php.meta.v1`, set by `js/log/account.js`). The card rows line up across the two (CSS subgrid).
  - Form.
- Section changes re-render the whole section via `rerender(id)`. The `editing` set (which entries are open for editing) is UI-only and not saved. A new entry (`fresh` set) stays at the bottom of its list until Done, then takes its sorted place; undated entries sort last.
- Dialogs (Save PDF, preview, Settings, Share, Privacy, Instructions, tutorial, confirm) are native `<dialog>` elements. Both Settings dialogs (the Profile's and the Health Log's) are built with `A.settingsPanel` in `core.js`: the first page lists capitalized setting names in titled groups, with no descriptions; each opens its own page with the explanation, its button or on/off switch, and "‹ Settings" to go back. Destructive settings sit in an Erase group at the end. `.panel` dialogs fill the screen on phones. Close a dialog before showing a toast, because the modal's top layer hides it.
- Destructive actions call `snapshot()` first, then show an Undo toast.

**PDF preview** (in `js/pdf-panel.js`) renders the same jsPDF output to canvases with PDF.js (`vendor/pdfjs/`), injected as a script only on first use. PDF.js is deliberately not in the service worker's `ASSETS`, to avoid a 1.4 MB download for everyone; it's cached once used.

**`js/pdf.js`** has three outputs, chosen in the Save PDF panel: Choose sections first, then a Special outputs row (New doctor, Emergency summary, Wallet card), then switches for the timeline and Select all, then the section boxes (`PRESETS` in `js/pdf-panel.js`; the last choice, a custom selection and the timeline switch are kept in `php.meta.v1`):
- `buildPdf`: the full profile or chosen sections. Prints only what is filled in: empty fields, columns, entries and sections are omitted, columns come from `PHP.outputCols` (list `merge` keeps tables narrow), and split lists print separate Current and Past tables. `keepTogether` uses a throwaway probe document to move a section to the next page when a break would strand one or two rows.
- `buildEmergencyPdf`: one page of allergies, current medications and conditions, key facts and emergency contacts; it retries at smaller type sizes until it fits.
- `buildWalletPdf`: a 3.5 × 2 in fold-over card drawn on a letter page.
- Timeline: with `timeline: true`, `buildPdf` draws a "Health Timeline" section right after Personal Information, in the normal portrait page flow (kept on one page when it fits; long ones continue with the year axis repeated), drawn from Medical History, Medications and Surgeries (only those included). `PHP.timelineData` turns entries into rows: bars for durations (ongoing ones run to today), dots for single dates. Partial dates are placed at the start of the period they name. Items without a start date are listed beneath, not drawn.

**Health Log** (`js/log/`) is a separate feature for tracking over time, with its own storage and screens. It shares no data with the Profile (the user's decision); the only bridge is a one-time import of `data._retired`.
- Two modes, chosen by `PHP.cloudConfigured()` (`js/config.js`): with a Supabase URL and anon key, it is on the home screen for everyone and needs an account; without them, it is a device-only preview turned on in Settings ("Health Log preview", `logPreview` in `php.meta.v1`). `A.logAllowed()` in `screens.js` is the check.
- Its scripts are not in `index.html`: `goLog()` in `screens.js` injects them in order (`vendor/supabase.js` when configured, then `schema` → `store` → `analytics` → `charts` → `crypto` → `cloud` → `sync` → `account` → `ui` → `report`) the first time `#log` opens, then calls `PHP.log.start()`. They share `PHP.log` (alias `L`) and use the form's helpers through `PHP.app` (`h`, `btn`, `toast`, `fieldGrid`, `askConfirm`, `download`).
- Tabs: Log (id `today`), Trends, Insights, More (History, Things I track, Timeline) in the simple view. The Log tab has a sidebar like the Profile's (a sideways-scrolling row of pills under 960px), its page kept as `logPage` in `php.meta.v1`: Daily, Appointments, Procedures, Conditions (diagnoses, illnesses, symptoms), Lab results, Notes. Daily has the Log shortcuts, Today's check-in, Activity, Vitals, Body measurements, Logged today and Coming up. Activity works like the check-in (closed, then steps on a meter, then one or more exercises, each minutes on a meter beside a workout dropdown, `L.WORKOUTS` with Other; "+ Add exercise", "Remove"), saving a `steps` reading and one `exercise` reading per workout (`workout`, `workoutOther`). Vitals and Body measurements are closed until tapped, then a stacked row per measure with today's reading. The check-in, Activity and reading cards have no animation (the user's choice). Each event page has its add buttons at the top and a newest-first list.
- Appointments: "Who you saw" is a dropdown of known providers (`L.knownProviders`: the Profile's Providers, current first, then earlier appointments) with Other to type one (stored back as plain `provider`), a text box when none are known. Picking one fills Location (`place`) with their office and address unless a location was typed. This reads the Profile's providers for suggestions only; nothing is written to the Profile.
- Conditions, medications and supplements likewise: their name is a dropdown of the Profile's Medical History or Medications entries (`L.profileItems`, current first; text box when there are none; Other to type one, saved back as plain `name`), and picking one fills empty boxes (`L.profileFill`): status and full dates for a condition; strength, unit, how often, purpose, prescriber, start and stop for a medication. Read only.
- All Health Log tabs share one width (1180px, the Log tab's with its sidebar), so switching tabs never shifts the page.
- Readings (`measure` records) fall into three groups by their metric's `group` (`L.READING_GROUPS`): `vital` (blood pressure, pulse, temperature, oxygen, blood sugar, breathing rate, peak flow), `measure` "Body measurements" (weight, body fat, BMI) and `activity` (steps, exercise). The picker and the editor name a reading by its group (`L.kindLabel`), and its metric dropdown offers only that group (`_group`, set when the entry is opened). A metric with `retired: true` (waist) is offered only to entries that already use it.
- `js/log/schema.js` is the log's single source of truth: `L.KINDS` (entry types and their fields, built with `A.fieldGrid`), `L.METRICS` (vitals, measurements and labs with units, conversions and typical ranges) and `L.CHECKIN`. Log-only field types live in `js/fields.js`: `datetime` and `day` (stored `"YYYY-MM-DD"` for the whole day or `"YYYY-MM-DDTHH:MM"`) `rating` (0–10 buttons, stored as a string) and `slider` (snaps to `step` between `min` and `max`, default 0–10, with optional `unit` and `tickEvery`; starts unanswered with no thumb until touched, "Clear" empties it; stored as a string). Today's check-in is a closed card with one "Complete check-in" button; opened, it asks one question at a time (sliders; hours slept is a 0–12 h meter in half hours) with a progress bar, Back and Skip/Next/Done, saving as you go, and closes to pills of the answers. Open state and question are on-screen only. `datetime` (and `day` with `today: true`) start with a "Today" checkbox (`whenField`): ticked means the whole of today; unticked shows a date and, for `datetime`, All day, a part of the day when `parts: true` (stored as a typical time from `L.PARTS` plus `atPart`, shown as "morning") or Exact time. New entries start ticked, except `start: 'other'` (appointments: date and exact time). The quick symptom popup still logs the current time. Keys starting with `_` (such as `_when`) are never saved. A select option may be `{ v, t }` to store an id or key while showing a name; `opts(obj)` receives the entry.
- Storage (`js/log/store.js`): IndexedDB `php-log`, store `records`. Each record is `{ id, kind, createdAt, updatedAt, deleted?, ...fields }`; deletes leave tombstones and `L.merge` keeps the newer `updatedAt`, so sync can be added record by record. Undo covers the last change (`L.undo`). Backups are a separate file (`app: 'Health Log'`).
- Analytics (`js/log/analytics.js`, `L.an`) are pure functions, tested in Node by `tests/log-analytics.test.js`. `build()` turns records into daily series (numbers, happened-or-not on tracked days, taking-a-medication); `discover()` checks every sensible pair. Guard rails, which the tests pin: correlations use deviations from a 4-week average, medication changes use an interrupted time series with any other nearby change as its own step, Benjamini–Hochberg within each family of tests, q < 0.05 plus minimum effect sizes and day counts, and a sentence never contradicts its numbers. Wording stays neutral (higher/lower, never better/worse) and every finding is an association, with `AN.CAVEAT` shown.
- Charts (`js/log/charts.js`) are hand-drawn SVG following the dataviz conventions: fixed categorical order, one y-axis, hover/keyboard readout, and a "Show the numbers" table under each.
- Focuses (`js/log/focus.js`, `L.FOCUSES`): heart, diabetes, pain, mood. Chosen at the first visit (or skipped), changeable in the log's Settings. Each defines Today's reading shortcuts, "Not yet today" reminders, which check-in questions Today asks, the symptoms suggested at set-up, and which series Trends and Insights put first. Set-up also asks which symptoms to track (`prefs.symptoms`, from `L.SYMPTOMS` or typed): each gets a Today button that logs in two taps (the button, then a 0–10 severity; "Add details" opens the full form). Lifestyle trackers (alcohol, caffeine and the like) are deliberately not suggested; people can still add their own under Things I track. The choice and the simple view (default: Today, Trends, Insights, More) are one record, kind `prefs` with id `prefs`, so they sync and are encrypted. `L.all()` leaves it out; read it with `L.prefs()`.
- `js/log/sample.js` is a fictional year with planted patterns. Tests load it, and the log's Settings can add and remove it ("Try it with sample entries", ids `s-N`).
- Accounts and sync (see `supabase/README.md` for the server side; the project's URL and publishable key are in `js/config.js`). Tests that cover the device-only mode set `window.PHP_CONFIG` to empty values. **Rule: nothing readable leaves the device.**
  - `js/log/crypto.js`: password + email → PBKDF2 (600k) → HKDF into an auth secret (sent to Supabase as the account password) and a key-encryption key. A random data key encrypts each record (AES-GCM, id as additional data); the server holds it only wrapped by the password key and by the recovery key. A non-extractable device key in IndexedDB `meta` keeps trusted devices unlocked (passkey sign-in relies on it; PRF is deliberately not used).
  - `js/log/cloud.js` is the only code that talks to the server (`L.cloud`); tests swap in `window.PHP_CLOUD` (`tests/fake-cloud.js`, shared by several browser contexts as devices). `window.PHP_CONFIG` overrides `PHP.config` for `tests/cloud-live.test.js`.
  - `js/log/sync.js`: pull (by server `rev`) then push (ids in `L.dirtyIds`). Newest `updatedAt` wins; the database trigger also refuses older versions. `L.merge(…, { remote: true })` applies pulled records without marking them dirty.
  - `js/log/account.js`: the gate (`L.account.ensure`) and every account screen; sign-out clears the device (`L.clearLocal`). `L.readOnly` (entitlement not active) makes save/remove refuse; viewing and export still work. Billing is off (`billingEnabled: false`); every account is on the free beta.
- `tests/log.test.js` drives the log in Chrome; screenshots `tests/out/log-*.png`, report `tests/out/log-report.pdf`.

**`sw.js`** is network-first with a cache fallback, so updates reach users on their next load. It fetches with `cache: 'no-cache'` (also when installing), so the browser's own saved copies can't mix old and new files after an update; bump `CACHE` when the file list changes. When adding a new static file, add it to `ASSETS` there too, or it won't work offline.

## Design conventions the user has set

- Every word in a header starts with a capital letter: `h1, h2, h3 { text-transform: capitalize }` in `styles.css` (dates, confirm titles and questions excepted), and the log report's headings likewise. Keep heading text in sentence case in code; tests compare that text.

- The form bar has no Home button; its icon and title lead back to the home screen (installed iPhone apps have no back gesture).
- Easy for anyone to use: large text and tap targets, minimal wording, nothing required, plain labels. User-facing text avoids "we", "us" and "our" (the privacy text is tested for it). Don't frame the app or its copy around a particular age group.
- No icons in the form. The only exceptions are the circular "?" info buttons, which show a short "What to add / Why it helps" panel.
- Colors are tokens in `:root` in `styles.css`: deep blue menu bar (`--bar`, `#12305a`) with light text (`--on-bar`), cerulean accent (`--accent`, `#007ba7`), light grey page background. Section headers are unshaded.
- The look is "Soft": borderless white cards raised with `--raise` shadows on the grey page, large radii (`--radius` 20px, `--radius-sm` 12px), pill-shaped buttons and Health Log tabs (a segmented control in the bar), softly filled fields (`--field`), and grouped lists (entries, Settings rows) joined by thin dividers. An entry being edited stays a plain card, with no coloured line or outline beside it.
- Data from other sections is offered as dropdowns or suggestions rather than retyped (offices, providers).
