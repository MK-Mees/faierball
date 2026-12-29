/* global $ */
// The menu above your name: account, friends, settings and logging out. The items themselves work in account.js, friends.js and renderer.js.
(() => {
  const btn = $('#account-btn');
  const menu = $('#me-menu');
  const items = () => [...menu.querySelectorAll('button:not([hidden])')];

  function toggle(open) {
    menu.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    if (open) items()[0].focus();
  }
  btn.addEventListener('click', () => {
    if (items().length === 1) items()[0].click(); // without accounts there are only the settings
    else toggle(menu.hidden);
  });
  btn.addEventListener('keydown', (e) => { if (e.key === 'ArrowUp' && menu.hidden) { e.preventDefault(); btn.click(); } });
  // Close first: what an item opens takes the focus
  menu.addEventListener('click', (e) => { if (e.target.closest('button')) toggle(false); }, true);
  menu.addEventListener('keydown', (e) => {
    const all = items();
    const i = all.indexOf(document.activeElement);
    const to = { ArrowDown: (i + 1) % all.length, ArrowUp: (i - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); all[to].focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); toggle(false); btn.focus(); }
  });
  $('#me').addEventListener('focusout', (e) => { if (e.relatedTarget && !$('#me').contains(e.relatedTarget)) toggle(false); });
  document.addEventListener('pointerdown', (e) => { if (!$('#me').contains(e.target)) toggle(false); }, true);
  window.addEventListener('blur', () => toggle(false)); // also a click in the preview, which is a page of its own
})();
