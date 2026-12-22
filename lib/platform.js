// Everything that differs between Windows and macOS in the main process.
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const isMac = process.platform === 'darwin';
const isWin = process.platform === 'win32';

/** The user's own shell when it takes the options we need, otherwise the macOS default. */
const macShell = () => (/\/(zsh|bash)$/.test(process.env.SHELL || '') ? process.env.SHELL : '/bin/zsh');

/** Quote for the shell that runs the start command (PowerShell or zsh/bash). */
const quote = (s) => (isWin ? `'${s.replace(/'/g, "''")}'` : `'${s.replace(/'/g, "'\\''")}'`);

/** Is this program on the PATH? Resolves to its location or ''. */
const which = (name) => new Promise((resolve) => {
  execFile(isWin ? 'where.exe' : '/usr/bin/which', [name], { windowsHide: true }, (err, out) => resolve(err ? '' : String(out).trim().split(/\r?\n/)[0]));
});

/** Apps started from Finder get a bare PATH: ask the login shell for the real one. */
async function macPath() {
  const fromShell = await new Promise((resolve) => {
    execFile(macShell(), ['-ilc', 'printf "@@PATH@@%s@@PATH@@" "$PATH"'], { timeout: 8000 },
      (_err, out) => resolve(/@@PATH@@([\s\S]*?)@@PATH@@/.exec(String(out))?.[1] || ''));
  });
  const home = os.homedir();
  const usual = [path.join(home, '.local', 'bin'), path.join(home, '.claude', 'local'), '/opt/homebrew/bin', '/usr/local/bin'];
  return [...new Set([...fromShell.split(':'), ...(process.env.PATH || '').split(':'), ...usual])].filter(Boolean).join(':');
}

/** Program and arguments for a terminal that runs `cmd` (optional) and then stays open. */
function terminal(cmd) {
  if (isWin) {
    const args = ['-NoLogo', '-NoExit', '-ExecutionPolicy', 'Bypass']; // process-only: lets npm's claude.ps1 run on default Windows
    if (cmd) args.push('-Command', cmd);
    return { file: 'powershell.exe', args };
  }
  const shell = macShell();
  if (!cmd) return { file: shell, args: ['-il'] };
  // Ctrl+C also ends the shell that runs the command, so a small sh around it opens the prompt afterwards.
  // The `exit` keeps zsh from replacing itself with the command, after which it would not give the terminal back.
  return { file: '/bin/sh', args: ['-c', 'trap : INT; "$1" -ilc "$2"; exec "$1" -il', 'sh', shell, `${cmd}\nexit`] };
}

module.exports = { isMac, isWin, quote, which, macPath, terminal };
