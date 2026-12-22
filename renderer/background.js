/* global api, tr */
// Background behind the Claude chats: a spinning fAIerball, your own picture, or nothing.
const BALL_SRC = '../build/icon.png'; // the default ball; the spinning is done in CSS (.chat-bg.ball)
const DEFAULT_BG = { mode: 'ball', image: '', transparency: 85 };

let currentBg = { ...DEFAULT_BG };
let bgImage = { name: '', url: '' }; // the loaded picture of the user
let bgSeq = 0;

/** The layer that goes behind the terminal of a Claude tab. */
function chatBackground() {
  const el = document.createElement('div');
  el.innerHTML = '<i></i>';
  paintBackground(el);
  return el;
}

function paintBackground(el) {
  const src = currentBg.mode === 'ball' ? BALL_SRC : currentBg.mode === 'image' ? bgImage.url : '';
  el.className = 'chat-bg ' + currentBg.mode;
  el.hidden = !src;
  el.style.opacity = 1 - currentBg.transparency / 100;
  el.firstChild.style.backgroundImage = src ? `url("${src}")` : '';
}

async function applyBackground(bg) {
  const my = ++bgSeq;
  const next = { ...DEFAULT_BG, ...bg };
  if (next.mode === 'image' && next.image !== bgImage.name) {
    const file = next.image ? await api.readBackground(next.image).catch(() => null) : null;
    if (my !== bgSeq) return; // a newer choice came in while reading
    if (bgImage.url) URL.revokeObjectURL(bgImage.url);
    bgImage = { name: next.image, url: file ? URL.createObjectURL(new Blob([file.data], { type: file.type })) : '' };
  }
  currentBg = next;
  document.querySelectorAll('.chat-bg').forEach(paintBackground);
}

// ---------- settings (live preview, like the colors) ----------
let formBg = { ...DEFAULT_BG };
const bgModes = document.querySelector('#bg-modes');
const bgRange = document.querySelector('#bg-transparency');

function renderBgForm() {
  bgModes.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.bg === formBg.mode));
  document.querySelector('#bg-pick').hidden = formBg.mode !== 'image';
  document.querySelector('#bg-range').hidden = formBg.mode === 'none';
  bgRange.value = formBg.transparency;
  document.querySelector('#bg-value').textContent = formBg.transparency + '%';
}
function fillBgForm(bg) {
  formBg = { ...DEFAULT_BG, ...bg };
  document.querySelector('#bg-error').textContent = '';
  renderBgForm();
  applyBackground(formBg);
}
function changeBg(patch) {
  formBg = { ...formBg, ...patch };
  renderBgForm();
  applyBackground(formBg);
}
async function pickBg() {
  document.querySelector('#bg-error').textContent = '';
  try {
    const image = await api.pickBackground();
    if (image) changeBg({ mode: 'image', image });
  } catch (e) {
    document.querySelector('#bg-error').textContent = e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  }
}
bgModes.addEventListener('click', (e) => {
  const mode = e.target.closest('button')?.dataset.bg;
  if (!mode) return;
  if (mode === 'image' && !formBg.image) pickBg(); else changeBg({ mode });
});
document.querySelector('#bg-pick').addEventListener('click', pickBg);
bgRange.addEventListener('input', () => changeBg({ transparency: +bgRange.value }));
