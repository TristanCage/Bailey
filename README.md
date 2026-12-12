# @tristancage/baileys

A WebSockets library for interacting with WhatsApp Web. No browser, no Selenium —
just a WebSocket. Send and receive messages, manage groups and channels, track
presence, and more.

Requires Node.js 20+.

## Install

Latest release from GitHub:

```bash
npm install github:TristanCage/Bailey#v6.8.7 --allow-git=all
```

or with yarn:

```bash
yarn add github:TristanCage/Bailey#v6.8.7
```

Details: [docs/installation.md](docs/installation.md).

## Quick Start

```js
import makeWASocket, { useMultiFileAuthState } from '@tristancage/baileys';

const { state, saveCreds } = await useMultiFileAuthState('./auth');
const sock = makeWASocket({ auth: state });

sock.ev.on('creds.update', saveCreds);
sock.ev.on('connection.update', ({ connection, qr }) => {
  if (qr) console.log('Scan this QR:', qr);
  if (connection === 'open') console.log('Connected');
});

sock.ev.on('messages.upsert', async ({ messages }) => {
  for (const msg of messages) {
    if (!msg.message || msg.key.fromMe) continue;
    const text = msg.message.conversation || msg.message.extendedTextMessage?.text || '';
    await sock.sendMessage(msg.key.remoteJid, { text: `You said: ${text}` });
  }
});
```

Full walkthrough: [docs/quickstart.md](docs/quickstart.md).

## Documentation

The full docs live in [`docs/`](docs/) — one topic per file, each with copy-paste
examples. Start at the [docs index](docs/README.md):

**Get started** — [installation](docs/installation.md) · [quickstart](docs/quickstart.md) · [authentication](docs/authentication.md) (QR, pairing code, session backends)

**Core** — [connection](docs/connection.md) (lifecycle, reconnect, health) · [messages](docs/messages.md) (send/receive, media, edits, receipts) · [events](docs/events.md) (every socket event)

**Features** — [channels](docs/channels.md) (newsletters) · [status](docs/status.md) (send + receive Stories) · [groups](docs/groups.md) · [anti-ban](docs/anti-ban.md) (safety toolkit, use only what you need)

**Advanced** — [advanced.md](docs/advanced.md) (username API, buttons/Flows, rich messages, A2UI, store, search, spam reporting, debugging)

**Notes & history** — [Argo/MEX decoder](docs/argo.md) · [changes after v6.8.2](docs/POST-6.8.2-CHANGES.md)

## Changelog

- [Everything added after v6.8.6](docs/POST-6.8.6-CHANGES.md)
- [Everything added after v6.8.5](docs/POST-6.8.5-CHANGES.md)
- [Everything added after v6.8.4](docs/POST-6.8.4-CHANGES.md)
- [Everything added after v6.8.3](docs/POST-6.8.3-CHANGES.md)
- [Everything added after v6.8.2](docs/POST-6.8.2-CHANGES.md)
- Older history is folded into the topic pages above

## Disclaimer

This project is not affiliated with WhatsApp or Meta. Use at your own discretion and in
compliance with WhatsApp's Terms of Service.
