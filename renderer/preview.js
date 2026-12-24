/* global api, $, tr, flash, focusSide, setFocus */
// Live preview at the bottom of the right panel: the site of the project in context, in a <webview>.
// lib/preview.js decides what the page may do and which links leave for the real browser.
(() => {
  const DESKTOP_W = 1280; // 1280x720: the shape of a 1920x1080 screen, but still readable when scaled down
  const RATIO = 9 / 16;
  const RETRY_MS = 4000;
  const panel = $('#issues');
  const box = $('#preview');
  const inner = $('#pv-box');
  const split = $('#pv-split');
  const view = $('#pv-view');
  const msgEl = $('#pv-msg');
  const barEl = $('#pv-bar');
  const urlEl = $('#pv-url');
  const toggleBtn = $('#pv-toggle');
  const deskBtn = $('#pv-desktop');
  const zoomBtn = $('#pv-zoom');

  // per project: {open, desktop, url, zoom} (desktop unless turned off; url only when it was typed in; zoom on top of the normal size)
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('preview')) || {}; } catch {}
  const last = new Map(); // project -> page you were on, until the app closes
  let project = null;
  let herdUrl = '';
  let web = null; // the <webview>, only there while the preview is open
  let ready = false; // its methods throw before the first page
  let failed = false;
  let retry;
  let growTimer;
  let seq = 0;

  const cfg = () => saved[project] || {};
  const save = (patch) => { saved[project] = { ...cfg(), ...patch }; localStorage.setItem('preview', JSON.stringify(saved)); };
  const desktop = () => cfg().desktop !== false;
  const home = () => cfg().url || herdUrl;
  const current = () => last.get(project) || home();

  /** What you type: a full address, `localhost:5173`, just a port, or a path on the current site. */
  function parse(text) {
    if (/^\d{2,5}$/.test(text)) text = 'localhost:' + text;
    try {
      const u = text.startsWith('/') ? new URL(text, current()) : new URL(/^https?:\/\//i.test(text) ? text : 'http://' + text);
      return /^https?:$/.test(u.protocol) ? u.href : '';
    } catch { return ''; }
  }

  function message(text) {
    msgEl.hidden = !text;
    msgEl.textContent = text || '';
  }
  function showUrl() { if (document.activeElement !== urlEl) urlEl.value = current(); }
  const limit = (f) => Math.max(0.25, Math.min(5, f)); // what Chromium can do
  const normal = () => (desktop() ? limit(Math.min(1, view.clientWidth / DESKTOP_W)) : 1);
  function zoom() {
    const z = cfg().zoom || 1;
    zoomBtn.textContent = Math.round(z * 100) + '%';
    zoomBtn.hidden = zoomBtn.textContent === '100%';
    if (!web || !ready || !view.clientWidth) return;
    web.setZoomFactor(limit(normal() * z));
  }
  /** A notch of the wheel is 10%; a trackpad sends many small steps. */
  function zoomBy(delta) {
    if (!web || !ready || !view.clientWidth) return;
    const step = Math.exp(-Math.sign(delta) * Math.min(Math.abs(delta) * 0.005, 0.1));
    const z = limit(normal() * (cfg().zoom || 1) * step) / normal();
    save({ zoom: Math.abs(z - 1) < 0.005 ? undefined : z });
    zoom();
  }

  function close() {
    clearTimeout(retry);
    web?.remove();
    web = null;
    ready = failed = false;
  }

  function open(url) {
    close();
    if (!url) return;
    const w = document.createElement('webview');
    const p = project;
    web = w;
    w.setAttribute('partition', 'persist:preview');
    w.setAttribute('allowpopups', ''); // they never open: lib/preview.js sends them on
    w.addEventListener('dom-ready', () => { if (w !== web) return; ready = true; zoom(); });
    const moved = (e) => {
      if (w !== web || e.isMainFrame === false || !/^https?:/.test(e.url)) return;
      last.set(p, e.url);
      showUrl();
      zoom();
    };
    w.addEventListener('did-navigate', moved);
    w.addEventListener('did-navigate-in-page', moved);
    w.addEventListener('did-start-loading', () => { if (w === web) { failed = false; box.classList.add('loading'); } });
    w.addEventListener('did-fail-load', (e) => {
      if (w !== web || !e.isMainFrame || e.errorCode === -3) return; // -3: replaced by another page
      failed = true;
      message(tr('{url} does not respond ({error}). Is the site running? Trying again…', { url: e.validatedURL || current(), error: e.errorDescription }));
      clearTimeout(retry);
      retry = setTimeout(() => { if (w === web && failed) w.loadURL(e.validatedURL || current()).catch(() => {}); }, RETRY_MS);
    });
    w.addEventListener('did-stop-loading', () => { if (w !== web) return; box.classList.remove('loading'); if (!failed) message(''); });
    w.addEventListener('render-process-gone', () => { if (w === web) { close(); message(tr('The page crashed. Reload to try again.')); } });
    w.src = url;
    view.append(w);
  }

  function render() {
    const show = !!project && !panel.hidden && !!cfg().open;
    toggleBtn.hidden = !project;
    toggleBtn.classList.toggle('on', show);
    deskBtn.classList.toggle('on', desktop());
    box.hidden = split.hidden = !show;
    if (!show) { clearTimeout(growTimer); grow(false); close(); return; }
    fit();
    showUrl();
    zoom();
    if (web) return;
    message(current() ? '' : tr('Which address does this project run on? Type it above, for example localhost:5173.'));
    open(current());
  }

  async function setProject(p) {
    if (p === project) { render(); return; } // the panel was shown or hidden
    const my = ++seq;
    close();
    project = null;
    render();
    const info = p ? await api.projectInfo(p).catch(() => null) : null;
    if (my !== seq) return;
    project = p;
    herdUrl = info?.url || '';
    urlEl.value = '';
    render();
  }

  function reload() {
    if (!project || !cfg().open) return;
    if (web && ready && !failed) web.reload(); else open(current());
  }

  function go() {
    const text = urlEl.value.trim();
    const url = text && parse(text);
    if (text && !url) { flash(tr('That is not a valid address.')); return; }
    if (!text) { save({ url: undefined }); last.delete(project); } // back to the address of Herd
    else {
      if (!text.startsWith('/') && (!home() || new URL(home()).origin !== new URL(url).origin)) save({ url });
      last.set(project, url);
    }
    urlEl.blur();
    close();
    render();
  }

  toggleBtn.addEventListener('click', () => {
    if (!project) return;
    save({ open: !cfg().open });
    render();
    if (cfg().open && !current()) urlEl.focus();
    else if (!cfg().open && focusSide === 'issues') setFocus('issues');
  });
  deskBtn.addEventListener('click', () => { save({ desktop: !desktop(), zoom: undefined }); render(); });
  zoomBtn.addEventListener('click', () => { save({ zoom: undefined }); zoom(); });
  api.onPreviewZoom(zoomBy);
  $('#pv-back').addEventListener('click', () => { if (web && ready && web.canGoBack()) web.goBack(); });
  $('#pv-reload').addEventListener('click', reload);
  $('#pv-open').addEventListener('click', () => { if (current()) window.open(current()); });
  urlEl.addEventListener('focus', () => urlEl.select());
  urlEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') go();
    else if (e.key === 'Escape') { urlEl.blur(); showUrl(); setFocus('issues'); }
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  new ResizeObserver(zoom).observe(view);

  // Claude is done: show the result. Vite already does that itself, and you may be in the middle of something in the page.
  document.addEventListener('claudedone', async (e) => {
    if (e.detail?.project !== project || !web || !ready || failed || document.activeElement === web) return;
    const w = web;
    const vite = await w.executeJavaScript(`!!document.querySelector('script[src*="/@vite/client"]')`).catch(() => false);
    if (!vite && w === web) w.reload();
  });
  document.addEventListener('langchange', () => { if (web || !project || !cfg().open) return; render(); });

  // ---------- grow while the mouse is on it ----------
  function grow(big) {
    box.classList.toggle('big', big);
    if (!big) { inner.style.width = inner.style.height = ''; return; }
    const maxW = window.innerWidth - 60;
    const maxH = panel.clientHeight - 90;
    let w = Math.min(box.clientWidth * 1.6, maxW);
    let h = Math.max(box.clientHeight, Math.min(box.clientHeight * 1.35, maxH));
    if (desktop()) {
      const bar = barEl.offsetHeight;
      w = Math.max(box.clientWidth, Math.min(box.clientWidth * 2, maxW, (maxH - bar) / RATIO));
      h = w * RATIO + bar;
    }
    inner.style.width = w + 'px';
    inner.style.height = h + 'px';
  }
  // Wait a moment: not when the mouse only passes by, and not back at once when it slips off.
  let over = false;
  function hover(v, pressed) {
    if (v === over && !(pressed && !box.classList.contains('big'))) return; // a click first: what you click on must not move away
    over = v;
    clearTimeout(growTimer);
    growTimer = setTimeout(() => grow(v && !box.hidden && !document.querySelector('.drag')), pressed ? 800 : v ? 400 : 300);
  }
  window.addEventListener('mousemove', (e) => hover(inner.contains(e.target)));
  document.documentElement.addEventListener('mouseleave', () => hover(false));
  inner.addEventListener('mousedown', () => hover(true, true));
  api.onPreviewMouse((type) => hover(type !== 'mouseLeave', type === 'mouseDown')); // above the page itself

  // ---------- height ----------
  const setHeight = (h) => { box.style.height = Math.max(140, Math.min(h, panel.clientHeight - 180)) + 'px'; };
  /** Desktop: the height follows from the width. Otherwise it is yours to drag. */
  function fit() {
    const wide = desktop();
    split.classList.toggle('fixed', wide);
    const savedH = +localStorage.getItem('previewH');
    box.style.height = wide ? panel.clientWidth * RATIO + barEl.offsetHeight + 'px' : savedH ? savedH + 'px' : '';
    if (box.classList.contains('big')) grow(true);
  }
  new ResizeObserver(() => { if (!box.hidden) fit(); }).observe(panel);
  split.addEventListener('mousedown', (e) => {
    e.preventDefault();
    grow(false);
    split.classList.add('drag');
    const move = (ev) => setHeight(panel.getBoundingClientRect().bottom - ev.clientY);
    const up = () => {
      split.classList.remove('drag');
      localStorage.setItem('previewH', parseInt(box.getBoundingClientRect().height, 10));
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  });

  window.previewPanel = { setProject };
})();
