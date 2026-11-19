/* Health Log: the server (Supabase), behind a small adapter
 * Everything the log needs from the server goes through L.cloud, so tests can swap in a fake (window.PHP_CLOUD)
 * with the same methods. Methods throw an Error with a plain-language message when something goes wrong.
 * Nothing readable is sent: the account password is the derived auth secret, and records are ciphertext.
 */
(function () {
  const PHP = window.PHP;
  const L = PHP.log;
  const cfg = PHP.config;

  // Supabase's messages, in plain words
  const plain = (err, fallback) => {
    const m = String((err && (err.message || err.error_description)) || '');
    if (/Invalid login credentials/i.test(m)) return 'That email and password don’t match an account.';
    if (/Email not confirmed/i.test(m)) return 'Please confirm your email first: open the link in the email.';
    if (/already registered|already been registered|User already exists/i.test(m)) return 'There is already an account with that email. Try signing in.';
    if (/rate limit|too many/i.test(m)) return 'Too many tries. Please wait a few minutes and try again.';
    if (/Failed to fetch|NetworkError|network/i.test(m)) return 'Could not reach the server. Check your connection and try again.';
    if (/not support(ed)? WebAuthn|NotAllowedError|ceremony/i.test(m)) return 'The passkey was cancelled or isn’t available on this device.';
    return fallback || m || 'Something went wrong. Please try again.';
  };
  const check = ({ data, error }, fallback) => {
    if (error) throw new Error(plain(error, fallback));
    return data;
  };

  function supabaseAdapter() {
    const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit', storageKey: 'php.log.auth' },
    });
    const site = location.origin + location.pathname;
    const who = (s) => (s && s.user ? { userId: s.user.id, email: s.user.email } : null);
    let recovering = false;
    const recoveryListeners = new Set();
    sb.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        recovering = true;
        recoveryListeners.forEach((fn) => fn());
      }
    });
    return {
      kind: 'supabase',
      async session() {
        const { data } = await sb.auth.getSession();
        return who(data.session);
      },
      recovering: () => recovering,
      onRecovery: (fn) => recoveryListeners.add(fn),
      async signUp(email, authSecret) {
        const d = check(await sb.auth.signUp({ email, password: authSecret, options: { emailRedirectTo: site + '#log' } }));
        return { userId: d.user && d.user.id, signedIn: !!d.session };
      },
      async signIn(email, authSecret) {
        return who(check(await sb.auth.signInWithPassword({ email, password: authSecret })).session);
      },
      passkeysSupported: () => !!window.PublicKeyCredential,
      async signInWithPasskey() {
        return who(check(await sb.auth.signInWithPasskey()).session);
      },
      async addPasskey() {
        check(await sb.auth.registerPasskey());
      },
      async listPasskeys() {
        const d = check(await sb.auth.passkey.list()) || [];
        return (Array.isArray(d) ? d : d.passkeys || []).map((p) => ({ id: p.id, name: p.friendly_name || p.name || 'Passkey', created: p.created_at }));
      },
      async removePasskey(id) {
        check(await sb.auth.passkey.delete({ passkeyId: id }));
      },
      async signOut() {
        await sb.auth.signOut({ scope: 'local' });
      },
      async sendReset(email) {
        check(await sb.auth.resetPasswordForEmail(email, { redirectTo: site + '#log' }));
      },
      async setAuthSecret(authSecret) {
        check(await sb.auth.updateUser({ password: authSecret }));
        recovering = false;
      },
      async getVault() {
        return check(await sb.from('vaults').select('kdf, pw_wrapped, recovery_wrapped').maybeSingle());
      },
      async putVault(userId, v) {
        check(await sb.from('vaults').upsert({ user_id: userId, kdf: v.kdf, pw_wrapped: v.pw_wrapped, recovery_wrapped: v.recovery_wrapped, updated_at: new Date().toISOString() }));
      },
      async entitlement() {
        return check(await sb.from('entitlements').select('plan, status, trial_ends_at, period_ends_at').maybeSingle()) || { plan: 'beta', status: 'active' };
      },
      async push(userId, rows) {
        if (rows.length) check(await sb.from('records').upsert(rows.map((r) => ({ ...r, user_id: userId })), { onConflict: 'user_id,id' }));
      },
      async pull(sinceRev, limit) {
        return check(await sb.from('records').select('id, iv, ciphertext, deleted, rev').gt('rev', sinceRev).order('rev').limit(limit)) || [];
      },
      async wipe() {
        check(await sb.from('records').delete().neq('id', ''));
        check(await sb.from('vaults').delete().neq('pw_wrapped', ''));
      },
      async deleteAccount() {
        check(await sb.rpc('delete_account'));
        await sb.auth.signOut({ scope: 'local' });
      },
    };
  }

  L.cloudOn = () => PHP.cloudConfigured();
  L.cloud = null;
  L.cloudInit = () => {
    if (!L.cloud) L.cloud = window.PHP_CLOUD || supabaseAdapter();
    return L.cloud;
  };
})();
