<p align="center">
  <img src="build/icon.png" width="120" alt="fAIerball" />
</p>

<h1 align="center">fAIerball 🔥</h1>

<p align="center">
  Je projecten links, <a href="https://code.claude.com">Claude Code</a> rechts.<br />
  Een lichte werkplek voor AI-coding op Windows: geen IDE nodig, alleen je projectmap en Claude.
</p>

<p align="center">
  <a href="https://github.com/MK-Mees/faierball/releases/latest"><b>⬇ Download de nieuwste versie</b></a>
</p>

---

## Wat kan het?

- **Projectenboom.** Blader door je projectmap en druk op Enter om Claude in dat project te starten.
- **Tabs per project.** Elk project heeft een Claude-tab, en met **＋ Terminal** open je extra gewone terminals in de projectmap.
- **Twee tabs naast elkaar.** Met **◫ Splitsen** zet je bijvoorbeeld Claude links en een terminal rechts. Versleep de rand om de breedte te kiezen.
- **Zie waar Claude mee bezig is.** 🔥 = bezig, ✋ = wacht op jou, ✓ = klaar. Zit je in een ander venster, dan krijg je een Windows-melding; klik erop en je bent meteen bij het juiste project.
- **Verder waar je was.** Bij het opstarten staan je tabs weer open en gaat Claude verder met hetzelfde gesprek.
- **Wijzigingen bekijken.** Zie per project welke bestanden zijn aangepast sinds de laatste commit, met de verschillen erbij.
- **Nieuw project** maken vanuit de projectenboom: leeg of met de Laravel-installer.
- **Laravel Herd.** Open je `.test`-site, draai `migrate` of start `npm run dev` met één klik.
- **Live preview.** Zet met **◱ Preview** je site onder in het rechterpaneel: klikbaar, ook in desktopformaat, en ververst als Claude klaar is. Sites van Herd worden vanzelf gevonden; bij andere projecten typ je het adres.
- **`.env` en andere bestanden** bewerk je in een simpele editor (Ctrl+S om op te slaan).
- **GitHub-issues live.** Zie de issues en PR's van het project waar je mee bezig bent, en pak er een op met één klik: Claude krijgt het issue meteen als opdracht.
- **Pull requests mergen.** Zie of de checks geslaagd zijn en of er conflicten zijn, en merge zonder de app te verlaten. Daarna haal je de nieuwste commits binnen met de pull-knop bij Wijzigingen.
- **Claude kent fAIerball.** Claude krijgt een korte uitleg over de app mee ([lib/about.js](lib/about.js)), zodat hij je op de juiste knop kan wijzen. Uit te zetten in ⚙ Settings.
- **Thema's.** Nacht, Vuur, Bos, Oceaan en Licht, of kies je eigen kleuren.
- **Engels of Nederlands.** De app start in het Engels; kies je taal in ⚙ Settings.
- **Achtergrond in de chat.** Een draaiende fAIerball of je eigen foto, zo doorzichtig als je wilt.
- **Werkt zichzelf bij.** Nieuwe versies worden automatisch gedownload.

## Installeren op Windows

1. Download **`fAIerball-Setup-x.y.z.exe`** via [Releases](https://github.com/MK-Mees/faierball/releases/latest) en start hem.
2. Windows laat waarschijnlijk een blauwe melding zien ("Windows heeft uw pc beschermd"). Klik dan op **Meer info → Toch uitvoeren**. De app is (nog) niet digitaal ondertekend.
3. Bij de eerste start helpt het welkomstscherm je met:
   - je **projectenmap** kiezen;
   - controleren of **Claude Code** geïnstalleerd is (zo niet: `irm https://claude.ai/install.ps1 | iex` in PowerShell);
   - optioneel **GitHub** koppelen voor het issues-paneel (via de [GitHub CLI](https://cli.github.com)).

## Installeren op een Mac

1. Download via [Releases](https://github.com/MK-Mees/faierball/releases/latest) **`fAIerball-x.y.z-arm64.dmg`** (Apple Silicon: M1 en nieuwer) of **`fAIerball-x.y.z-x64.dmg`** (Intel). Open hem en sleep fAIerball naar **Programma's**.
2. De app is (nog) niet ondertekend, dus macOS houdt hem de eerste keer tegen. Ga naar **Systeeminstellingen → Privacy en beveiliging** en klik onderaan op **Open toch**.
3. Het welkomstscherm helpt je met de rest.

Een nieuwe versie wordt gemeld in de app, maar die download en installeer je op een Mac zelf.

Je hebt een Claude-account nodig (Pro/Max-abonnement of API).

## Sneltoetsen

| Toets | Actie |
|---|---|
| `F1` / `F2` / `F3` | Mappen / terminal / issues & wijzigingen |
| `Enter` | Project openen (start Claude) |
| `Ctrl+Enter` | Claude in de geselecteerde submap |
| `E` | `.env` van het project openen |
| `Ctrl+Shift+T` | Nieuwe terminal in het project |
| `Ctrl+Tab` | Wisselen tussen open projecten (Ctrl vasthouden) |
| `Ctrl+P` | Project zoeken |
| `Ctrl+PgUp` / `Ctrl+PgDn` | Vorige / volgende tab binnen het project |
| `Ctrl+\` | Twee tabs naast elkaar aan/uit |
| `F2` (nogmaals) | Naar de andere helft |
| `Ctrl+Shift+N` | Nieuw project |
| `Ctrl+F4` | Tab sluiten |
| `O` (in issues) | Issue oppakken met Claude |
| `M` (in een pull request) | Mergen (vraagt eerst om bevestiging) |
| `P` (in Wijzigingen) | Nieuwste commits pullen |
| `Ctrl+,` | Instellingen |

Op een Mac gebruik je `⌘` in plaats van `Ctrl` (behalve bij `Ctrl+Tab`). Verder: `⌘1` / `⌘2` / `⌘3` voor de panelen, `⌘W` om een tab te sluiten en `⌥⌘←` / `⌥⌘→` voor de vorige / volgende tab.

## Over `--dangerously-skip-permissions`

Standaard start fAIerball Claude met `--dangerously-skip-permissions`: Claude vraagt dan niet om toestemming voor elke actie. Dat werkt sneller, maar Claude mag dan alles uitvoeren in je project. Je kunt dit bij de eerste start of later in ⚙ Instellingen uitzetten.

---

Gefrituurd door MK Developers uit Groningen. Gebouwd met Electron, xterm.js en node-pty. Lettertype in de opstartanimatie: [Rye](https://fonts.google.com/specimen/Rye) (SIL Open Font License).
