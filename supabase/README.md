# Setting up Health Log accounts (Supabase)

The Health Log keeps working as a device-only preview until these steps are done. About 15 minutes.

## 1. Create the project

1. Sign up at [supabase.com](https://supabase.com) and create a new project (the free plan is fine). Pick a region near your users and save the database password somewhere safe. The app never uses it.
2. Copy two things:
   - **Project URL**, e.g. `https://abcdefghijklmnop.supabase.co`. It is under **Project Settings → Data API**, or behind the **Connect** button at the top of the project page. Or build it from the project ID in the dashboard's address bar (`supabase.com/dashboard/project/<project-id>`) as `https://<project-id>.supabase.co`.
   - **Publishable key** (starts with `sb_publishable_`) from **Project Settings → API Keys**. Older projects can use the `anon` key under **Legacy API keys** instead.

   Both are meant to be public. They go in `js/config.js` (`supabaseUrl`, `supabaseAnonKey`). Never put a **secret** or **service_role** key in the app.

## 2. Create the tables

Open **SQL Editor → New query**, paste all of [`migrations/0001_health_log.sql`](migrations/0001_health_log.sql), and click **Run**. Then do the same with [`migrations/0002_grants.sql`](migrations/0002_grants.sql), which lets signed-in accounts use the tables. Both are safe to run again.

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

Account emails (confirm your address, reset your password) go out through Supabase's built-in sender until this is set up. That sender allows only **2 emails an hour for the whole project**, which is enough for you to test alone but not for testers. Fix it by sending through an email service. [Brevo](https://www.brevo.com) suits this app because it can send from an email address you already have, without owning a domain. Its free plan covers 300 emails a day.

1. **Brevo:** create a free account.
2. **Brevo → Senders, Domains & Dedicated IPs → Senders → Add a sender:** enter the address the emails should come from (for example your own email) and confirm it from the message Brevo sends.
3. **Brevo → SMTP & API → SMTP tab:** note the server (`smtp-relay.brevo.com`), the port (`587`) and the login, then click **Generate a new SMTP key** and copy it. It is shown only once.
4. **Supabase → Authentication → Emails → SMTP Settings** (older dashboards: **Project Settings → Authentication → SMTP Settings**): turn on **Enable custom SMTP** and fill in:
   - Sender email: the address you confirmed in step 2
   - Sender name: `Health Log`
   - Host: `smtp-relay.brevo.com`, Port: `587`
   - Username: the Brevo SMTP login; Password: the SMTP key
5. **Supabase → Authentication → Rate Limits:** raise "emails per hour" to suit (30 is a good start).
6. Optional: **Authentication → Emails → Templates** to reword the "Confirm signup" and "Reset password" emails.

Mail sent from a Gmail or university address through a service can land in spam. If testers don't see the emails, ask them to check spam. A domain of your own, verified in Brevo, fixes this later.

## How the data is protected

- The app turns each person's password into two keys on their own device. One signs them in (Supabase never sees the real password). The other locks their entries.
- Entries are encrypted on the device before upload. The `records` table holds only ciphertext, and nothing in it (not even the kind of entry) is readable.
- Row-level security limits every account to its own rows.
- A forgotten password can be reset by email. The entries can then be reopened only on a device that already had them open, or with the recovery key shown at sign-up. Nobody, including you, can open them otherwise.

## Plans

Every new account gets `plan = 'beta', status = 'active'` in `entitlements`. When billing is switched on, a Stripe webhook will update that table. If `status` is ever `lapsed`, the account becomes read-and-export only.
