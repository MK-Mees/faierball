/* global api, $, SETTINGS, startWorkspace, flash */
// First-run welcome: project folder, Claude Code check, GitHub check, start command.
(() => {
  const el = $('#welcome');
  const f = $('#welcome-form');
  const goBtn = $('#w-go');
  const SKIP = '--dangerously-skip-permissions';
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  let rootOk = false;
  let pollTimer = null;

  const status = (id, kind, html) => { $(id).className = 'w-status ' + kind; $(id).innerHTML = html; };
  const updateGo = () => { goBtn.disabled = !rootOk; };

  // ---------- 1. project folder ----------
  async function checkRoot() {
    const v = f.root.value.trim();
    rootOk = false;
    if (!v) { status('#w-root-status', '', ''); updateGo(); return; }
    try {
      const s = await api.setSettings({ root: v });
      f.root.value = s.root;
      const dirs = (await api.list(s.root)).filter((e) => e.dir);
      rootOk = true;
      if (dirs.length) {
        const names = dirs.slice(0, 4).map((d) => esc(d.name)).join(', ') + (dirs.length > 4 ? ', …' : '');
        status('#w-root-status', 'ok', `✓ ${dirs.length} ${dirs.length === 1 ? 'project' : 'projecten'} gevonden: ${names}`);
      } else {
        status('#w-root-status', 'warn', '⚠ Geen submappen gevonden. Weet je zeker dat dit de map met je projecten is?');
      }
    } catch (e) {
      status('#w-root-status', 'bad', '✗ ' + esc(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')));
    }
    updateGo();
  }
  $('#w-pick').addEventListener('click', async () => {
    const dir = await api.pickDir(f.root.value || undefined);
    if (dir) { f.root.value = dir; checkRoot(); }
  });
  f.root.addEventListener('change', checkRoot);

  // ---------- 2 + 3. tools ----------
  async function checkTools() {
    const r = await api.setupCheck();
    if (r.claude.ok) {
      status('#w-claude-status', 'ok', `✓ Gevonden${r.claude.version ? ' · ' + esc(r.claude.version) : ''}`);
      $('#w-claude-help').hidden = true;
    } else {
      status('#w-claude-status', 'bad', '✗ Claude Code is niet gevonden op deze computer.');
      $('#w-claude-help').hidden = false;
    }
    $('#w-gh-install').hidden = true;
    $('#w-gh-login').hidden = true;
    if (r.gh.authed) {
      status('#w-gh-status', 'ok', `✓ Ingelogd${r.gh.user ? ' als <b>' + esc(r.gh.user) + '</b>' : ''}`);
      stopPoll();
    } else if (r.gh.installed) {
      status('#w-gh-status', 'warn', 'GitHub CLI is geïnstalleerd, maar je bent nog niet ingelogd.');
      $('#w-gh-login').hidden = false;
    } else {
      status('#w-gh-status', 'warn', 'GitHub CLI is niet geïnstalleerd. Zonder werkt alles, behalve het issues-paneel.');
      $('#w-gh-install').hidden = false;
    }
    return r;
  }
  const stopPoll = () => { clearInterval(pollTimer); pollTimer = null; };

  $('#w-gh-login-btn').addEventListener('click', () => {
    api.ghLogin();
    status('#w-gh-status', 'warn', 'Volg de stappen in het geopende venster…');
    stopPoll();
    const start = Date.now();
    pollTimer = setInterval(async () => {
      const r = await checkTools();
      if (r.gh.authed || Date.now() - start > 180000) stopPoll();
    }, 4000);
  });

  f.addEventListener('click', (e) => {
    const copy = e.target.closest('[data-copy]');
    if (copy) {
      api.clipWrite(copy.dataset.copy);
      copy.textContent = 'Gekopieerd ✓';
      setTimeout(() => { copy.textContent = 'Kopieer'; }, 1500);
    }
    if (e.target.closest('[data-recheck]')) {
      status('#w-claude-status', '', 'Controleren…');
      status('#w-gh-status', '', 'Controleren…');
      checkTools();
    }
    const a = e.target.closest('a[data-href]');
    if (a) { e.preventDefault(); api.openExternal(a.dataset.href); }
  });

  // ---------- 4. start command ----------
  const syncSkip = () => { f.skip.checked = f.claudeCmd.value.includes(SKIP); };
  f.claudeCmd.addEventListener('input', syncSkip);
  f.skip.addEventListener('change', () => {
    let cmd = f.claudeCmd.value.replace(SKIP, '').replace(/\s+/g, ' ').trim() || 'claude';
    if (f.skip.checked) cmd += ' ' + SKIP;
    f.claudeCmd.value = cmd;
  });

  // ---------- finish ----------
  f.addEventListener('keydown', (e) => { if (e.key === 'Escape') e.preventDefault(); }); // required, can't skip
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!rootOk) return;
    try {
      const s = await api.setSettings({ root: f.root.value, claudeCmd: f.claudeCmd.value, onboarded: true });
      Object.assign(SETTINGS, s);
      stopPoll();
      el.hidden = true;
      await startWorkspace();
      flash('Klaar! Kies een project en druk op Enter 🔥');
    } catch (err) {
      $('#w-error').textContent = err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
    }
  });

  window.showWelcome = () => {
    f.root.value = SETTINGS.root || '';
    f.claudeCmd.value = SETTINGS.claudeCmd || 'claude ' + SKIP;
    syncSkip();
    el.hidden = false;
    updateGo();
    if (f.root.value) checkRoot();
    checkTools();
    (f.root.value ? goBtn : $('#w-pick')).focus();
  };
  window.welcomeOpen = () => !el.hidden;
})();
