# Phone Homelab

**An old Android phone turned into a mini server, a desk panel and a Telegram remote control for your PC.**

Any Android phone you no longer use will do (no root needed). The project was built and tested on a Samsung Galaxy J6+ (2018, Android 10, 3 GB of RAM),
but nothing depends on that model.

The phone stays plugged in on the desk and does three jobs at once:

1. **Mini server** ([Termux](https://termux.dev)): runs a Telegram bot 24/7, with SSH and automatic start-up.
2. **Desk panel** ([PhoneBox](https://github.com/ersinkoc/phonebox)): clock, weather, music, PC status and AI sessions.
3. **PC remote control from Telegram**: power on (Wake-on-LAN), shut down, suspend, free RAM and, while the PC is on,
   **work with a coding agent ([OpenCode](https://opencode.ai)) locked inside a limited Windows account**.

> Everything is documented so the project can be rebuilt on another phone in an afternoon. The documentation is currently in Spanish
> (see the `docs/` folder); this file is a summary in English.

## Architecture

```mermaid
flowchart LR
  TG[Telegram] <--> B1["Bot 1 (Python)<br/>Termux on the phone"]
  TG <--> B2["Bot 2 (Node)<br/>on the PC"]
  B1 -- "Wake-on-LAN (UDP)" --> PC[(Windows PC)]
  B1 -- "HTTPS webhook<br/>certificate pinned by fingerprint" --> PB["PhoneBox agent<br/>(PC)"]
  PB -- "rules → shortcuts" --> ACC["shutdown · suspend · cancel · RAM · audio"]
  PB <-- "USB / Wi-Fi" --> PANEL["PhoneBox panel<br/>(app on the phone)"]
  B2 -- "opencode run" --> LIM["Limited Windows account<br/>writes only to its work folder"]
```

| Piece | Runs on | What it does |
|---|---|---|
| `phone/bot.py` | phone (Termux) | `/estado /pc /prender /apagar /suspender /cancelar /ram /recordar /recordatorios /olvidar`, disk/RAM/battery alerts, notice when the PC changes state |
| `phone/run.sh`, `start-services.sh` | phone | watchdog that keeps `sshd` and the bot alive; starts with Termux:Boot |
| `server-linux/`, `server-windows/` | old PC (Linux or Windows) | alternative to the phone, no new OS needed: `install.sh` (systemd) or `install.ps1` (scheduled task). The bot is tested on both; **autostart is not** tested on real hardware (see [section 6](docs/INSTALACION.md), in Spanish) |
| `phonebox/` | PC (PhoneBox agent) | shortcuts and rules that receive the bot's commands through a webhook |
| `pc/bot.js`, `pc/office.js`, `pc/util.js` | PC | second bot: sends requests to OpenCode (and warns on Telegram if the phone bot goes down); `/nuevo /parar /estado /cuotas /modelo /limpiar /sesiones` (`/cuotas` shows what OpenCode used under the bot's account: requests, tokens and cost for today, 7 days and all time, plus the models used; free models have no quota limit to show) (`/sesiones` lists the bot sessions and lets you delete one or all) (`/modelo` offers the available models as buttons; it also accepts images (with a vision-capable model) and almost any file (Word/Excel/PowerPoint and PDF are converted to text, no AI); they are kept in `imagenes/` and `archivos/` (the text extracted from PDF and Office goes separately, in `archivos/texto/`); **a file never calls the AI**: it is only saved, and you ask about it later in a separate message) |
| `pc/run-as-bot.ps1`, `inner.ps1` | PC | launch OpenCode with the limited account, with a time limit and cancellation |
| `pc/setup-limited-account.ps1` | PC (admin) | creates the account and the NTFS permissions |
| `pc/setup-ram-task.ps1` | PC (admin) | elevated task that frees RAM with RAMMap (empties the working sets and the *standby* list) |
| `pc/toggle-audio.ps1` | PC | switches headphones ↔ speakers (panel button) |

(The bot commands are in Spanish: *estado* = status, *prender* = power on, *apagar* = shut down, *suspender* = suspend, *cancelar* = cancel, *recordar* = remind (reminders with no AI model, so no tokens; you can also write plain Spanish, e.g. "recordame el 11/12 a las 10 am inscripciones de finales" = "remind me on 11/12 at 10 am about enrollments"; add "y avisame 30 min antes" for a heads-up notice; two times in one phrase ("… a las 15:30 y repetí a las 16:00") create two reminders; the text of pending ones is kept in `recordatorios.log` and wiped when they finish; `/recordatorios` lists them with a delete button each), *olvidar* = forget,
*nuevo* = new session, *parar* = stop, *modelo* = model, *limpiar* = clean up.)

## Screenshots

![Panel on the phone: tour of the pages](docs/img/panel-demo.gif)

| Home | System |
|---|---|
| ![Home](docs/img/panel-inicio.png) | ![System](docs/img/panel-sistema.png) |
| **Shortcuts** (includes the headphones/speakers button) | **Music and volume** |
| ![Shortcuts](docs/img/panel-atajos.png) | ![Music and volume](docs/img/panel-musica-volumen.png) |

_The computer name, the city and the song being played are masked in the screenshots._

### Telegram

<table>
<tr><th>Phone bot (<code>/estado</code>, <code>/prender</code>, <code>/ram</code>)</th><th>PC bot (OpenCode)</th></tr>
<tr>
<td valign="top"><img src="docs/img/telegram-servidor.png" alt="Phone bot (/estado, /prender, /ram)"></td>
<td valign="top"><img src="docs/img/telegram-opencode.png" alt="PC bot (OpenCode)"></td>
</tr>
</table>

_The chats are cropped to show only the messages._

## What this project shows

- **Security by design:** the AI agent is treated as untrusted, and isolation is enforced by **Windows (NTFS permissions)**, not by the agent itself.
  See [docs/SEGURIDAD.md](docs/SEGURIDAD.md).
- **Webhook with certificate pinning** between the phone and the PC on the local network.
- **No root, no cloud server and no AI-token spend** in the phone's bot.
- **Documented debugging:** [docs/PROBLEMAS-Y-SOLUCIONES.md](docs/PROBLEMAS-Y-SOLUCIONES.md) lists the real errors and their causes
  (an ACL that includes `SYNCHRONIZE`, inherited environment variables, quoting on the Windows command line, a localised admin-group name, …).

### Security model in short

The coding agent runs as a separate local user. Windows denies it write access everywhere on the data drive except its own work folder, and it cannot
read the owner's profile (SSH keys, tokens, app configuration). The script that launches it lives in a folder it can only read. It was tested by asking the
agent, with a terminal, to write outside its folder and read the owner's SSH folder: every attempt failed with *access denied*.
Remaining risks (broad read access, internet access, third-party free models) are listed in the security document.

## How to reproduce it

Step-by-step guide in [docs/INSTALACION.md](docs/INSTALACION.md) (Spanish). If you set it up with an AI assistant (Claude Code, Codex, OpenCode…), ask it to read [AGENTS.md](AGENTS.md) first: it has the order of work, what to ask you and the safety rules. Summary:

1. Phone: USB debugging → Termux + Termux:Boot + Termux:API → SSH → optional debloat.
2. PC: install PhoneBox and import the shortcuts and rules from `phonebox/`.
3. Create the bot in @BotFather, copy `phone/` to the phone and fill in `config.json`.
4. PC bot: create a second bot, run `setup-limited-account.ps1` and start `pc/bot.js`.

## Status and limits

- Tested on **Windows 11 Pro**, PowerShell 7, Node 24 and Android 10 (Termux 0.118.3).
- `setup-limited-account.ps1` was tested end to end with a disposable account (created, checked with 10 allowed/blocked read-write tests, then fully removed).
  The other steps were run and verified one by one.
- OpenCode's free models change and have limits; what you send to them leaves your PC for a third party.
- The coding agent **can read** whatever is on the allowed drives and has internet access: do not keep secrets there.
- Wake-on-LAN depends on the BIOS, the network card and Windows; there is no single recipe (see the troubleshooting guide).
- Personal project: **use at your own risk**. The shutdown, deletion and permission commands act on your real PC.

## Credits and trademarks

This repository does **not** include other projects' code, only the integration and its own scripts. It is not affiliated with any of them.
[PhoneBox](https://github.com/ersinkoc/phonebox) · [OpenCode](https://opencode.ai) · [Termux](https://termux.dev) ·
[RAMMap (Sysinternals)](https://learn.microsoft.com/sysinternals/downloads/rammap) · Telegram Bot API.
Note: `setup-ram-task.ps1` accepts the Sysinternals license terms automatically (`-accepteula`); read them first.

## License

MIT. See [LICENSE](LICENSE).

## Tests

Automated tests cover the reminder parser, the Wake-on-LAN packet, retries when the network fails, safe file names, the example JSON files and a leaked-token scan. They run on every push with GitHub Actions.

```
python -m unittest discover -s tests -v   # phone bot + scripts (Linux, Termux and Windows)
node --test tests/pc.test.js tests/pc-bot.test.js   # PC bot
```
