/* global tr, api */
// The pieces of a profile, for your own (account.js) and those of friends (friends.js)
(() => {
  const make = (tag, cls, text) => { const x = document.createElement(tag); if (cls) x.className = cls; if (text !== undefined) x.textContent = text; return x; };
  const lang = () => document.documentElement.lang || 'en';
  const key = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  const before = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - n);

  // ---------- Photos ----------
  const faces = new Map(); // version -> { url } or a promise of it
  /** Put a photo over the icon in `span`. `load` resolves to { type, bytes } or null. */
  function face(span, version, load) {
    const put = (url) => { const img = make('img', 'face'); img.src = url; img.alt = ''; span.append(img); };
    const known = faces.get(version);
    if (known?.url) { put(known.url); return; }
    const job = known || load().then((p) => {
      if (!p) { faces.delete(version); return null; }
      const url = URL.createObjectURL(new Blob([p.bytes], { type: p.type }));
      faces.set(version, { url });
      return url;
    }, () => { faces.delete(version); return null; });
    if (!known) faces.set(version, job);
    job.then((url) => { if (url) put(url); });
  }
  function forget() { for (const f of faces.values()) if (f.url) URL.revokeObjectURL(f.url); faces.clear(); }

  // ---------- Links ----------
  const SITES = { github: ['GitHub', 'https://github.com/'], instagram: ['Instagram', 'https://www.instagram.com/'], linkedin: ['LinkedIn', 'https://www.linkedin.com/in/'] };
  function links(p) {
    const box = make('div', 'pf-links');
    for (const [site, [name, address]] of Object.entries(SITES)) {
      if (!p[site]) continue;
      const b = make('button', 'ghost', name + ' ↗');
      b.type = 'button';
      b.title = p[site];
      b.addEventListener('click', () => api.openExternal(address + encodeURIComponent(p[site])));
      box.append(b);
    }
    return box;
  }

  // ---------- Numbers and days ----------
  /** Days in a row up to today, or up to yesterday: today isn't over yet. */
  function streak(days) {
    const all = new Set(days);
    const now = new Date();
    let n = 0;
    for (let i = all.has(key(now)) ? 0 : 1; all.has(key(before(now, i))); i++) n++;
    return n;
  }
  function stats(p) {
    const box = make('div', 'pf-stats');
    const add = (value, label, title = '') => { const s = make('div'); s.title = title; s.append(make('b', '', value), make('small', '', label)); box.append(s); };
    if (p.days) { const n = streak(p.days); add((n ? '🔥 ' : '') + n, n === 1 ? tr('day in a row') : tr('days in a row')); }
    if (Number.isFinite(p.tokens)) add(new Intl.NumberFormat(lang(), { notation: 'compact', maximumFractionDigits: 1 }).format(p.tokens), tr('Claude tokens'), new Intl.NumberFormat(lang()).format(p.tokens));
    if (Number.isFinite(p.friends)) add(String(p.friends), p.friends === 1 ? tr('friend') : tr('friends'));
    return box;
  }
  const WEEKS = 26;
  /** One block per day, a column per week, for half a year. */
  function chart(days) {
    const all = new Set(days);
    const now = new Date();
    const first = before(now, (now.getDay() + 6) % 7 + 7 * (WEEKS - 1)); // a Monday
    const box = make('div', 'pf-chart');
    const months = make('div', 'pf-months');
    const grid = make('div', 'pf-days');
    let n = 0;
    let month = -1;
    let free = 0; // room after the last label
    for (let i = 0; ; i++) {
      const d = before(first, -i);
      if (key(d) > key(now)) break;
      if (i % 7 === 0 && d.getMonth() !== month) {
        const week = i / 7;
        if (week >= free && (month !== -1 || d.getDate() <= 14) && week < WEEKS - 1) {
          const m = make('span', '', d.toLocaleDateString(lang(), { month: 'short' }));
          m.style.gridColumn = `${week + 1} / span 3`;
          months.append(m);
          free = week + 3;
        }
        month = d.getMonth();
      }
      const on = all.has(key(d));
      if (on) n++;
      const cell = make('i', on ? 'on' : '');
      cell.title = d.toLocaleDateString(lang(), { weekday: 'long', day: 'numeric', month: 'long' }) + (on ? ' ✓' : '');
      grid.append(cell);
    }
    const text = n === 1 ? tr('1 day in fAIerball in the last half year') : tr('{n} days in fAIerball in the last half year', { n });
    grid.setAttribute('role', 'img');
    grid.setAttribute('aria-label', text);
    box.append(months, grid, make('small', 'muted', text));
    return box;
  }

  /** Everything under the name. What someone doesn't share is null, and left out. */
  function card(p) {
    const parts = [];
    if (p.bio) parts.push(make('p', 'pf-bio', p.bio));
    parts.push(links(p), stats(p));
    if (p.days) parts.push(chart(p.days));
    return parts;
  }

  window.profiles = { face, forget, card };
})();
