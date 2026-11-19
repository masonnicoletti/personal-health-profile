/* Health Log: accounts
 * The log opens only once this device is unlocked for a signed-in account:
 *   no session              → Welcome, Create account, Sign in (password or passkey), Forgot password
 *   session, trusted device → unlocks by itself with this device's key
 *   session, new device     → "Enter your password to unlock" (once per device)
 *   first unlock ever       → recovery key screen, then the encrypted vault is created
 *   password reset link     → new password, unlocked by this device's key or the recovery key
 * Entries logged before signing in (the preview) are uploaded into the account the first time it unlocks here.
 */
(function () {
  const PHP = window.PHP;
  const L = PHP.log;
  const A = PHP.app;
  const C = L.crypto;
  const { h, btn, toast, $ } = A;
  const AC = (L.account = {});

  let session = null;
  let dataKey = null;
  let ent = { plan: 'beta', status: 'active' };
  let ready = () => {};
  const cloud = () => L.cloudInit();

  AC.isUnlocked = () => !!dataKey;
  AC.session = () => session;
  AC.entitlement = () => ent;
  AC.planText = () => (ent.plan === 'beta' ? 'Free during the beta' : ent.plan === 'lifetime' ? 'Lifetime' : ent.plan === 'trial' ? 'Free trial' : ent.plan === 'monthly' ? 'Monthly' : ent.plan === 'yearly' ? 'Yearly' : 'No plan');

  function locked(on) {
    ['#logTabs', '#logSettingsBtn', '#logReportBtn'].forEach((s) => ($(s).hidden = on));
    if (on) $('#logStatus').textContent = '';
  }

  /* ---------- Start ---------- */
  AC.ensure = async function (onReady) {
    ready = onReady;
    if (dataKey) return ready();
    locked(true);
    await L.loadDirty();
    const c = cloud();
    if (c.onRecovery) c.onRecovery(() => screenReset());
    let s = null;
    try {
      s = await c.session();
    } catch (e) {
      /* offline: a trusted device can still open from its own key below */
    }
    if (c.recovering && c.recovering()) return screenReset();
    if (!s) {
      // Offline on a trusted device: open from the device key, sync later
      const dev = await L.metaGet('device');
      if (dev && !navigator.onLine) {
        const dk = await C.unwrap(dev.wrapped, dev.key);
        if (dk) return unlocked({ userId: dev.userId, email: dev.email }, dk, true);
      }
      // From the home screen's "Create an account" or "Sign in"
      const intent = PHP.logIntent;
      PHP.logIntent = null;
      if (intent === 'create') return screenCreate();
      if (intent === 'signin') return screenSignIn();
      return screenWelcome();
    }
    return afterSignIn(s, null);
  };

  async function afterSignIn(s, keys) {
    session = s;
    // Entries from a different account on this device are removed first
    const owner = await L.metaGet('owner');
    if (owner && owner !== s.userId) await L.clearLocal();
    const dev = await L.metaGet('device');
    if (dev && dev.userId === s.userId) {
      const dk = await C.unwrap(dev.wrapped, dev.key);
      if (dk) return unlocked(s, dk);
    }
    if (!keys) return screenUnlock();
    return unlockWithKeys(keys);
  }

  // Throws if the password doesn't open this account's vault
  async function unlockWithKeys(keys) {
    const vault = await cloud().getVault();
    if (!vault) return screenRecoveryKey(keys);
    const dk = await C.unwrap(vault.pw_wrapped, keys.kek);
    if (!dk) throw new Error('That password doesn’t match this account.');
    await rememberDevice(dk);
    return unlocked(session, dk);
  }

  async function rememberDevice(dk) {
    const key = await C.newDeviceKey();
    await L.metaSet('device', { userId: session.userId, email: session.email, key, wrapped: await C.wrap(dk, key) });
  }

  async function unlocked(s, dk, offline) {
    session = s;
    dataKey = dk;
    A.setMeta({ logAccount: true }); // the home screen then offers Open Health Log
    // First unlock on this device: anything logged before signing in goes up into the account
    if (!(await L.metaGet('owner'))) {
      L.markDirty(L.all().map((r) => r.id));
      await L.metaSet('owner', s.userId);
    }
    if (!offline) {
      try {
        ent = await cloud().entitlement();
        await L.metaSet('entitlement', ent);
      } catch (e) {
        ent = (await L.metaGet('entitlement')) || ent;
      }
    }
    L.readOnly = ent.status !== 'active';
    // Fetch the account's entries (and its set-up choices) before the first screen, briefly, so a new device
    // doesn't ask to be set up again; slow or offline, it opens anyway and catches up
    const first = L.sync.start(dk, s.userId);
    await Promise.race([first, new Promise((r) => setTimeout(r, 4000))]);
    locked(false);
    ready();
  }

  /* ---------- Screens ---------- */
  function screen(title, intro, ...kids) {
    const main = $('#logMain');
    main.replaceChildren(h('section', { class: 'card log-card account' }, h('h2', { text: title }), intro && h('p', { class: 'sub', text: intro }), ...kids));
    window.scrollTo({ top: 0 });
    const first = main.querySelector('input');
    if (first) first.focus();
  }

  // A small form: labelled boxes, one button, a message line, and a busy state while it works
  function form(fields, submitLabel, onSubmit, extras) {
    const vals = {};
    const msg = h('p', { class: 'log-dlg-msg', role: 'alert' });
    const go = h('button', { type: 'submit', class: 'btn primary', text: submitLabel });
    const el = h(
      'form',
      {
        class: 'account-form',
        onsubmit: async (e) => {
          e.preventDefault();
          msg.textContent = '';
          fields.forEach((f) => (vals[f.k] = el.querySelector('#acc-' + f.k).value));
          go.disabled = true;
          go.textContent = 'One moment…';
          try {
            await onSubmit(vals, msg);
          } catch (err) {
            msg.textContent = err.message || 'Something went wrong. Please try again.';
          } finally {
            go.disabled = false;
            go.textContent = submitLabel;
          }
        },
      },
      fields.map((f) =>
        h(
          'div',
          { class: 'f' },
          h('label', { for: 'acc-' + f.k, text: f.label }),
          h('input', { id: 'acc-' + f.k, type: f.type || 'text', autocomplete: f.ac, value: f.value || '', readonly: f.readonly, spellcheck: 'false', autocapitalize: f.type === 'email' ? 'off' : null }),
          f.hint && h('span', { class: 'hint', text: f.hint })
        )
      ),
      msg,
      h('div', { class: 'dialog-actions' }, go, h('span', { class: 'spacer' }), extras)
    );
    return el;
  }
  // The recovery key, wrapping only between groups of 4
  const keyEl = (rk) => h('p', { class: 'recovery-key', 'aria-label': 'Recovery key ' + rk }, rk.split('-').map((g, i, all) => h('span', { text: g + (i < all.length - 1 ? '-' : '') })));
  const link = (text, onclick) => h('button', { type: 'button', class: 'link', text, onclick });
  const checkPassword = (pw, again) => {
    if (pw.length < 10) throw new Error('Please use at least 10 characters.');
    if (pw !== again) throw new Error('The two passwords don’t match.');
  };

  function screenWelcome() {
    screen(
      'Health Log',
      'Track symptoms, readings, medications and more over time, and see what tends to go together. Your entries are encrypted on your device before they are stored, so only you can read them.',
      h('div', { class: 'account-choices' }, btn('primary big', 'Create an account', screenCreate), btn('ghost big', 'Sign in', () => screenSignIn())),
      h('p', { class: 'sub', text: 'Free during the beta.' })
    );
  }

  function screenCreate() {
    screen(
      'Create your account',
      'Your password also locks your entries, so choose one you will remember. A short sentence works well.',
      form(
        [
          { k: 'email', label: 'Email', type: 'email', ac: 'username' },
          { k: 'pw', label: 'Password', type: 'password', ac: 'new-password', hint: 'At least 10 characters.' },
          { k: 'pw2', label: 'Password again', type: 'password', ac: 'new-password' },
        ],
        'Create account',
        async (v) => {
          const email = C.normalizeEmail(v.email);
          if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Please check the email address.');
          checkPassword(v.pw, v.pw2);
          const keys = await C.deriveKeys(email, v.pw);
          const r = await cloud().signUp(email, keys.authSecret);
          if (r.signedIn) return afterSignIn(await cloud().session(), keys);
          screenCheckEmail(email);
        },
        link('I already have an account', () => screenSignIn())
      )
    );
  }

  function screenCheckEmail(email) {
    screen(
      'Check your email',
      `A link is on its way to ${email}. Open it to confirm your address, then sign in here.`,
      h('div', { class: 'dialog-actions' }, btn('primary', 'Sign in', () => screenSignIn(email)))
    );
  }

  function screenSignIn(email) {
    const passkey = cloud().passkeysSupported && cloud().passkeysSupported();
    screen(
      'Sign in',
      null,
      form(
        [
          { k: 'email', label: 'Email', type: 'email', ac: 'username', value: email },
          { k: 'pw', label: 'Password', type: 'password', ac: 'current-password' },
        ],
        'Sign in',
        async (v) => {
          const em = C.normalizeEmail(v.email);
          const keys = await C.deriveKeys(em, v.pw);
          const s = await cloud().signIn(em, keys.authSecret);
          await afterSignIn(s, keys);
        },
        h('span', { class: 'account-links' }, link('Forgot password?', screenForgot), link('Create an account', screenCreate))
      ),
      passkey ? h('div', { class: 'account-alt' }, h('p', { class: 'sub', text: 'Or, if you added a passkey:' }), btn('ghost', 'Sign in with a passkey', signInPasskey)) : null
    );
  }

  async function signInPasskey(e) {
    const b = e && e.currentTarget;
    if (b) b.disabled = true;
    try {
      const s = await cloud().signInWithPasskey();
      await afterSignIn(s, null);
    } catch (err) {
      toast(err.message);
    } finally {
      if (b) b.disabled = false;
    }
  }

  function screenUnlock() {
    screen(
      'Unlock your Health Log',
      'Enter your password once to unlock your entries on this device. After that, this device opens them by itself.',
      form(
        [
          { k: 'email', label: 'Email', type: 'email', ac: 'username', value: session.email, readonly: true },
          { k: 'pw', label: 'Password', type: 'password', ac: 'current-password' },
        ],
        'Unlock',
        async (v) => unlockWithKeys(await C.deriveKeys(session.email, v.pw)),
        h('span', { class: 'account-links' }, link('Forgot password?', screenForgot), link('Sign out', () => signOut(true)))
      )
    );
  }

  // First unlock: show the recovery key, have it confirmed, then create the encrypted vault
  function screenRecoveryKey(keys) {
    const rk = C.newRecoveryKey();
    const groups = rk.split('-');
    const ask = 2 + Math.floor(Math.random() * 5); // which group to type back (3rd to 7th)
    const save = () => A.download(new Blob([`Health Log recovery key for ${session.email}\n\n${rk}\n\nKeep this somewhere safe. It is the only way to open your Health Log if you forget your password on a new device.\n`], { type: 'text/plain' }), 'health-log-recovery-key.txt');
    screen(
      'Save your recovery key',
      'If you ever forget your password, this key is the only way to open your entries on a new device. No one can reset it for you, because no one else can read your entries. Write it down, or save it in a password manager.',
      keyEl(rk),
      h('div', { class: 'dialog-actions' }, btn('ghost', 'Copy', () => navigator.clipboard && navigator.clipboard.writeText(rk).then(() => toast('Recovery key copied.'))), btn('ghost', 'Save as a file', save)),
      form([{ k: 'check', label: `To check you have it: type group ${ask + 1} (the ${['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'][ask]} set of 4)`, ac: 'off' }], 'Continue', async (v) => {
        if (C.cleanRecoveryKey(v.check) !== groups[ask]) throw new Error('That doesn’t match. Check the recovery key above and try again.');
        const dk = await C.newDataKey();
        await cloud().putVault(session.userId, { kdf: keys.kdf, pw_wrapped: await C.wrap(dk, keys.kek), recovery_wrapped: await C.wrap(dk, await C.recoveryKek(rk)) });
        await rememberDevice(dk);
        offerPasskey(() => unlocked(session, dk));
      })
    );
  }

  function offerPasskey(then) {
    if (!(cloud().passkeysSupported && cloud().passkeysSupported())) return then();
    screen(
      'Sign in faster next time?',
      'Add a passkey to sign in with Face ID, a fingerprint or your device’s screen lock. Your email and password keep working too.',
      h(
        'div',
        { class: 'dialog-actions' },
        btn('primary', 'Add a passkey', async () => {
          try {
            await cloud().addPasskey();
            toast('Passkey added.');
          } catch (e) {
            toast(e.message);
          }
          then();
        }),
        btn('ghost', 'Not now', then)
      )
    );
  }

  function screenForgot() {
    screen(
      'Forgot your password',
      'Get an email with a link to choose a new one. If you can, open it on a device where your Health Log already opens: that device can keep your entries without the recovery key.',
      form([{ k: 'email', label: 'Email', type: 'email', ac: 'username', value: session ? session.email : '' }], 'Send the link', async (v) => {
        await cloud().sendReset(C.normalizeEmail(v.email));
        screen('Check your email', 'If there is an account for that address, a link is on its way. Open it to choose a new password.', h('div', { class: 'dialog-actions' }, btn('ghost', 'Back to sign in', () => screenSignIn())));
      }, link('Back to sign in', () => screenSignIn()))
    );
  }

  // Arrived from a password reset link: signed in, but the password must be replaced
  async function screenReset() {
    locked(true);
    const s = await cloud().session();
    if (!s) return screenWelcome();
    session = s;
    const dev = await L.metaGet('device');
    const devKey = dev && dev.userId === s.userId ? await C.unwrap(dev.wrapped, dev.key) : null;
    const fields = [
      { k: 'pw', label: 'New password', type: 'password', ac: 'new-password', hint: 'At least 10 characters.' },
      { k: 'pw2', label: 'New password again', type: 'password', ac: 'new-password' },
    ];
    if (!devKey) fields.push({ k: 'rk', label: 'Recovery key', ac: 'off', hint: 'The 8 groups of 4 you saved when you created your account.' });
    screen(
      'Choose a new password',
      devKey ? 'This device can keep your entries, so no recovery key is needed.' : 'Your entries are locked with your old password. Your recovery key opens them, so they can be locked with the new one.',
      form(
        fields,
        'Save new password',
        async (v) => {
          checkPassword(v.pw, v.pw2);
          const keys = await C.deriveKeys(s.email, v.pw);
          const vault = await cloud().getVault();
          if (!vault) {
            await cloud().setAuthSecret(keys.authSecret);
            return screenRecoveryKey(keys);
          }
          const dk = devKey || (await C.unwrap(vault.recovery_wrapped, (await C.recoveryKek(v.rk)) || (await C.newDeviceKey())));
          if (!dk) throw new Error('That recovery key doesn’t match. Check it and try again.');
          await cloud().setAuthSecret(keys.authSecret);
          await cloud().putVault(s.userId, { kdf: keys.kdf, pw_wrapped: await C.wrap(dk, keys.kek), recovery_wrapped: vault.recovery_wrapped });
          await rememberDevice(dk);
          toast('New password saved.');
          await unlocked(s, dk);
        },
        devKey ? null : link('I don’t have my recovery key', () => startOver(fields))
      )
    );
  }

  async function startOver() {
    const ok = await A.askConfirm(
      'Start over without your entries?',
      'Without the recovery key, your saved entries can’t be opened by anyone. Starting over deletes them from your account and gives you an empty Health Log with your new password.',
      'Delete and start over',
      true
    );
    if (!ok) return;
    screen(
      'Start over',
      'Choose your new password.',
      form(
        [
          { k: 'pw', label: 'New password', type: 'password', ac: 'new-password', hint: 'At least 10 characters.' },
          { k: 'pw2', label: 'New password again', type: 'password', ac: 'new-password' },
        ],
        'Start over',
        async (v) => {
          checkPassword(v.pw, v.pw2);
          const keys = await C.deriveKeys(session.email, v.pw);
          await cloud().wipe();
          await cloud().setAuthSecret(keys.authSecret);
          await L.clearLocal();
          screenRecoveryKey(keys);
        }
      )
    );
  }

  /* ---------- Sign out, and the account part of the log's Settings ---------- */
  async function signOut(skipCheck) {
    if (!skipCheck && dataKey) {
      await L.sync.run();
      const left = L.dirtyIds().length;
      if (left && !(await A.askConfirm('Some changes aren’t uploaded yet', `${left} ${A.plural('change', left)} made on this device haven’t reached your account (no connection?). Signing out now loses them.`, 'Sign out anyway', true))) return;
    }
    L.sync.stop();
    try {
      await cloud().signOut();
    } catch (e) {
      /* signed out on this device regardless */
    }
    dataKey = null;
    session = null;
    L.readOnly = false;
    A.setMeta({ logAccount: false });
    await L.clearLocal();
    locked(true);
    screenWelcome();
  }
  AC.signOut = () => signOut(false);

  let dlg;
  function dialog(title, ...kids) {
    if (!dlg) {
      dlg = h('dialog', { class: 'panel', id: 'logAccountDialog', 'aria-labelledby': 'logAccTitle' });
      document.body.append(dlg);
    }
    dlg.replaceChildren(h('div', { class: 'dialog-body' }, h('div', { class: 'panel-head' }, h('h2', { id: 'logAccTitle', text: title }), h('button', { type: 'button', class: 'btn ghost', text: 'Close', onclick: () => dlg.close() })), ...kids));
    if (!dlg.open) dlg.showModal();
    const first = dlg.querySelector('input');
    if (first) first.focus();
    return dlg;
  }

  // Checks the current password against the vault; returns the vault and data key
  async function verify(pw) {
    const keys = await C.deriveKeys(session.email, pw);
    const vault = await cloud().getVault();
    const dk = vault && (await C.unwrap(vault.pw_wrapped, keys.kek));
    if (!dk) throw new Error('That password isn’t right.');
    return { vault, dk };
  }

  function changePassword() {
    dialog(
      'Change password',
      form(
        [
          { k: 'old', label: 'Current password', type: 'password', ac: 'current-password' },
          { k: 'pw', label: 'New password', type: 'password', ac: 'new-password', hint: 'At least 10 characters.' },
          { k: 'pw2', label: 'New password again', type: 'password', ac: 'new-password' },
        ],
        'Change password',
        async (v) => {
          checkPassword(v.pw, v.pw2);
          const { vault, dk } = await verify(v.old);
          const keys = await C.deriveKeys(session.email, v.pw);
          await cloud().setAuthSecret(keys.authSecret);
          await cloud().putVault(session.userId, { kdf: keys.kdf, pw_wrapped: await C.wrap(dk, keys.kek), recovery_wrapped: vault.recovery_wrapped });
          dlg.close();
          toast('Password changed.');
        }
      )
    );
  }

  function newRecoveryKey() {
    dialog(
      'New recovery key',
      h('p', { class: 'sub', text: 'Makes a new recovery key. The old one stops working.' }),
      form([{ k: 'pw', label: 'Password', type: 'password', ac: 'current-password' }], 'Make a new key', async (v) => {
        const { vault, dk } = await verify(v.pw);
        const rk = C.newRecoveryKey();
        await cloud().putVault(session.userId, { kdf: vault.kdf, pw_wrapped: vault.pw_wrapped, recovery_wrapped: await C.wrap(dk, await C.recoveryKek(rk)) });
        dialog(
          'Your new recovery key',
          h('p', { class: 'sub', text: 'Write it down or save it in a password manager. The old key no longer works.' }),
          keyEl(rk),
          h('div', { class: 'dialog-actions' }, btn('ghost', 'Copy', () => navigator.clipboard && navigator.clipboard.writeText(rk).then(() => toast('Recovery key copied.'))), btn('primary', 'Done', () => dlg.close()))
        );
      })
    );
  }

  async function passkeys() {
    const c = cloud();
    const box = h('div', { class: 'log-list' }, h('p', { class: 'sub', text: 'Loading…' }));
    const draw = async () => {
      try {
        const list = await c.listPasskeys();
        box.replaceChildren(
          ...(list.length
            ? list.map((p) =>
                h(
                  'div',
                  { class: 'log-row' },
                  h('span', { class: 'log-row-main' }, h('span', { class: 't', text: p.name }), h('span', { class: 's', text: p.created ? 'Added ' + PHP.fmtDate(String(p.created).slice(0, 10)) : '' })),
                  btn('ghost small', 'Remove', async () => {
                    if (!(await A.askConfirm('Remove this passkey?', 'You can still sign in with your email and password.', 'Remove', true))) return;
                    await c.removePasskey(p.id);
                    draw();
                  })
                )
              )
            : [h('p', { class: 'sub', text: 'No passkeys yet.' })])
        );
      } catch (e) {
        box.replaceChildren(h('p', { class: 'sub', text: e.message }));
      }
    };
    dialog(
      'Passkeys',
      h('p', { class: 'sub', text: 'Sign in with Face ID, a fingerprint or your device’s screen lock instead of typing your password. On a new device you’ll still enter your password once to unlock your entries.' }),
      box,
      h(
        'div',
        { class: 'dialog-actions' },
        c.passkeysSupported && c.passkeysSupported()
          ? btn('primary', 'Add a passkey', async () => {
              try {
                await c.addPasskey();
                toast('Passkey added.');
                draw();
              } catch (e) {
                toast(e.message);
              }
            })
          : h('p', { class: 'sub', text: 'This browser can’t use passkeys.' })
      )
    );
    draw();
  }

  async function deleteAccount(close) {
    close();
    const ok = await A.askConfirm(
      'Delete your account?',
      'This permanently deletes your account and every Health Log entry stored with it, on all devices. Save a backup first if you might want your entries. Your profile is not affected.',
      'Delete account',
      true
    );
    if (!ok) return;
    try {
      L.sync.stop();
      await cloud().deleteAccount();
      dataKey = null;
      session = null;
      A.setMeta({ logAccount: false });
      await L.clearLocal();
      screenWelcome();
      toast('Account deleted.');
    } catch (e) {
      toast(e.message);
    }
  }

  // The account's part of the log's Settings (see A.settingsPanel): main rows, and the delete row for the Erase group
  AC.settingsItems = function (close) {
    if (!session) return { main: [], erase: [] };
    return {
      main: [
        { label: 'Signed In As', info: session.email },
        { label: 'Plan', info: AC.planText() + (L.readOnly ? ', read and export only' : '') },
        {
          label: 'Passkeys',
          text: 'Sign in with Face ID, a fingerprint or your device’s screen lock instead of typing your password. On a new device you’ll still enter your password once to unlock your entries.',
          actions: [{ label: 'Manage Passkeys', run: () => (close(), passkeys()) }],
        },
        {
          label: 'Change Password',
          text: 'Your entries are locked with your password, so they are re-locked with the new one. Your recovery key keeps working.',
          actions: [{ label: 'Change Password', run: () => (close(), changePassword()) }],
        },
        {
          label: 'New Recovery Key',
          text: 'Make a new recovery key if the old one is lost. The old one stops working.',
          actions: [{ label: 'Make a New Key', run: () => (close(), newRecoveryKey()) }],
        },
        {
          label: 'Sign Out',
          text: 'Removes your Health Log from this device. Everything stays in your account, ready when you sign in again.',
          actions: [{ label: 'Sign Out', run: () => (close(), signOut(false)) }],
        },
      ],
      erase: [
        {
          label: 'Delete Account',
          danger: true,
          text: 'Permanently delete your account and every Health Log entry stored with it, on all devices. Your profile is not affected.',
          actions: [{ label: 'Delete Account', danger: true, run: () => deleteAccount(close) }],
        },
      ],
    };
  };
})();
