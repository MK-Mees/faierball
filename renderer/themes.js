/* Color themes: presets, CSS variables and the matching terminal palette. */
const THEME_KEYS = [
  ['accent', 'Accent'],
  ['panel', 'Terminal & editor'],
  ['side', 'Side panels'],
  ['bg', 'Background'],
  ['line', 'Lines & borders'],
  ['sel', 'Selection'],
  ['fg', 'Text'],
  ['muted', 'Muted text'],
  ['blue', 'Folders & links'],
  ['purple', 'Projects'],
  ['green', 'Live & success'],
  ['red', 'Errors'],
];

// Each preset: the 12 editable colors + extra terminal colors (yellow, cyan, black, brightBlack, white, brightWhite).
const PRESETS = {
  nacht: {
    label: 'Night',
    c: { bg: '#16161e', panel: '#1a1b26', side: '#13141c', line: '#2a2c3d', fg: '#c0caf5', muted: '#6b7089',
      accent: '#e0af68', sel: '#283457', blue: '#7aa2f7', purple: '#bb9af7', green: '#9ece6a', red: '#f7768e' },
    t: { yellow: '#e0af68', cyan: '#7dcfff', black: '#15161e', brightBlack: '#414868', white: '#a9b1d6', brightWhite: '#c0caf5' },
  },
  vuur: {
    label: 'Fire 🔥',
    c: { bg: '#120b08', panel: '#1a110d', side: '#0f0906', line: '#3a2419', fg: '#f3e3d3', muted: '#9c7b66',
      accent: '#ff8a1f', sel: '#4a2614', blue: '#ffb454', purple: '#ff7a45', green: '#b5d86a', red: '#ff4d4d' },
    t: { yellow: '#ffd166', cyan: '#f4a261', black: '#1a110d', brightBlack: '#5c4033', white: '#e8d5c4', brightWhite: '#fff3e6' },
  },
  bos: {
    label: 'Forest',
    c: { bg: '#0f1512', panel: '#141c18', side: '#0c110e', line: '#26342d', fg: '#d5e6dc', muted: '#6f8a7c',
      accent: '#8fd694', sel: '#1f3b2d', blue: '#7fc8a9', purple: '#c3a6e0', green: '#a3e48b', red: '#f08a7e' },
    t: { yellow: '#e6d47a', cyan: '#7fd1c7', black: '#141c18', brightBlack: '#3d5248', white: '#c2d6ca', brightWhite: '#e8f3ec' },
  },
  oceaan: {
    label: 'Ocean',
    c: { bg: '#0b1220', panel: '#0f1729', side: '#0a101c', line: '#1e2b45', fg: '#d6e2f5', muted: '#6c7fa3',
      accent: '#4fc3f7', sel: '#1d3557', blue: '#82aaff', purple: '#c792ea', green: '#7fdbca', red: '#ff6e8a' },
    t: { yellow: '#ffcb6b', cyan: '#89ddff', black: '#0f1729', brightBlack: '#3b4b6b', white: '#b8c7e0', brightWhite: '#eef3fb' },
  },
  licht: {
    label: 'Light',
    c: { bg: '#e6e8ee', panel: '#fbfbfc', side: '#f0f1f5', line: '#d6d9e1', fg: '#2b2f3a', muted: '#7a8091',
      accent: '#d9730d', sel: '#cfe0ff', blue: '#2f6fdc', purple: '#8a3ffc', green: '#2f8f46', red: '#d43a4a' },
    t: { yellow: '#b7791f', cyan: '#0f8b9c', black: '#2b2f3a', brightBlack: '#6b7280', white: '#8a90a0', brightWhite: '#3a3f4b' },
  },
};

const HEX = /^#[0-9a-f]{6}$/i;

/** theme = { preset, colors } as stored in settings → full set of 12 colors */
function resolveColors(theme) {
  const p = PRESETS[theme?.preset] || PRESETS.nacht;
  const out = { ...p.c };
  for (const [k] of THEME_KEYS) if (HEX.test(theme?.colors?.[k] || '')) out[k] = theme.colors[k];
  return out;
}

/** 'nacht' etc. when the colors equal a preset exactly, otherwise 'eigen' */
function presetFor(colors) {
  for (const [name, p] of Object.entries(PRESETS)) {
    if (THEME_KEYS.every(([k]) => p.c[k].toLowerCase() === String(colors[k]).toLowerCase())) return name;
  }
  return 'eigen';
}

function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

let currentTheme = { preset: 'nacht', colors: { ...PRESETS.nacht.c } };

/** see-through: for Claude tabs, which have a background behind the text */
function termTheme(theme = currentTheme, seeThrough = false) {
  const c = resolveColors(theme);
  const base = (PRESETS[theme?.preset] || PRESETS.nacht).t;
  return {
    background: c.panel + (seeThrough ? '00' : ''), foreground: c.fg, cursor: c.fg, cursorAccent: c.panel,
    selectionBackground: c.sel,
    black: base.black, red: c.red, green: c.green, yellow: base.yellow, blue: c.blue, magenta: c.purple, cyan: base.cyan, white: base.white,
    brightBlack: base.brightBlack, brightRed: c.red, brightGreen: c.green, brightYellow: base.yellow, brightBlue: c.blue,
    brightMagenta: c.purple, brightCyan: base.cyan, brightWhite: base.brightWhite,
  };
}

/** Apply a theme to the whole UI (CSS variables + open terminals). */
function applyTheme(theme) {
  currentTheme = theme && theme.colors ? theme : { preset: theme?.preset || 'nacht', colors: resolveColors(theme) };
  const c = resolveColors(currentTheme);
  const root = document.documentElement.style;
  for (const [k] of THEME_KEYS) root.setProperty('--' + k, c[k]);
  root.setProperty('--on-accent', luminance(c.accent) > 0.4 ? '#16161e' : '#ffffff');
  document.documentElement.classList.toggle('light', luminance(c.panel) > 0.5);
  if (typeof tabs !== 'undefined') {
    tabs.forEach((t) => { if (t.term) t.term.options.theme = termTheme(currentTheme, t.command === undefined); });
  }
}
