// Languages. English is the source: tr('English text') looks up the Dutch text below.
// Used by the main process (require) and by the pages (script tag, after the static HTML).
(() => {
  const NL = {
    // ---------- workspace ----------
    'New project (Ctrl+Shift+N)': 'Nieuw project (Ctrl+Shift+N)',
    '＋ New project': '＋ Nieuw project',
    'Settings (Ctrl+,)': 'Instellingen (Ctrl+,)',
    '⚙ Settings': '⚙ Instellingen',
    'Show/hide panel (F3)': 'Paneel tonen/verbergen (F3)',
    'Show/hide projects (F1)': 'Projecten tonen/verbergen (F1)',
    '◧ Projects': '◧ Projecten',
    '◧ Issues & changes': '◧ Issues & wijzigingen',
    'Start Claude in this project': 'Claude starten in dit project',
    'New terminal in this project folder (Ctrl+Shift+T)': 'Nieuwe terminal in deze projectmap (Ctrl+Shift+T)',
    '◫ Split': '◫ Splitsen',
    'Undo split (Ctrl+\\)': 'Splitsing opheffen (Ctrl+\\)',
    'Two tabs side by side (Ctrl+\\)': 'Twee tabs naast elkaar (Ctrl+\\)',
    'Choose a project on the left and press': 'Kies links een project en druk op',
    'to start Claude.': 'om Claude te starten.',
    'Deep-fried in Groningen': 'Gefrituurd in Groningen',
    'Claude is waiting for you': 'Claude wacht op jou',
    'Claude stopped because of an error': 'Claude is gestopt door een fout',
    'Claude is busy': 'Claude is bezig',
    'Claude is done': 'Claude is klaar',
    'Session active': 'Sessie actief',
    'Start Claude': 'Claude starten',
    'No .env in {name}': 'Geen .env in {name}',
    'Close (Ctrl+F4)': 'Sluiten (Ctrl+F4)',
    'Close project': 'Project sluiten',
    'Your unsaved changes will be lost.': 'Je niet-opgeslagen wijzigingen gaan verloren.',
    'Close': 'Sluiten',
    'Close {name}?': '{name} sluiten?',
    '{n} active session will be stopped.': '{n} actieve sessie wordt gestopt.',
    '{n} active sessions will be stopped.': '{n} actieve sessies worden gestopt.',
    '{n} file has not been saved.': '{n} bestand is niet opgeslagen.',
    '{n} files have not been saved.': '{n} bestanden zijn niet opgeslagen.',
    'Could not start terminal: {error}': 'Kon terminal niet starten: {error}',
    'process ended — Enter = restart · Ctrl+F4 = close tab': 'proces beëindigd — Enter = opnieuw starten · Ctrl+F4 = tab sluiten',
    'Open {url} in your browser': '{url} openen in je browser',
    'Ctrl+S to save · Esc back to folders': 'Ctrl+S opslaan · Esc terug naar mappen',
    'Saved ✓': 'Opgeslagen ✓',
    'Error: {error}': 'Fout: {error}',
    'Quit fAIerball?': 'fAIerball afsluiten?',
    'Quit': 'Afsluiten',
    'Search for a project…': 'Zoek een project…',
    'No project found.': 'Geen project gevonden.',

    // ---------- kitchen ----------
    'Go to the next Claude that needs you (F4)': 'Naar de volgende Claude die jou nodig heeft (F4)',
    'Files': 'Bestanden',
    'next Claude that needs you': 'volgende Claude die jou nodig heeft',
    'The plan is ready: is it good?': 'Het plan is klaar: is het goed?',
    'May I? {what}': 'Mag dit? {what}',
    '{n} agent at work': '{n} agent aan het werk',
    '{n} agents at work': '{n} agents aan het werk',
    '💬 {name} answered, {n} agent still working': '💬 {name} heeft geantwoord, {n} agent nog bezig',
    '💬 {name} answered, {n} agents still working': '💬 {name} heeft geantwoord, {n} agents nog bezig',
    'Claude has answered.': 'Claude heeft geantwoord.',
    'Thinking…': 'Aan het nadenken…',
    'Ready for an order': 'Klaar voor een bestelling',
    '{h}h {m}m': '{h}u {m}m',
    '+{n} more': '+{n} meer',
    'Nobody else is waiting for you': 'Er wacht verder niemand op jou',

    // ---------- account ----------
    'Create an account': 'Account aanmaken',
    'Create account': 'Account aanmaken',
    'Your account': 'Je account',
    'Join fAIerball': 'Doe mee met fAIerball',
    'Log in': 'Inloggen',
    'Log out': 'Uitloggen',
    'Your character': 'Jouw figuur',
    'Username': 'Gebruikersnaam',
    'Email address': 'E-mailadres',
    'Username or email address': 'Gebruikersnaam of e-mailadres',
    'Password': 'Wachtwoord',
    'Password again': 'Nog een keer je wachtwoord',
    'Current password': 'Huidig wachtwoord',
    "Capitals are fine. You can't change it later.": 'Hoofdletters mogen. Je kunt hem later niet meer wijzigen.',
    "We send a code to it. You can't change it later.": 'We sturen er een code naartoe. Je kunt het later niet meer wijzigen.',
    'Code from the email': 'Code uit de e-mail',
    'Confirm': 'Bevestigen',
    '← Back': '← Terug',
    'Send a new code': 'Nieuwe code sturen',
    'Send code': 'Code sturen',
    'Forgot your password?': 'Wachtwoord vergeten?',
    'Enter the email address of your account. We send you a code to choose a new password.': 'Vul het e-mailadres van je account in. We sturen je een code om een nieuw wachtwoord te kiezen.',
    'Save and log in': 'Opslaan en inloggen',
    'We sent a code to {email}. Nothing there? Look in your spam folder too.': 'We hebben een code gestuurd naar {email}. Niets gekregen? Kijk ook in je spam.',
    'Is there an account for {email}? Then a code is on its way. Nothing there? Look in your spam folder, or create an account.': 'Is er een account met {email}? Dan is er nu een code onderweg. Niets gekregen? Kijk in je spam, of maak een account aan.',
    'If there is an account, a new code is on its way.': 'Als er een account is, is er een nieuwe code onderweg.',
    'A new code is on its way.': 'Er is een nieuwe code onderweg.',
    'New password': 'Nieuw wachtwoord',
    'New password again': 'Nog een keer je nieuwe wachtwoord',
    'At least 8 characters.': 'Minstens 8 tekens.',
    'Change password': 'Wachtwoord wijzigen',
    'Delete account': 'Account verwijderen',
    "Your account is deleted right away and can't be restored. Your projects stay on this computer.": 'Je account wordt meteen verwijderd en is niet terug te halen. Je projecten blijven op deze computer staan.',
    'Continue without an account for now': 'Voorlopig verder zonder account',
    "The fAIerball server can't be reached. Try again later.": 'De fAIerball-server is niet bereikbaar. Probeer het later opnieuw.',
    'Too many attempts. Wait a while and try again.': 'Te veel pogingen. Wacht even en probeer het later opnieuw.',
    'You have been logged out. Log in again.': 'Je bent uitgelogd. Log opnieuw in.',
    'The passwords are not the same.': 'De wachtwoorden zijn niet gelijk.',
    'Welcome, {name}! 🔥': 'Welkom, {name}! 🔥',
    'Account saved ✓': 'Account opgeslagen ✓',
    'Password changed. Other devices have been logged out.': 'Wachtwoord gewijzigd. Andere apparaten zijn uitgelogd.',
    'Your account has been deleted.': 'Je account is verwijderd.',

    // ---------- update ----------
    'New version ready': 'Nieuwe versie klaar',
    'Later': 'Later',
    'Restart': 'Herstarten',
    'fAIerball v{v} has been downloaded.': 'fAIerball v{v} is gedownload.',
    'The update will be installed when you close fAIerball': 'De update wordt geïnstalleerd als je fAIerball afsluit',
    'Restart to update?': 'Herstarten om bij te werken?',
    'There are unsaved files.': 'Er zijn niet-opgeslagen bestanden.',

    // ---------- settings ----------
    'Settings': 'Instellingen',
    'Close (Esc)': 'Sluiten (Esc)',
    'Language': 'Taal',
    'Projects folder': 'Projectenmap',
    'Browse…': 'Bladeren…',
    'Command when opening a project': 'Commando bij openen van een project',
    'Runs in PowerShell, in the project folder.': 'Wordt uitgevoerd in PowerShell, in de projectmap.',
    'Terminal font size': 'Lettergrootte terminal',
    'Hide': 'Verberg',
    'and': 'en',
    'Windows notification when Claude is done or waiting for you': 'Windows-melding als Claude klaar is of op je wacht',
    'Continue where you left off on startup': 'Verdergaan waar je was bij het opstarten',
    'Show startup animation 🔥': 'Opstartanimatie tonen 🔥',
    'Colors': 'Kleuren',
    'Prompt for "Pick up with Claude"': 'Prompt bij "Oppakken met Claude"',
    'Placeholders:': 'Placeholders:',
    'Keyboard shortcuts': 'Sneltoetsen',
    'folders': 'mappen',
    'Claude in this folder': 'Claude in deze map',
    'empty terminal': 'lege terminal',
    'open .env': '.env openen',
    'expand/collapse folder': 'map open/dicht',
    'refresh tree': 'boom verversen',
    'switch project': 'wisselen van project',
    'close tab': 'tab sluiten',
    'previous/next tab': 'vorige/volgende tab',
    'new terminal': 'nieuwe terminal',
    'save file': 'bestand opslaan',
    'new line': 'nieuwe regel',
    'settings': 'instellingen',
    'Right-click': 'Rechtermuis',
    'copy/paste': 'kopiëren/plakken',
    'open issue': 'issue openen',
    'pick up issue with Claude': 'issue oppakken met Claude',
    'open on GitHub': 'openen op GitHub',
    'find project': 'project zoeken',
    'new project': 'nieuw project',
    'tabs side by side': 'tabs naast elkaar',
    'again: other half': 'nogmaals: andere helft',
    'search issues': 'issues zoeken',
    'back to list': 'terug naar lijst',
    'Defaults': 'Standaard',
    'Cancel': 'Annuleren',
    'Save': 'Opslaan',
    'Settings saved ✓': 'Instellingen opgeslagen ✓',
    'Night': 'Nacht',
    'Fire 🔥': 'Vuur 🔥',
    'Forest': 'Bos',
    'Ocean': 'Oceaan',
    'Light': 'Licht',
    'Custom': 'Eigen',
    'Accent': 'Accent',
    'Terminal & editor': 'Terminal & editor',
    'Side panels': 'Zijpanelen',
    'Background': 'Achtergrond',
    'Lines & borders': 'Lijnen & randen',
    'Selection': 'Selectie',
    'Text': 'Tekst',
    'Muted text': 'Gedempte tekst',
    'Folders & links': 'Mappen & links',
    'Projects': 'Projecten',
    'Live & success': 'Live & succes',
    'Errors': 'Fouten',

    'Chat background': 'Achtergrond van de chat',
    'Spinning fAIerball': 'Draaierball',
    'Own picture': 'Eigen foto',
    'None': 'Geen',
    'Choose another picture…': 'Andere foto kiezen…',
    'Transparency': 'Transparantie',
    'Pictures': 'Afbeeldingen',
    'Choose a PNG, JPG, GIF or WebP picture.': 'Kies een PNG-, JPG-, GIF- of WebP-afbeelding.',
    'The picture is larger than 25 MB.': 'De foto is groter dan 25 MB.',

    // ---------- issues ----------
    'Live: refreshes every 20 seconds': 'Live: ververst elke 20 seconden',
    'Refresh now (R)': 'Nu verversen (R)',
    'Changes': 'Wijzigingen',
    'Search…  ( / )': 'Zoeken…  ( / )',
    'Closed': 'Gesloten',
    'All': 'Alles',
    'Only assigned to me': 'Alleen aan mij toegewezen',
    'Mine': 'Mijn',
    'just now': 'zojuist',
    '{n} min ago': '{n} min geleden',
    '{n} hr ago': '{n} uur geleden',
    '{n} day ago': '{n} dag geleden',
    '{n} days ago': '{n} dagen geleden',
    'closed': 'gesloten',
    'image': 'afbeelding',
    'No description.': 'Geen beschrijving.',
    'Open on GitHub': 'Open op GitHub',
    'Open on GitHub (G)': 'Openen op GitHub (G)',
    'Loading…': 'Laden…',
    'Select a project to see its issues.': 'Selecteer een project om de issues te zien.',
    'No GitHub remote linked to this project.': 'Geen GitHub-remote gekoppeld aan dit project.',
    'No pull requests found.': 'Geen pull requests gevonden.',
    'No issues found.': 'Geen issues gevonden.',
    'Review with Claude': 'Reviewen met Claude',
    'Pick up with Claude': 'Oppakken met Claude',
    'Connection failed, retrying in 20s': 'Verbinding mislukt, opnieuw over 20s',
    'Live · updated {time}': 'Live · bijgewerkt {time}',
    'Connecting…': 'Verbinden…',
    'Back (Esc)': 'Terug (Esc)',
    '← Back': '← Terug',
    'Assigned to:': 'Toegewezen:',
    'Starting Claude…': 'Claude opstarten…',
    'Review pull request #{number}: "{title}". Look at it with `gh pr view {number} --comments` and `gh pr diff {number}` and give a thorough review.':
      'Review pull request #{number}: "{title}". Bekijk hem met `gh pr view {number} --comments` en `gh pr diff {number}` en geef een grondige review.',

    // ---------- changes ----------
    'Modified': 'Gewijzigd',
    'Added': 'Toegevoegd',
    'New': 'Nieuw',
    'Deleted': 'Verwijderd',
    'Renamed': 'Hernoemd',
    'Conflict': 'Conflict',
    'to push:': 'nog te pushen:',
    'to pull:': 'nog te pullen:',
    'Select a project to see its changes.': 'Selecteer een project om de wijzigingen te zien.',
    'This project does not use git yet.': 'Dit project gebruikt nog geen git.',
    'No changes since the last commit. ✨': 'Geen wijzigingen sinds de laatste commit. ✨',
    'Open file': 'Bestand openen',
    'No longer different from the last commit.': 'Geen verschil meer met de laatste commit.',
    'The rest is too long to show.': 'De rest is te lang om te tonen.',
    'Not a regular file.': 'Geen gewoon bestand.',
    'New file, too large to show.': 'Nieuw bestand, te groot om te tonen.',
    'New binary file.': 'Nieuw binair bestand.',

    // ---------- new project ----------
    '🔥 New project': '🔥 Nieuw project',
    'Name': 'Naam',
    'my-project': 'mijn-project',
    'Empty project': 'Leeg project',
    'Create Git repository': 'Git-repository aanmaken',
    'The Laravel installer opens in a terminal and asks you a few questions there.': 'De Laravel-installer opent in een terminal en stelt je daar een paar vragen.',
    'Create': 'Aanmaken',
    '{name} has been created 🔥': '{name} is aangemaakt 🔥',
    'Choose a projects folder in Settings first.': 'Kies eerst een projectenmap in Instellingen.',
    'Use only letters, digits, hyphens, dots and underscores (no spaces).': 'Gebruik alleen letters, cijfers, streepjes, punten en underscores (geen spaties).',
    '"{name}" already exists.': '"{name}" bestaat al.',
    'Project created, but git init failed': 'Project gemaakt, maar git init is mislukt',

    // ---------- welcome ----------
    'Welcome to': 'Welkom bij',
    'Your projects on the left, Claude on the right. Just a few things to set up.': 'Je projecten links, Claude rechts. Nog even een paar dingen instellen.',
    'Where are your projects?': 'Waar staan je projecten?',
    'Choose the folder that contains all your project folders, for example': 'Kies de map met al je projectmappen erin, bijvoorbeeld',
    'or your Herd folder.': 'of je Herd-map.',
    'Choose a folder…': 'Kies een map…',
    'Checking…': 'Controleren…',
    'Install Claude Code by pasting this into PowerShell:': 'Installeer Claude Code door dit in PowerShell te plakken:',
    'Copy': 'Kopieer',
    'Copied ✓': 'Gekopieerd ✓',
    'Installation instructions': 'Installatie-instructies',
    '· then:': '· daarna:',
    'check again': 'opnieuw controleren',
    'optional, for the issues panel': 'optioneel, voor het issues-paneel',
    'Install the GitHub CLI:': 'Installeer de GitHub CLI:',
    'Log in to GitHub': 'Inloggen bij GitHub',
    'Start command': 'Startcommando',
    'This runs when you open a project.': 'Dit wordt uitgevoerd als je een project opent.',
    'Skip permission prompts': 'Permissievragen overslaan',
    'With': 'Met',
    'Claude does not ask for permission for each action. That is faster, but it lets Claude run anything in your project. Uncheck this if you would rather approve every step. You can change it later in Settings.':
      'vraagt Claude niet om toestemming voor elke actie. Dat werkt sneller, maar Claude mag dan alles uitvoeren in je project. Vink uit als je liever elke stap goedkeurt. Je kunt dit later wijzigen in Instellingen.',
    'You can change everything later in ⚙ Settings.': 'Alles is later te wijzigen via ⚙ Instellingen.',
    "Let's go 🔥": 'Aan de slag 🔥',
    '{n} project found: {names}': '{n} project gevonden: {names}',
    '{n} projects found: {names}': '{n} projecten gevonden: {names}',
    'No subfolders found. Are you sure this is the folder with your projects?': 'Geen submappen gevonden. Weet je zeker dat dit de map met je projecten is?',
    'Found': 'Gevonden',
    'Claude Code was not found on this computer.': 'Claude Code is niet gevonden op deze computer.',
    'Logged in': 'Ingelogd',
    'Logged in as {name}': 'Ingelogd als {name}',
    'GitHub CLI is installed, but you are not logged in yet.': 'GitHub CLI is geïnstalleerd, maar je bent nog niet ingelogd.',
    'GitHub CLI is not installed. Everything works without it, except the issues panel.': 'GitHub CLI is niet geïnstalleerd. Zonder werkt alles, behalve het issues-paneel.',
    'Follow the steps in the window that opened…': 'Volg de stappen in het geopende venster…',
    'All set! Choose a project and press Enter 🔥': 'Klaar! Kies een project en druk op Enter 🔥',

    // ---------- main process ----------
    'Folder does not exist: {path}': 'Map bestaat niet: {path}',
    'Outside the projects folder': 'Buiten projectenmap',
    'Outside the project': 'Buiten het project',
    'File is larger than 5 MB': 'Bestand is groter dan 5 MB',
    '🔥 {name} is done': '🔥 {name} is klaar',
    'Claude has finished your task.': 'Claude is klaar met je opdracht.',
    '✋ {name} is waiting for you': '✋ {name} wacht op jou',
    'Claude needs your answer.': 'Claude heeft je antwoord nodig.',
    '⚠ {name} has stopped': '⚠ {name} is gestopt',
    'Something went wrong with Claude.': 'Er ging iets mis bij Claude.',
    'Not logged in to GitHub. Run `gh auth login` in a terminal.': 'Niet ingelogd bij GitHub. Voer `gh auth login` uit in een terminal.',
    'Invalid repo': 'Ongeldige repo',

    'Tell Claude about fAIerball, so it can point you to the right button': 'Vertel Claude over fAIerball, zodat hij je op de juiste knop kan wijzen',

    // ---------- live preview ----------
    'Show/hide live preview of the site': 'Live preview van de site tonen/verbergen',
    'Previous page': 'Vorige pagina',
    'Reload (F5)': 'Opnieuw laden (F5)',
    'Address of the site; empty = automatic': 'Adres van de site; leeg = automatisch',
    'Desktop size, scaled down': 'Desktopformaat, verkleind',
    'Open in your browser': 'Openen in je browser',
    '{url} does not respond ({error}). Is the site running? Trying again…': '{url} reageert niet ({error}). Draait de site? Ik blijf het proberen…',
    'The page crashed. Reload to try again.': 'De pagina is gecrasht. Laad opnieuw om het nog eens te proberen.',
    'Which address does this project run on? Type it above, for example localhost:5173.': 'Op welk adres draait dit project? Typ het hierboven, bijvoorbeeld localhost:5173.',
    'That is not a valid address.': 'Dat is geen geldig adres.',

    // ---------- links ----------
    'Ask before opening a link from a chat or terminal': 'Eerst vragen voordat een link uit een chat of terminal opent',
    'Open this link?': 'Deze link openen?',
    'Open link': 'Link openen',

    // ---------- pulling ----------
    'pull (in Changes)': 'pullen (in Wijzigingen)',
    'Get the latest commits from GitHub': 'Haal de nieuwste commits van GitHub op',
    'Pulling…': 'Bezig met pullen…',
    'Already up to date ✓': 'Al helemaal bij ✓',
    '{n} new commit pulled ✓': '{n} nieuwe commit binnengehaald ✓',
    '{n} new commits pulled ✓': '{n} nieuwe commits binnengehaald ✓',
    'You have local changes in files that would be updated. Commit those first.': 'Je hebt lokale wijzigingen in bestanden die bijgewerkt zouden worden. Commit die eerst.',
    'You and GitHub both have new commits. Ask Claude to merge them.': 'Jij en GitHub hebben allebei nieuwe commits. Vraag Claude om ze samen te voegen.',

    // ---------- merging ----------
    'merge pull request': 'pull request mergen',
    'Merge commit': 'Merge commit',
    'Squash and merge': 'Squash en merge',
    'Rebase and merge': 'Rebase en merge',
    'Delete branch': 'Branch verwijderen',
    'Merging…': 'Bezig met mergen…',
    'You do not have permission to merge in this repo.': 'Je hebt geen rechten om in deze repo te mergen.',
    'This is still a draft.': 'Dit is nog een concept (draft).',
    'GitHub is checking whether this can be merged…': 'GitHub controleert of dit gemerged kan worden…',
    'There are conflicts with {base}. Resolve those first.': 'Er zijn conflicten met {base}. Los die eerst op.',
    'The branch is behind {base}. Update it first.': 'De branch loopt achter op {base}. Werk hem eerst bij.',
    'The rules of this repo do not allow merging yet, for example because a review or check is missing.': 'De regels van deze repo staan mergen nog niet toe, bijvoorbeeld omdat er een review of check ontbreekt.',
    '{n} of {total} checks failed': '{n} van {total} checks mislukt',
    '{n} of {total} checks still running': '{n} van {total} checks nog bezig',
    'All {n} checks passed': 'Alle {n} checks geslaagd',
    'The branch {name} will be deleted from GitHub.': 'De branch {name} wordt van GitHub verwijderd.',
    'Merge pull request #{number}?': 'Pull request #{number} mergen?',
    'Pull request #{number} has been merged 🎉': 'Pull request #{number} is gemerged 🎉',
    'Merged, but the branch could not be deleted: {error}': 'Gemerged, maar de branch kon niet worden verwijderd: {error}',

    // ---------- macOS ----------
    'Runs in your shell, in the project folder.': 'Wordt uitgevoerd in je shell, in de projectmap.',
    'Notification when Claude is done or waiting for you': 'Melding als Claude klaar is of op je wacht',
    'Install Claude Code by pasting this into Terminal:': 'Installeer Claude Code door dit in Terminal te plakken:',
    'fAIerball v{v} is available.': 'fAIerball v{v} is beschikbaar.',
    'Download': 'Downloaden',
  };

  // Texts that differ on a Mac, and its keys: Ctrl+Shift+T → ⇧⌘T. Ctrl+Tab is the same everywhere.
  const isMac = typeof process !== 'undefined' && process.platform ? process.platform === 'darwin' : /^Mac/.test(navigator.platform);
  const MAC = {
    'Runs in PowerShell, in the project folder.': 'Runs in your shell, in the project folder.',
    'Windows notification when Claude is done or waiting for you': 'Notification when Claude is done or waiting for you',
    'Install Claude Code by pasting this into PowerShell:': 'Install Claude Code by pasting this into Terminal:',
  };
  const macKeys = (s) => s.replace(/Ctrl\+F4/g, '⌘W').replace(/Ctrl\+PgUp\/PgDn/g, '⌥⌘← / ⌥⌘→').replace(/Ctrl\+Shift\+/g, '⇧⌘')
    .replace(/Ctrl\+(?!Tab)/g, '⌘').replace(/\bF([1-4])\b/g, '⌘$1').replace(/\bF5\b/g, '⌘R');

  const LANGS = ['en', 'nl'];
  let lang = 'en';
  const tr = (text, vars) => {
    if (isMac) text = MAC[text] || text;
    let s = (lang === 'nl' && NL[text]) || text;
    if (isMac) s = macKeys(s);
    return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)) : s;
  };
  const setLang = (l) => { lang = LANGS.includes(l) ? l : 'en'; };
  const api = { tr, setLang, LANGS, NL, lang: () => lang, locale: () => (lang === 'nl' ? 'nl-NL' : 'en-GB') };

  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }

  // ---------- pages: remember the English texts of the static HTML and translate them in place ----------
  const spots = [];
  if (isMac) {
    document.querySelectorAll('[data-mac]').forEach((el) => { el.textContent = el.dataset.mac; });
    document.querySelectorAll('[data-mac-copy]').forEach((el) => { el.dataset.copy = el.dataset.macCopy; });
    document.querySelectorAll('kbd, .key').forEach((el) => { el.textContent = macKeys(el.textContent); });
  }
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const text = node.nodeValue.trim().replace(/\s+/g, ' ');
    if (NL[text]) spots.push((s) => { node.nodeValue = node.nodeValue.match(/^\s*/)[0] + s(text) + node.nodeValue.match(/\s*$/)[0]; });
  }
  for (const attr of ['title', 'placeholder']) {
    document.querySelectorAll(`[${attr}]`).forEach((el) => {
      const text = el.getAttribute(attr);
      if (NL[text]) spots.push((s) => el.setAttribute(attr, s(text)));
    });
  }
  api.setLang = (l) => {
    setLang(l);
    document.documentElement.lang = lang;
    spots.forEach((f) => f(tr));
  };
  window.I18N = api;
  window.tr = tr;
  api.setLang(new URLSearchParams(location.search).get('lang')); // right from the first paint
})();
