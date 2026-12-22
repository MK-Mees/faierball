/* global api, $, tr, ROOT, focusSide, refreshTree, visible, select, openTerminal, setFocus, flash */
// New project dialog: an empty folder (optionally with git) or a fresh Laravel app.
(() => {
  const el = $('#newproj');
  const f = $('#newproj-form');
  const err = $('#np-error');
  let back = 'tree';
  let working = false;

  const isLaravel = () => f.elements.type.value === 'laravel';
  function sync() {
    $('#np-git').hidden = isLaravel();
    $('#np-hint').hidden = !isLaravel();
  }

  async function show() {
    back = focusSide;
    f.reset();
    err.textContent = '';
    $('#np-laravel').hidden = true;
    sync();
    el.hidden = false;
    f.elements.name.focus();
    $('#np-laravel').hidden = !(await api.hasLaravel());
  }
  function close() { el.hidden = true; setFocus(back); }

  f.addEventListener('change', sync);
  f.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } });
  el.addEventListener('mousedown', (e) => { if (e.target === el) close(); });
  el.querySelectorAll('[data-np-close]').forEach((b) => b.addEventListener('click', close));

  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (working) return;
    working = true;
    const name = f.elements.name.value.trim();
    try {
      if (isLaravel()) {
        await api.projectCheck(name);
        el.hidden = true;
        await openTerminal(ROOT, `laravel new ${name}`, { title: `laravel new ${name}` });
      } else {
        const { dir, warning } = await api.projectCreate(name, f.elements.git.checked);
        el.hidden = true;
        await refreshTree();
        const i = visible.findIndex((n) => n.path === dir);
        if (i >= 0) select(i);
        await openTerminal(dir);
        flash(warning || tr('{name} has been created 🔥', { name }));
      }
    } catch (ex) {
      err.textContent = ex.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
    } finally { working = false; }
  });

  $('#newproj-btn').addEventListener('click', show);
  window.showNewProject = show;
  window.newProjectOpen = () => !el.hidden;
})();
