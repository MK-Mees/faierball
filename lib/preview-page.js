// Runs next to the page in the live preview, in its own world: the page can't see or use anything of this.
// Ctrl+scroll (or Cmd, or pinching on a trackpad) zooms, unless the page does something with it itself, such as a map.
const { ipcRenderer } = require('electron');

window.addEventListener('wheel', (e) => {
  if (!e.isTrusted || e.defaultPrevented || !(e.ctrlKey || e.metaKey) || !e.deltaY) return;
  e.preventDefault(); // don't scroll as well
  ipcRenderer.send('zoom', e.deltaY);
}, { passive: false });
