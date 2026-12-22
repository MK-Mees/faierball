/* global $, tr, rootNodes, projMru, projName, tabsOf, markHtml, projStatus, openProject, activateProject, setFocus, focusSide */
// Switch project. Ctrl+Tab: hold Ctrl, Tab through open projects, release to go there. Ctrl+P: search all projects.
(() => {
  const el = $('#switcher');
  const input = $('#sw-input');
  const listEl = $('#sw-list');
  let mode = null; // 'cycle' | 'search'
  let items = [];
  let sel = 0;
  let back = 'tree';

  function render() {
    listEl.replaceChildren(...items.map((p, i) => {
      const row = document.createElement('div');
      row.className = 'sw' + (tabsOf(p).length ? ' open' : '') + (i === sel ? ' sel' : '');
      row.dataset.i = i;
      row.innerHTML = `<span class="label"></span>${markHtml(projStatus(p))}`;
      row.querySelector('.label').textContent = projName(p);
      return row;
    }));
    if (!items.length) listEl.innerHTML = `<div class="iss-empty muted">${tr('No project found.')}</div>`;
    listEl.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
  }

  function open(m) {
    if (!mode) back = focusSide;
    mode = m;
    input.hidden = m === 'cycle';
    el.hidden = false;
  }
  function close(restore = true) {
    mode = null;
    el.hidden = true;
    if (restore) setFocus(back);
  }
  function go(p) {
    close(!p);
    if (p) openProject(p);
  }

  function cycle(dir) {
    if (mode === 'search') { move(dir); return; }
    if (!mode) {
      if (projMru.length < 2) return;
      items = [...projMru];
      sel = 0;
      open('cycle');
    }
    move(dir);
  }
  function move(dir) {
    if (!items.length) return;
    sel = (sel + dir + items.length) % items.length;
    render();
  }

  /** Lower is better, -1 = no match. Letters may be apart: "nst" finds news-stealer. */
  function score(name, q) {
    const n = name.toLowerCase();
    const at = n.indexOf(q);
    if (at >= 0) return at;
    let i = -1;
    for (const ch of q) { i = n.indexOf(ch, i + 1); if (i < 0) return -1; }
    return 100 + i;
  }
  function filter() {
    const q = input.value.trim().toLowerCase();
    const all = [...projMru, ...rootNodes.filter((n) => n.dir && !projMru.includes(n.path)).map((n) => n.path)];
    items = all.map((p) => ({ p, s: score(projName(p), q) })).filter((x) => x.s >= 0).sort((a, b) => a.s - b.s).map((x) => x.p);
    sel = 0;
    render();
  }
  function search() {
    if (mode === 'search') { close(); return; }
    open('search');
    input.value = '';
    filter();
    if (projMru.length > 1) move(1); // Enter right away = previous project
    input.focus();
  }

  input.addEventListener('input', filter);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') move(1);
    else if (e.key === 'ArrowUp') move(-1);
    else if (e.key === 'Enter') go(items[sel]);
    else if (e.key === 'Escape') close();
    else return;
    e.preventDefault();
  });
  document.addEventListener('keydown', (e) => {
    if (mode === 'cycle' && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  }, true);
  el.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const row = e.target.closest('.sw');
    if (row) go(items[+row.dataset.i]);
    else if (e.target === el) close();
  });
  window.addEventListener('blur', () => { if (mode === 'cycle') close(false); });

  window.switcher = { cycle, search, commit: () => { if (mode === 'cycle') go(items[sel]); } };
})();
