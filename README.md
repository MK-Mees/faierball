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
- **`.env` en andere bestanden** bewerk je in een simpele editor (Ctrl+S om op te slaan).
- **GitHub-issues live.** Zie de issues en PR's van het project waar je mee bezig bent, en pak er een op met één klik: Claude krijgt het issue meteen als opdracht.
- **Thema's.** Nacht, Vuur, Bos, Oceaan en Licht, of kies je eigen kleuren.
- **Werkt zichzelf bij.** Nieuwe versies worden automatisch gedownload.

## Installeren

1. Download **`fAIerball-Setup-x.y.z.exe`** via [Releases](https://github.com/MK-Mees/faierball/releases/latest) en start hem.
2. Windows laat waarschijnlijk een blauwe melding zien ("Windows heeft uw pc beschermd"). Klik dan op **Meer info → Toch uitvoeren**. De app is (nog) niet digitaal ondertekend.
3. Bij de eerste start helpt het welkomstscherm je met:
   - je **projectenmap** kiezen;
   - controleren of **Claude Code** geïnstalleerd is (zo niet: `irm https://claude.ai/install.ps1 | iex` in PowerShell);
   - optioneel **GitHub** koppelen voor het issues-paneel (via de [GitHub CLI](https://cli.github.com)).

Je hebt een Claude-account nodig (Pro/Max-abonnement of API).

## Sneltoetsen

| Toets | Actie |
|---|---|
| `F1` / `F2` / `F3` | Mappen / terminal / issues |
| `Enter` | Project openen (start Claude) |
| `Ctrl+Enter` | Claude in de geselecteerde submap |
| `E` | `.env` van het project openen |
| `Ctrl+Shift+T` | Nieuwe terminal in het project |
| `Ctrl+Tab` | Volgende tab binnen het project |
| `Ctrl+PgUp` / `Ctrl+PgDn` | Vorig / volgend project |
| `Ctrl+F4` | Tab sluiten |
| `O` (in issues) | Issue oppakken met Claude |
| `Ctrl+,` | Instellingen |

## Over `--dangerously-skip-permissions`

Standaard start fAIerball Claude met `--dangerously-skip-permissions`: Claude vraagt dan niet om toestemming voor elke actie. Dat werkt sneller, maar Claude mag dan alles uitvoeren in je project. Je kunt dit bij de eerste start of later in ⚙ Instellingen uitzetten.

## Ontwikkelen

```bash
npm install
npm start               # app starten vanuit de broncode
npm run dist            # installer bouwen in dist/
npm run release         # nieuwe versie publiceren (patch); ook: minor, major, current
```

`npm run release` verhoogt het versienummer, maakt een git-tag, bouwt de installer en zet hem als GitHub Release online. Geïnstalleerde apps werken zichzelf bij bij de volgende start. Hiervoor moet je ingelogd zijn met `gh auth login`.

Gebouwd met Electron, xterm.js en node-pty. Lettertype in de opstartanimatie: [Rye](https://fonts.google.com/specimen/Rye) (SIL Open Font License).
