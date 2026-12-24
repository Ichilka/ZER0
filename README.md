<p align="center"><img src="web/public/icon.svg" width="84" alt=""></p>
<h1 align="center">ZER0</h1>
<p align="center"><b>A self-hosted AI dashboard with a memory you own.</b><br>
Chat and talk with Claude, keep what you learn as plain Markdown notes, and see it all as a graph.</p>
<p align="center">
<a href="#install">Install</a> · <a href="#what-it-does">Features</a> · <a href="#privacy">Privacy</a> · <a href="#costs">Costs</a> · <a href="LICENSE">MIT license</a>
</p>

![The ZER0 dashboard: your notes as a graph, with chat below](docs/dashboard.png)

## What it does

- **A brain made of notes.** An Obsidian-compatible vault of Markdown files, shown as a graph or a list, with search and editing.
- **Chat that files itself.** The Scribe turns concrete facts from your chats into notes, with Undo. The Librarian picks which notes a question needs.
- **Voice.** Dictation and spoken replies run on your own server (Whisper and Kokoro). "Hey Zero" is optional.
- **Agents.** A daily briefing, a research helper with web access, and your own agents.
- **It learns how you work.** Short memory files and skills, ported from [Hermes Agent](https://github.com/NousResearch/hermes-agent), all readable and editable.
- **You stay in charge.** "Ask first" mode shows each action before it runs. "What was sent" shows exactly what left your server.
- **Phone too.** Install it to your home screen, with push alerts.
- **Extras.** Connections to MCP tool servers, sealed community panels, one-file backup.

| Chat | Notes |
|---|---|
| ![Chat window](docs/chat.png) | ![A note open over the graph](docs/note.png) |

| Settings | Phone |
|---|---|
| ![Settings](docs/settings.png) | <img src="docs/phone.png" width="260" alt="ZER0 on a phone"> |

*All screenshots use the made-up sample notes that come with ZER0.*

## Install

You need a **Debian 13** server, VM or container, and an [Anthropic API key](https://platform.claude.com/settings/keys).
I run it with 4 cores, 4 GB of memory and 24 GB of disk. The first install downloads about 600 MB of voice files.

```bash
curl -fsSL https://raw.githubusercontent.com/Ichilka/ZER0/main/install.sh | sudo bash
```

**On Proxmox**, run this in the host's shell instead. It makes a container and installs ZER0 in it:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/Ichilka/ZER0/main/deploy/proxmox.sh)"
```

Run the same command again to update. Your notes, chats and settings stay.

### Open it

ZER0 only listens on its own machine until you choose how to reach it. Pick one (on Proxmox, put `pct exec <container> --` in front):

| Way | Command |
|---|---|
| Private https address through [Tailscale](https://tailscale.com) | `zer0 connect` |
| Your own reverse proxy (Nginx Proxy Manager, Caddy, ...) | `zer0 proxy zer0.example.com 192.168.1.10` |

Then run `zer0 code`, open the address, choose a password with that code, and paste your API key when setup asks.

> ZER0 is built for one person on a private network. Don't put it on the open internet.

## Privacy

- Your notes stay on your server as ordinary files.
- To answer you, ZER0 sends Anthropic your message, the chat so far and the notes it picked. **What was sent** lists them.
- Notes or folders marked **local only** are never sent.
- Lines that look like passwords are removed from notes and text files first. It can miss some, so keep passwords out of your vault.
- Speech is turned into text on your server.
- Agents with web access send their search question to the web. Connections send what their tools need.

## Costs

ZER0 is free. Claude is billed by Anthropic to your API key. ZER0 sends quick questions, filing and learning to the smallest model, and shows an estimate for the month under **Settings › Usage & spending**. It has no spending cap of its own, so **set a monthly limit in the Claude Console**.

## Server commands

`zer0 status` · `zer0 logs` · `zer0 restart` · `zer0 code` · `zer0 voice` · `zer0 speed` · `zer0 proxy off`

Your data is in `/var/lib/zer0`. To back up, use **Settings › Vault › Download backup**.

## Develop

```bash
pip install -r server/requirements-dev.txt -c server/constraints.txt
(cd web && npm ci && npm run build)
python -m pytest
python -m uvicorn zer0.app:app --app-dir server --port 8460
```

Python 3.12 or newer and Node 20.19 or newer. On Windows, `run.ps1` builds and starts ZER0 from a `.venv` folder.

## Status

This is a young project. Claude is the only AI for now. Microsoft 365, Google and password manager connections aren't built.
Bug reports are welcome in [Issues](https://github.com/Ichilka/ZER0/issues). **Help › Report a problem** in the app saves a file you can read before attaching.

ZER0 is an independent project, not made or endorsed by Anthropic. See [third-party notices](THIRD-PARTY.md).
