document.getElementById('version').textContent = 'v' + new URLSearchParams(location.search).get('v');

// Start the CSS timeline when the gif and the BBQ font are ready, so the name lands on the bang (~600ms).
const gif = document.getElementById('gif');
Promise.all([
  gif.complete ? Promise.resolve() : new Promise((r) => { gif.onload = r; gif.onerror = r; }),
  document.fonts.load("86px 'Rye'").catch(() => {}),
]).then(() => requestAnimationFrame(() => document.body.classList.add('go')));
