// An open connection to the server (Laravel Reverb, which speaks the Pusher protocol), so news arrives right away.
// The server only says that there is something new; lib/friends.js then asks what, the usual way. Without this it asks every few seconds.
const wss = (url) => { try { const u = new URL(url); return u.protocol === 'wss:' || (u.protocol === 'ws:' && ['localhost', '127.0.0.1'].includes(u.hostname)) ? u.origin.replace(/\/$/, '') : ''; } catch { return ''; } };
const json = (t) => { try { return typeof t === 'string' ? JSON.parse(t) : t; } catch { return null; } };

/**
 * `allow(socketId, channel)` resolves to the signature that lets us listen, or null. `onNews()`: ask the server now. `onTyping(friend)`: someone is typing there. `onLive({ team, member, key, body })`: for us alone, from someone in a team.
 * `Socket` and `wait(tries)` (ms before connecting again) are for the tests.
 */
function live({ allow, onNews, onTyping = () => {}, onLive = () => {}, Socket = globalThis.WebSocket, wait = (tries) => Math.min(2 ** tries * 1000, 60e3) * (0.5 + Math.random()) + Math.random() * 3000 }) {
  let to = null; // { url, key, channel }
  let ws = null;
  let on = false; // are we listening?
  let tries = 0;
  let again = null;
  let quiet = null;

  function drop() {
    clearTimeout(quiet);
    clearTimeout(again);
    const old = ws;
    ws = null;
    on = false;
    try { old?.close(); } catch {}
  }
  function retry() {
    drop();
    if (to) again = setTimeout(open, wait(tries++)); // not everybody at once after a restart of the server
  }
  function open() {
    drop();
    if (!to) return;
    const { url, key, channel } = to;
    let s;
    try { s = ws = new Socket(`${url}/app/${encodeURIComponent(key)}?protocol=7&client=faierball&version=1`); } catch { retry(); return; }
    const tell = (event, data) => { try { s.send(JSON.stringify({ event, data })); } catch {} };
    let silence = 30e3;
    /** A connection can be dead without anyone saying so, after sleep for example. */
    const alive = () => {
      clearTimeout(quiet);
      quiet = setTimeout(() => { tell('pusher:ping', {}); quiet = setTimeout(() => { if (s === ws) retry(); }, 10e3); }, silence);
    };
    alive();
    s.onclose = s.onerror = () => { if (s === ws) retry(); };
    s.onmessage = async (e) => {
      if (s !== ws) return;
      alive();
      const m = json(e.data);
      if (m?.event === 'pusher:ping') tell('pusher:pong', {});
      else if (m?.event === 'pusher:connection_established') {
        const d = json(m.data);
        if (d?.activity_timeout > 0) { silence = Math.min(d.activity_timeout, 120) * 1000; alive(); }
        const auth = await allow(String(d?.socket_id), channel).catch(() => null);
        if (s !== ws) return;
        if (auth) tell('pusher:subscribe', { auth, channel }); else retry();
      } else if (m?.event === 'pusher_internal:subscription_succeeded' && m.channel === channel) {
        on = true;
        tries = 0;
        onNews(); // whatever we missed
      } else if (m?.event === 'pusher:error' || m?.event === 'pusher:subscription_error') retry();
      else if (m?.event === 'news' && m.channel === channel) onNews();
      else if (m?.event === 'typing' && m.channel === channel) onTyping(String(json(m.data)?.friend));
      else if (m?.event === 'live' && m.channel === channel) onLive(json(m.data));
    };
  }

  return {
    /** Listen here from now on; null: stop. */
    use(next) {
      const n = next && wss(next.url) && next.key && next.channel ? { url: wss(next.url), key: String(next.key), channel: String(next.channel) } : null;
      if (JSON.stringify(n) === JSON.stringify(to)) return;
      to = n;
      tries = 0;
      open();
    },
    get on() { return on; },
  };
}

module.exports = { live };
