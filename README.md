<p align="center">
  <img src="build/icon.png" width="120" alt="fAIerball" />
</p>

<h1 align="center">fAIerball 🔥</h1>

<p align="center">
  Your projects on the left, <a href="https://code.claude.com">Claude Code</a> on the right.<br />
  A lightweight workspace for AI coding on Windows and macOS: no IDE needed, just your projects folder and Claude.
</p>

<p align="center">
  <a href="https://github.com/MK-Mees/faierball/releases/latest"><b>⬇ Download the latest version</b></a>
</p>

---

## What can it do?

- **Your projects in one column.** Every project is a block. Press Enter or double-click to start Claude there, or open **Files** to browse its folders.
- **Tabs per project.** Every project has a Claude tab, and **＋ Terminal** opens extra plain terminals in the project folder.
- **Two tabs side by side.** Use **◫ Split** to put Claude on the left and a terminal on the right, for example. Drag the edge to set the width.
- **See what Claude is up to.** 🔥 = busy, ✋ = waiting for you, ✓ = done. If you are in another window you get a notification; click it to go straight to the right project.
- **All your agents at a glance.** Each block shows what Claude is doing in that project: which file or command, for how long, and which agents are helping. Projects that need you are on top; click one or press `F4` to go there.
- **Continue where you left off.** On startup your tabs are open again and Claude picks up the same conversation.
- **View changes.** See which files in a project changed since the last commit, with their diffs.
- **Teams**: share projects with friends. They stand per team on the left, in groups you can fold in, and whoever doesn't have one yet gets it with one click. The names are end-to-end encrypted.
- **Together**: see who works on what in a shared project, and get a warning when two people change the same file. Chat with your team about the project, with a card in between when someone picks up an issue, or opens or merges a pull request. Call the shared Claude with `@claude`: he knows who is on which branch and can ask everyone's Claude. Per team you choose whether your own Claude answers questions of others. Questions are answered by a separate Claude that can only read that project: it can't change or run anything, and files such as `.env` are left out. Proposals to build something wait for you.
- **New project** from the project tree: empty, with the Laravel installer, or from GitHub: pick one of your repositories, or one of your organisations, and it is put in your projects folder.
- **Laravel Herd.** Open your `.test` site, run `migrate` or start `npm run dev` with one click.
- **Live preview.** **◱ Preview** shows your site at the bottom of the right panel: clickable, in desktop size or narrow, zoomable with `Ctrl`+scroll, and reloaded when Claude is done. Herd sites are found automatically; for other projects you type the address.
- **`.env` and other files** can be edited in a simple editor (Ctrl+S to save).
- **Live GitHub issues.** See the issues and PRs of the project you are working on, and pick one up with one click: Claude gets the issue as its task right away.
- **Merge pull requests.** See whether the checks passed and whether there are conflicts, and merge without leaving the app. Then get the latest commits with the pull button under Changes.
- **Claude knows fAIerball.** Claude gets a short explanation of the app ([lib/about.js](lib/about.js)), so it can point you to the right button. You can turn this off in ⚙ Settings.
- **Friends.** Add friends by username and send each other messages and photos without leaving the app. They are end-to-end encrypted: our server can't read them. You also see who is online, or when they last were, and their profile: photo, bio, links, streak and, if they share it, how many tokens Claude used. You need a free account for the app; see the [privacy statement](PRIVACY.md).
- **Themes.** Night, Fire, Forest, Ocean and Light, or pick your own colors.
- **English or Dutch.** The app starts in English; choose your language in ⚙ Settings.
- **Chat background.** A spinning fAIerball or your own picture, as transparent as you like.
- **Keeps itself up to date.** New versions are downloaded automatically, and installed when you restart or close the app.

## Installing on Windows

1. Download **`fAIerball-Setup-x.y.z.exe`** from [Releases](https://github.com/MK-Mees/faierball/releases/latest) and run it.
2. Windows will probably show a blue message ("Windows protected your PC"). Click **More info → Run anyway**. The app is not digitally signed (yet).
3. On first start, the welcome screen helps you:
   - choose your **projects folder**;
   - check that **Claude Code** is installed (if not: `irm https://claude.ai/install.ps1 | iex` in PowerShell);
   - optionally connect **GitHub** for the issues panel (through the [GitHub CLI](https://cli.github.com)).

## Installing on a Mac

1. From [Releases](https://github.com/MK-Mees/faierball/releases/latest), download **`fAIerball-x.y.z-arm64.dmg`** (Apple Silicon: M1 and newer) or **`fAIerball-x.y.z-x64.dmg`** (Intel). Open it and drag fAIerball to **Applications**.
2. The app is not signed (yet), so macOS blocks it the first time. Go to **System Settings → Privacy & Security** and click **Open Anyway** at the bottom.
3. The welcome screen helps you with the rest.

After that the app updates itself, as long as it is in **Applications** and you may change it there. Otherwise you get a link to the download.

You need a Claude account (Pro/Max subscription or API), and a free fAIerball account that you create on first start.

## Keyboard shortcuts

| Key | Action |
|---|---|
| `F1` / `F2` / `F3` | Folders / terminal / issues & changes |
| `F4` | Next Claude that needs you |
| `Enter` | Open project (starts Claude) |
| `Ctrl+Enter` | Claude in the selected subfolder |
| `E` | Open the project's `.env` |
| `Ctrl+Shift+T` | New terminal in the project |
| `Ctrl+Tab` | Switch between open projects (hold Ctrl) |
| `Ctrl+P` | Find project |
| `Ctrl+PgUp` / `Ctrl+PgDn` | Previous / next tab within the project |
| `Ctrl+\` | Two tabs side by side on/off |
| `F2` (again) | Go to the other half |
| `Ctrl+Shift+N` | New project |
| `Ctrl+F4` | Close tab |
| `O` (in issues) | Pick up issue with Claude |
| `M` (in a pull request) | Merge (asks for confirmation first) |
| `P` (in Changes) | Pull the latest commits |
| `Ctrl+,` | Settings |

On a Mac, use `⌘` instead of `Ctrl` (except for `Ctrl+Tab`). Also: `⌘1` / `⌘2` / `⌘3` for the panels, `⌘4` for the next Claude that needs you, `⌘W` to close a tab and `⌥⌘←` / `⌥⌘→` for the previous / next tab.

## About `--dangerously-skip-permissions`

By default, fAIerball starts Claude with `--dangerously-skip-permissions`: Claude then does not ask for permission for every action. That is faster, but it also means Claude can run anything in your project. You can turn this off on first start or later in ⚙ Settings.

---

Deep-fried by MK Developers from Groningen, the Netherlands. Built with Electron, xterm.js and node-pty. Font in the startup animation: [Rye](https://fonts.google.com/specimen/Rye) (SIL Open Font License).
