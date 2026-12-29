/* global $, tr, api, profiles, ask, flash, focusSide, setFocus */
// The user's account: register, log in and manage. You need one to use the app: accountGate() locks it until you're logged in.
(() => {
  const el = $('#account');
  const btn = $('#account-open');
  const forms = { register: $('#acc-register'), code: $('#acc-code'), login: $('#acc-login'), forgot: $('#acc-forgot'), reset: $('#acc-reset'), profile: $('#acc-profile'), password: $('#acc-password'), remove: $('#acc-remove') };
  let st = { enabled: false, account: null, icons: {} };
  const OUT = ['register', 'code', 'login', 'forgot', 'reset']; // the screens when logged out
  const TAB = { register: 'register', code: 'register', login: 'login', forgot: 'login', reset: 'login' };
  let mode = 'register';
  let passGate = null; // set while the app is locked
  let gate = null; // the promise that goes with it
  let back = 'tree';
  let pane = null; // which form is open instead of your profile: 'profile', 'password' or 'remove'
  let working = false;

  const iconOf = (key) => st.icons[key] || '👤';
  /** Your photo, over the icon. */
  const photoOn = (span) => { const p = st.profile; if (p?.face) profiles.face(span, p.photo, () => Promise.resolve(p.face)); };

  function draw() {
    const a = st.account;
    btn.hidden = !st.enabled;
    $('#logout-btn').hidden = !a;
    const face = document.createElement('span');
    face.className = 'avatar';
    face.textContent = iconOf(a?.icon);
    photoOn(face);
    btn.textContent = a ? tr('👤 Your account') : tr('👤 Log in or create an account');
    const name = document.createElement('span');
    name.className = 'me-name';
    name.textContent = a ? a.username : tr('Not logged in');
    $('#me-label').replaceChildren(...(st.enabled ? [face, name] : [tr('⚙ Settings')]));
    el.classList.toggle('mine', !!a);
    $('#acc-title').textContent = a ? tr('Your profile') : tr('Join fAIerball');
    $('#acc-tabs').hidden = !!a;
    $('#acc-tabs').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.mode === TAB[mode]));
    OUT.forEach((m) => { forms[m].hidden = !!a || mode !== m; });
    $('#acc-manage').hidden = !a;
    $('#acc-close').hidden = !!passGate;
    el.classList.toggle('welcome-bg', !!passGate);
    $('#app').inert = !!passGate; // no way around it with Tab either
  }

  function buildIcons() {
    document.querySelectorAll('.acc-icons').forEach((box) => {
      box.replaceChildren(...Object.entries(st.icons).map(([key, icon]) => {
        const label = document.createElement('label');
        const input = document.createElement('input');
        Object.assign(input, { type: 'radio', name: 'icon', value: key });
        input.setAttribute('aria-label', key);
        const face = document.createElement('span');
        face.textContent = icon;
        label.append(input, face);
        return label;
      }));
    });
    const keys = Object.keys(st.icons);
    forms.register.elements.icon.value = keys[Math.floor(Math.random() * keys.length)];
  }

  /** Your profile, the way friends see it. */
  function showCard() {
    const p = st.profile;
    $('#acc-name').textContent = st.account.username;
    $('#acc-face').textContent = iconOf(st.account.icon);
    photoOn($('#acc-face'));
    $('#acc-nophoto').hidden = !p?.photo;
    $('#acc-pick').disabled = !p;
    $('#acc-tokens').textContent = used === null ? '…' : new Intl.NumberFormat(document.documentElement.lang || 'en').format(used);
    if (!p) {
      const text = document.createElement('p');
      text.className = 'muted';
      text.textContent = loading ? '…' : tr('Your profile can\'t be loaded now. Try again later.');
      $('#acc-card').replaceChildren(text);
      return;
    }
    // The server may not have the latest count of this computer yet
    $('#acc-card').replaceChildren(...profiles.card({ ...p, tokens: p.show_tokens ? Math.max(p.tokens || 0, used || 0) : null, days: p.show_days ? p.days : null }));
  }
  let used = null; // tokens on this computer; counted here, also when friends don't see them
  let loading = false;
  function fillProfile() {
    const f = forms.profile.elements;
    const p = st.profile;
    $('#acc-email').textContent = st.account.email;
    f.icon.value = st.account.icon;
    $('#acc-more').hidden = !p;
    if (!p) return;
    for (const k of ['bio', 'github', 'instagram', 'linkedin']) f[k].value = p[k] || '';
    for (const k of ['show_tokens', 'show_days']) f[k].checked = p[k];
  }
  const PANES = { profile: 'Edit profile', password: 'Change password', remove: 'Delete account' };
  /** A form, or your profile with null. */
  function openPane(to) {
    pane = to;
    menu(false);
    wipe();
    $('#acc-view').hidden = !!to;
    $('#acc-back').hidden = !to;
    for (const k of Object.keys(PANES)) { forms[k].hidden = k !== to; showErrors(forms[k], { ok: true }); }
    $('#acc-title').textContent = tr(to ? PANES[to] : 'Your profile');
    if (to === 'profile') fillProfile(); else if (!to) showCard();
    $('#acc-manage').scrollTop = 0;
    (to ? forms[to].querySelector(to === 'profile' && st.profile ? 'textarea' : 'input:checked, input:not([type=radio])') : $('#acc-photo')).focus();
  }
  function menu(open) {
    $('#acc-menu').hidden = !open;
    $('#acc-photo').setAttribute('aria-expanded', String(open));
    if (open) $('#acc-menu button').focus();
  }
  /** A small square from the middle. Drawing it again also removes what cameras hide in a photo, such as the place. */
  async function setPhoto(file) {
    if (working || !st.profile) return;
    working = true;
    try {
      let bytes = null;
      if (file) {
        try {
          const bmp = await createImageBitmap(file);
          const side = Math.min(bmp.width, bmp.height);
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 256;
          canvas.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 256, 256);
          bmp.close();
          bytes = new Uint8Array(await (await new Promise((done) => canvas.toBlob(done, 'image/webp', 0.85))).arrayBuffer());
        } catch { flash(tr('This file is not a photo that can be used.')); return; }
      }
      const r = await api.account('photo', { bytes });
      st = r;
      draw();
      if (r.reason === 'loggedout') { mode = 'login'; lock(); showErrors(forms.login, r); return; }
      showCard(); // the form is left alone: there may be changes that aren't saved yet
      $('#acc-photo-error').textContent = r.ok ? '' : Object.values(r.errors)[0] || tr('The fAIerball server can\'t be reached. Try again later.');
      if (!r.ok) return;
      flash(file ? tr('Profile photo saved ✓') : tr('Profile photo removed'));
    } finally { working = false; }
  }
  $('#acc-photo').addEventListener('click', () => menu($('#acc-menu').hidden));
  $('#acc-pick').addEventListener('click', () => { menu(false); $('#acc-file').click(); });
  $('#acc-back').addEventListener('click', () => openPane(null));
  $('#acc-menu').addEventListener('click', (e) => { const b = e.target.closest('[data-pane]'); if (b) openPane(b.dataset.pane); });
  $('#acc-menu').addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const all = [...$('#acc-menu').querySelectorAll('button:not([hidden]):not(:disabled)')];
    all[(all.indexOf(document.activeElement) + step + all.length) % all.length].focus();
  });
  el.addEventListener('pointerdown', (e) => { if (!e.target.closest('.acc-top')) menu(false); });
  $('#acc-file').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) setPhoto(f); e.target.value = ''; });
  $('#acc-nophoto').addEventListener('click', () => { menu(false); setPhoto(null); });
  el.addEventListener('paste', (e) => { const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith('image/')); if (f && st.account) { e.preventDefault(); setPhoto(f); } });

  function showErrors(f, r) {
    f.querySelectorAll('.error').forEach((x) => { x.textContent = ''; });
    if (r.ok) return;
    const rest = [];
    for (const [field, msg] of Object.entries(r.errors)) {
      const spot = f.querySelector(`.error[data-for="${CSS.escape(field)}"]`);
      if (spot && !spot.closest('[hidden]')) spot.textContent = msg; else rest.push(msg);
    }
    if (r.reason === 'offline') rest.push(tr('The fAIerball server can\'t be reached. Try again later.'));
    if (r.reason === 'busy') rest.push(tr('Too many attempts. Wait a while and try again.'));
    if (r.reason === 'loggedout') rest.push(tr('You have been logged out. Log in again.'));
    f.querySelector('.error[data-for="form"]').textContent = rest.join(' ');
  }

  const read = (...fs) => Object.assign({}, ...fs.map((f) => Object.fromEntries(new FormData(f))));
  /** Send a form; `then` runs when it worked. `data`: what to send, normally the form itself. */
  function onSubmit(f, action, then, check, data = () => read(f)) {
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (working) return;
      const wrong = check?.();
      if (wrong) { showErrors(f, { errors: wrong }); return; }
      working = true;
      const submit = f.querySelector('[type=submit]');
      submit.disabled = true;
      try {
        const r = await api.account(action, data());
        st = r;
        draw();
        // Our server being down must not lock anyone out of the app
        if (passGate && r.reason === 'offline') $('#acc-later').hidden = false;
        if (r.reason === 'loggedout') { mode = 'login'; lock(); showErrors(forms.login, r); return; }
        showErrors(f, r);
        if (r.ok) then();
        // Shouldn't happen, but if the first step has a problem after all: show it there
        else if (f === forms.code && !r.errors.code && r.reason === 'invalid') { go('register'); showErrors(forms.register, r); }
      } finally { working = false; submit.disabled = false; }
    });
  }

  const same = (f) => () => (f.elements.password.value === f.elements.again.value ? null : { again: tr('The passwords are not the same.') });
  const wipe = () => Object.values(forms).forEach((f) => f.querySelectorAll('[type=password], [name=code]').forEach((x) => { x.value = ''; }));
  /** Another screen, with the cursor in the first field. */
  function go(to) {
    mode = to;
    showErrors(forms[to], { ok: true });
    draw();
    forms[to].querySelector('input:not([type=radio])').focus();
  }
  /** A code is on its way to the address in form `from`. */
  function sent(from, to) {
    forms[to].querySelector('.acc-sent').textContent = tr(to === 'reset' // the server doesn't tell whether there is an account
      ? 'Is there an account for {email}? Then a code is on its way. Nothing there? Look in your spam folder, or create an account.'
      : 'We sent a code to {email}. Nothing there? Look in your spam folder too.', { email: from.elements.email.value.trim() });
    forms[to].elements.code.value = '';
    go(to);
  }
  const welcome = () => { const name = st.account.username; mode = 'login'; close(true); flash(tr('Welcome, {name}! 🔥', { name })); };
  onSubmit(forms.register, 'registerCode', () => sent(forms.register, 'code'), same(forms.register));
  onSubmit(forms.code, 'register', welcome, null, () => read(forms.register, forms.code));
  onSubmit(forms.forgot, 'resetCode', () => sent(forms.forgot, 'reset'));
  onSubmit(forms.reset, 'reset', welcome, same(forms.reset), () => read(forms.forgot, forms.reset));
  onSubmit(forms.login, 'login', welcome);
  onSubmit(forms.profile, 'update', () => { openPane(null); flash(tr('Profile saved ✓')); });
  onSubmit(forms.password, 'password', () => { openPane(null); flash(tr('Password changed. Other devices have been logged out.')); }, same(forms.password));
  onSubmit(forms.remove, 'remove', () => { mode = 'register'; close(true); lock(); flash(tr('Your account has been deleted.')); });

  async function logout() {
    st = await api.account('logout');
    mode = 'login';
    close(true);
    lock();
  }
  $('#acc-logout').addEventListener('click', logout);
  $('#logout-btn').addEventListener('click', async () => {
    if (await ask({ title: tr('Log out?'), body: tr('Your messages stay on this computer, and Claude goes on with what he is doing.'), ok: tr('Log out') })) logout();
  });

  function open() {
    back = focusSide;
    Object.values(forms).forEach((f) => showErrors(f, { ok: true }));
    wipe();
    if (mode === 'code') mode = 'register'; // the passwords are gone, so start over
    if (mode === 'reset') mode = 'forgot';
    $('#acc-later').hidden = true;
    draw();
    el.hidden = false;
    if (!st.account) { forms[mode].querySelector('input:not([type=radio])').focus(); return; }
    loading = true;
    openPane(null);
    api.tokens().then((n) => { used = n; if (st.account) showCard(); });
    // Friends and days may have changed
    const had = !!st.profile;
    api.account('refresh').then((r) => {
      loading = false;
      if (working || el.hidden || !st.account) return;
      if (!r.account) { window.accountLost(); return; }
      st = r;
      draw();
      openTitle();
      showCard();
      if (!had && pane === 'profile') fillProfile();
    });
  }
  const openTitle = () => { if (st.account) $('#acc-title').textContent = tr(pane ? PANES[pane] : 'Your profile'); };
  /** `done`: logged in, or allowed to go on without. While the app is locked you can't just close it. */
  function close(done = false) {
    if (passGate && !done) return;
    el.hidden = true;
    wipe();
    const go = passGate;
    passGate = gate = null;
    draw();
    setFocus(back);
    go?.();
  }
  /** Lock the app until there is an account again. Work that is running just continues. */
  function lock() {
    if (!st.enabled || st.account) return Promise.resolve();
    gate ||= new Promise((resolve) => { passGate = resolve; open(); });
    return gate;
  }

  $('#acc-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]');
    if (!b) return;
    go(b.dataset.mode);
  });
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-go], [data-resend]');
    if (!b || working) return;
    if (b.dataset.go) { go(b.dataset.go); return; }
    working = b.disabled = true;
    try {
      const [from, to, action] = mode === 'code' ? [forms.register, forms.code, 'registerCode'] : [forms.forgot, forms.reset, 'resetCode'];
      const r = await api.account(action, read(from));
      showErrors(to, r);
      if (r.ok) flash(tr(to === forms.reset ? 'If there is an account, a new code is on its way.' : 'A new code is on its way.'));
    } finally { working = b.disabled = false; }
  });
  el.addEventListener('click', (e) => { if (e.target.closest('[data-privacy]')) api.openExternal(`https://github.com/MK-Mees/faierball/blob/main/PRIVACY${document.documentElement.lang === 'nl' ? '.nl' : ''}.md`); });
  btn.addEventListener('click', open);
  $('#acc-close').addEventListener('click', () => close());
  $('#acc-later').addEventListener('click', () => close(true));
  el.addEventListener('mousedown', (e) => { if (e.target === el) close(); });
  el.addEventListener('keydown', (e) => { if (e.key !== 'Escape') return; e.preventDefault(); if (!$('#acc-menu').hidden) { menu(false); $('#acc-photo').focus(); } else if (st.account && pane) openPane(null); else close(); });
  document.addEventListener('langchange', () => { draw(); if (!el.hidden && st.account) { openTitle(); showCard(); } });

  const ready = api.account('state').then((r) => { st = r; buildIcons(); draw(); });
  // Changed or logged out on another device? Without a connection we keep what we know.
  ready.then(() => { if (st.account) api.account('refresh').then((r) => {
    st = r;
    if (!st.account) { mode = 'login'; close(true); lock(); showErrors(forms.login, r); } else if (el.hidden) draw();
  }); });

  /** Logged out by the server, for example because the password was changed on another device. */
  window.accountLost = async () => {
    if (passGate || !st.account || working) return;
    st = await api.account('state');
    if (st.account) return;
    mode = 'login';
    close(true);
    lock();
    showErrors(forms.login, { ok: false, reason: 'loggedout', errors: {} });
  };
  window.accountOpen = () => !el.hidden;
  /** At startup: resolves once there is an account. */
  window.accountGate = () => ready.then(lock);
})();
