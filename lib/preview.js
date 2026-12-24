// What the page in the live preview (renderer/preview.js) may do: it is a website, so it gets nothing of the app.
const path = require('path');
const PARTITION = 'persist:preview';
const web = (url) => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u : null; } catch { return null; } };
const local = (host) => /^(localhost|127(\.\d+){3}|\[::1\])$|\.(test|localhost)$/.test(host);

/** Links to your own sites stay in the preview, the rest goes to the real browser. */
function stays(from, to) {
  const a = web(from);
  const b = web(to);
  return !!b && (local(b.hostname) || a?.hostname === b.hostname);
}

/** `win`: the app window; `onKey(contents)`: handler for the app's shortcuts; `openExternal(url)`. */
function setup(win, { session, onKey, openExternal }) {
  const ses = session.fromPartition(PARTITION);
  const allowed = (permission) => permission === 'clipboard-sanitized-write'; // copy buttons
  ses.setPermissionRequestHandler((_wc, permission, cb) => cb(allowed(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => allowed(permission));

  win.webContents.on('will-attach-webview', (event, prefs, params) => {
    if (!web(params.src) || params.partition !== PARTITION) { event.preventDefault(); return; }
    Object.assign(prefs, { preload: path.join(__dirname, 'preview-page.js'), nodeIntegration: false, nodeIntegrationInSubFrames: false, contextIsolation: true, sandbox: true, webSecurity: true, webviewTag: false });
  });
  win.webContents.on('did-attach-webview', (_e, page) => {
    page.on('before-input-event', onKey(page));
    // The app window gets no mouse events while the mouse is over the page.
    let told = 0;
    page.on('input-event', (_ev, input) => {
      if (!['mouseMove', 'mouseDown', 'mouseLeave'].includes(input.type) || (input.type === 'mouseMove' && Date.now() - told < 100)) return;
      told = Date.now();
      if (!win.isDestroyed()) win.webContents.send('preview:mouse', input.type);
    });
    page.ipc.on('zoom', (_ev, delta) => { if (Number.isFinite(delta) && !win.isDestroyed()) win.webContents.send('preview:zoom', delta); });
    page.on('will-prevent-unload', (e) => e.preventDefault()); // no "leave this page?" when it reloads
    // Redirects by the server are left alone: logging in or paying through another site has to come back here.
    page.on('will-navigate', (e) => {
      if (stays(page.getURL(), e.url)) return;
      e.preventDefault();
      if (web(e.url)) openExternal(e.url);
    });
    page.setWindowOpenHandler(({ url }) => {
      if (stays(page.getURL(), url)) setImmediate(() => { if (!page.isDestroyed()) page.loadURL(url).catch(() => {}); });
      else if (web(url)) openExternal(url);
      return { action: 'deny' };
    });
  });
}

module.exports = { setup, stays };
