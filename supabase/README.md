# Setting up Health Log accounts (Supabase)

The Health Log keeps working as a device-only preview until these steps are done. About 15 minutes.

## 1. Create the project

1. Sign up at [supabase.com](https://supabase.com) and create a new project (the free plan is fine). Pick a region near your users and save the database password somewhere safe. The app never uses it.
2. Open **Project Settings → API** and copy:
   - **Project URL** (looks like `https://abcd1234.supabase.co`)
   - **anon public** key

   Both are meant to be public. They go in `js/config.js` (`supabaseUrl`, `supabaseAnonKey`). Never put the **service_role** key in the app.

## 2. Create the tables

Open **SQL Editor → New query**, paste all of [`migrations/0001_health_log.sql`](migrations/0001_health_log.sql), and click **Run**. It is safe to run again.

## 3. Sign-in settings

Under **Authentication**:

- **URL Configuration**
  - Site URL: `https://masonnicoletti.github.io/personal-health-profile/`
  - Redirect URLs: add the Site URL and `http://localhost:8765/` (for testing on your computer)
- **Sign In / Providers → Email**: keep it enabled, with **Confirm email** on
- **Passkeys** (beta): turn on, with
  - Relying party ID: `masonnicoletti.github.io`
  - Relying party name: `Health Log`
  - Origins: `https://masonnicoletti.github.io` (and `http://localhost:8765` for testing)

## 4. Email, before inviting people

Supabase's built-in email only sends a few messages an hour, which is fine for your own testing but not for real users. Under **Authentication → Emails → SMTP Settings**, connect a sender such as [Resend](https://resend.com) (free tier). Then edit the **Confirm signup** and **Reset password** templates if you want friendlier wording.

## How the data is protected

- The app turns each person's password into two keys on their own device. One signs them in (Supabase never sees the real password). The other locks their entries.
- Entries are encrypted on the device before upload. The `records` table holds only ciphertext, and nothing in it (not even the kind of entry) is readable.
- Row-level security limits every account to its own rows.
- A forgotten password can be reset by email. The entries can then be reopened only on a device that already had them open, or with the recovery key shown at sign-up. Nobody, including you, can open them otherwise.

## Plans

Every new account gets `plan = 'beta', status = 'active'` in `entitlements`. When billing is switched on, a Stripe webhook will update that table. If `status` is ever `lapsed`, the account becomes read-and-export only.
