/* Settings for the Health Log's accounts. Loaded on every page (it is tiny) so the home screen knows whether
 * accounts are set up. The Supabase URL and anon key are meant to be public: what each account can read is
 * enforced by the database (row-level security), and everything stored there is encrypted on the device first.
 * Leave them empty and the Health Log stays a device-only preview behind Settings → Health Log preview.
 */
(function () {
  const PHP = (window.PHP = window.PHP || {});
  PHP.config = {
    supabaseUrl: 'https://njjyckiglffospuoeucn.supabase.co',
    supabaseAnonKey: 'sb_publishable_lPkArdqXu8FJVyrr6nzHUw_EpFdjbn3',
    // Billing is off while the platform is being built: every account is free during the beta.
    billingEnabled: false,
    // Planned prices, for when billing is switched on (prices themselves will live in Stripe)
    plans: [
      { id: 'monthly', label: 'Monthly', price: '$0.99', per: 'month' },
      { id: 'yearly', label: 'Yearly', price: '$9.99', per: 'year' },
      { id: 'lifetime', label: 'Lifetime', price: '$19.99', per: 'one time' },
    ],
    trialDays: 30,
  };
  // Tests can point at another project (tests/cloud-live.test.js)
  if (window.PHP_CONFIG) Object.assign(PHP.config, window.PHP_CONFIG);
  // Accounts are on when Supabase is configured, or when a test supplies its own backend
  PHP.cloudConfigured = () => !!((PHP.config.supabaseUrl && PHP.config.supabaseAnonKey) || window.PHP_CLOUD);
})();
