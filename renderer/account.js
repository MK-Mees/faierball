/* global $, tr, api, ask, flash, focusSide, setFocus */
// The user's account: register, log in and manage. You need one to use the app: accountGate() locks it until you're logged in.
(() => {
  const el = $('#account');
  const btn = $('#account-btn');
  const forms = { register: $('#acc-register'), login: $('#acc-login'), profile: $('#acc-profile'), password: $('#acc-password'), remove: $('#acc-remove') };
  let st = { enabled: false, account: null, icons: {} };
  let mode = 'register'; // when logged out
  let passGate = null; // set while the app is locked
  let gate = null; // the promise that goes with it
  let back = 'tree';
  let working = false;

  const iconOf = (key) => st.icons[key] || '👤';

  function draw() {
    const a = st.account;
    btn.hidden = !st.enabled;
    const face = document.createElement('span');
    face.className = 'avatar';
    face.textContent = iconOf(a?.icon);
    btn.replaceChildren(face, a ? a.username : tr('Create an account'));
    $('#acc-title').textContent = a ? tr('Your account') : tr('Join fAIerball');
    $('#acc-tabs').hidden = !!a;
    $('#acc-tabs').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
    forms.register.hidden = !!a || mode !== 'register';
    forms.login.hidden = !!a || mode !== 'login';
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

  function fillProfile() {
    $('#acc-name').textContent = st.account.username;
    $('#acc-email').textContent = st.account.email;
    forms.profile.elements.icon.value = st.account.icon;
    showFace();
  }
  /** The big circle follows your choice; it is only saved with the button. */
  function showFace() { $('#acc-face').textContent = iconOf(forms.profile.elements.icon.value); }

  function showErrors(f, r) {
    f.querySelectorAll('.error').forEach((x) => { x.textContent = ''; });
    if (r.ok) return;
    const rest = [];
    for (const [field, msg] of Object.entries(r.errors)) {
      const spot = f.querySelector(`.error[data-for="${CSS.escape(field)}"]`);
      if (spot && !spot.closest('[hidden]')) spot.textContent = msg; else rest.push(msg);
    }
    if (r.reason === 'offline') rest.push(tr('The fAIerball server can\'t be reached. Try again later.'));
    if (r.reason === 'busy') rest.push(tr('Too many attempts. Wait a minute and try again.'));
    if (r.reason === 'loggedout') rest.push(tr('You have been logged out. Log in again.'));
    f.querySelector('.error[data-for="form"]').textContent = rest.join(' ');
  }

  /** Send a form; `then` runs when it worked. */
  function onSubmit(f, action, then, check) {
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (working) return;
      const wrong = check?.();
      if (wrong) { showErrors(f, { errors: wrong }); return; }
      working = true;
      const submit = f.querySelector('[type=submit]');
      submit.disabled = true;
      try {
        const r = await api.account(action, Object.fromEntries(new FormData(f)));
        st = r;
        draw();
        // Our server being down must not lock anyone out of the app
        if (passGate && r.reason === 'offline') $('#acc-later').hidden = false;
        if (r.reason === 'loggedout') { mode = 'login'; lock(); showErrors(forms.login, r); return; }
        showErrors(f, r);
        if (r.ok) { f.querySelectorAll('[type=password]').forEach((x) => { x.value = ''; }); then(); }
      } finally { working = false; submit.disabled = false; }
    });
  }

  const same = (f) => () => (f.elements.password.value === f.elements.again.value ? null : { again: tr('The passwords are not the same.') });
  const welcome = () => { const name = st.account.username; close(true); flash(tr('Welcome, {name}! 🔥', { name })); };
  onSubmit(forms.register, 'register', welcome, same(forms.register));
  onSubmit(forms.login, 'login', welcome);
  onSubmit(forms.profile, 'update', () => { fillProfile(); flash(tr('Account saved ✓')); });
  onSubmit(forms.password, 'password', () => { $('#acc-pass').open = false; flash(tr('Password changed. Other devices have been logged out.')); }, same(forms.password));
  onSubmit(forms.remove, 'remove', () => { mode = 'register'; close(true); lock(); flash(tr('Your account has been deleted.')); });
  forms.profile.addEventListener('input', showFace);

  $('#acc-logout').addEventListener('click', async () => {
    st = await api.account('logout');
    mode = 'login';
    close(true);
    lock();
  });

  function open() {
    back = focusSide;
    Object.values(forms).forEach((f) => { showErrors(f, { ok: true }); f.querySelectorAll('[type=password]').forEach((x) => { x.value = ''; }); });
    el.querySelectorAll('details').forEach((d) => { d.open = false; });
    $('#acc-later').hidden = true;
    if (st.account) fillProfile();
    draw();
    el.hidden = false;
    (st.account ? forms.profile.querySelector('input:checked') || $('#acc-close') : mode === 'login' ? forms.login.elements.login : forms.register.elements.username).focus();
  }
  /** `done`: logged in, or allowed to go on without. While the app is locked you can't just close it. */
  function close(done = false) {
    if (passGate && !done) return;
    el.hidden = true;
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
    mode = b.dataset.mode;
    draw();
    forms[mode].querySelector('input:not([type=radio])').focus();
  });
  btn.addEventListener('click', open);
  $('#acc-close').addEventListener('click', () => close());
  $('#acc-later').addEventListener('click', () => close(true));
  el.addEventListener('mousedown', (e) => { if (e.target === el) close(); });
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } });
  document.addEventListener('langchange', draw);

  const ready = api.account('state').then((r) => { st = r; buildIcons(); draw(); });
  // Changed or logged out on another device? Without a connection we keep what we know.
  ready.then(() => { if (st.account) api.account('refresh').then((r) => {
    st = r;
    if (!st.account) { mode = 'login'; close(true); lock(); showErrors(forms.login, r); } else if (el.hidden) draw();
  }); });

  window.accountOpen = () => !el.hidden;
  /** At startup: resolves once there is an account. */
  window.accountGate = () => ready.then(lock);
})();
