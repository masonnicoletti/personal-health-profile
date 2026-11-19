# Personal Health Profile

A simple web form for keeping your health information in one organized place, then turning it into a clean PDF to bring to appointments.

## Privacy

Everything you enter in the profile is saved **only in the browser on your own device**. Nothing is sent to a server, and no one else can see it. Each person who opens the link gets their own separate profile. (The Health Log, below, works differently: it is encrypted on your device and then synced.)

Because of this:

- Your information does not sync between devices. Use **Settings → Save a Backup** to move it or keep a copy.
- Clearing your browser data erases it.
- On iPhone and iPad, add the page to your Home Screen (Share → Add to Home Screen). Safari can erase data from websites you have not opened in 7 days.

## What it covers

Personal information, medical history (current and past conditions), allergies, medications and supplements (current and past), surgeries and procedures, family history, lifestyle, providers (current and past), insurance, emergency contacts, and a notes and questions log.

Under Additional Sections you can add: reproductive health, immunizations, tests and screenings, hospital stays, devices and implants, vision, hearing, and dental. Each one appears next to the section it relates to (for example, immunizations after surgeries), and notes and questions always stays last.

## Health Log (free beta)

The home screen shows two cards: the **Health Profile** and the **Health Log**. The Health Log is a separate tool for tracking health over time: appointments, conditions, illnesses, symptoms, medications and supplements (with dose changes), procedures, vitals and measurements, lab results, a daily check-in (mood, energy, stress, pain, sleep) and trackers you define yourself.

- **Set-up** asks what you want to keep track of (heart and blood pressure, diabetes and blood sugar, pain and migraines, mood and sleep) and which symptoms. Today then shows a button for each: tap a symptom, then how bad it is. The daily check-in asks only the questions that matter for your focus, and a simple view keeps three tabs (Today, Trends, Insights) with the rest under More.
- **Dates** start on "Today" (the whole day). Untick it to pick a date and a time of day (morning, afternoon, evening, night) or an exact time.
- **Trends** charts each thing you log, with typical ranges and averages.
- **Timeline** shows conditions, medications, illnesses, visits and symptoms on one set of dates.
- **Insights** looks for things that tend to go together (for example blood pressure after starting a medication, or pain after poor sleep), allowing for slow changes over time and for checking many things at once. These are associations, not causes.
- **Report** makes a PDF summary for an appointment, or a spreadsheet of every entry.

It is kept apart from the Profile. It needs an account, and entries are **encrypted on your device** (with a key made from your password) before they are stored, so they can sync between devices but no one else can read them. A recovery key, shown once at sign-up, is the only way to open them on a new device if the password is forgotten. Passkeys (Face ID, fingerprint) can be added for signing in. Free during the beta.

Until accounts are configured (see [`supabase/README.md`](supabase/README.md)), the Health Log is a device-only preview: turn it on in **Settings → Health Log Preview**.

Save PDF offers the full profile, a "New doctor" version, a one-page emergency summary, a fold-over wallet card, or sections you choose.

No field is required. The PDF includes only what you have filled in.

## Running it

It is a static site with no build step and no dependencies to install.

```
python3 -m http.server 8765
```

Then open http://localhost:8765. To publish it, upload this folder to any static host (GitHub Pages, Netlify, Cloudflare Pages).

## Tests

Browser tests live in `tests/` and drive an installed Google Chrome. They need Node.js and are only for development; the app itself has no dependencies.

```
cd tests
npm install
npm test
```

## Files

| File | Purpose |
| --- | --- |
| `index.html` | Page layout |
| `styles.css` | Colors, type and layout |
| `js/schema.js` | Every section and field. Edit here to add, remove or rename fields |
| `js/core.js` | Shared helpers, autosave and undo |
| `js/fields.js`, `js/sections.js` | The form: fields, sections and entries |
| `js/screens.js` | Home screen, tutorial, Settings (backup and restore), sharing and tips |
| `js/config.js` | The Health Log's account settings (Supabase project) |
| `js/pdf-panel.js` | The Save PDF panel and preview |
| `js/main.js` | Starts the app |
| `js/pdf.js` | PDF output: full profile, emergency summary and wallet card |
| `js/sample.js` | Fictional sample profile used by the tests (not loaded by the app) |
| `js/log/` | The Health Log: entry types and metrics (`schema.js`), saving (`store.js`), analytics, charts, screens and report. Loaded the first time the log opens |
| `manifest.webmanifest`, `icons/` | Lets people install it to their Home Screen like an app |
| `sw.js` | Offline support. Caches only the app's own files, never health information |
| `vendor/` | [jsPDF](https://github.com/parallax/jsPDF) 2.5.1 and [jsPDF-AutoTable](https://github.com/simonbengtsson/jsPDF-AutoTable) 3.8.2 (MIT) create the PDF; [PDF.js](https://github.com/mozilla/pdf.js) 3.11.174 (Apache 2.0) draws the preview. Included so the app works offline |

## License

[MIT](LICENSE). The bundled jsPDF and jsPDF-AutoTable libraries keep their own MIT licenses, and PDF.js keeps its Apache 2.0 license (`vendor/pdfjs/LICENSE`).
