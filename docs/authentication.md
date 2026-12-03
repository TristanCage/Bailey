# Authentication

Three ways to link an account, four ways to persist the session.

## QR code

```js
sock.ev.on('connection.update', ({ qr }) => {
  if (qr) console.log('Scan this QR:', qr);
});
```

With `qrcode-terminal`:

```js
import qrcode from 'qrcode-terminal';
sock.ev.on('connection.update', ({ qr }) => qr && qrcode.generate(qr, { small: true }));
```

## Pairing code

Link without scanning — enter the 8-digit code on the phone under Linked devices,
then Link a device, then Link with phone number:

```js
// auto-generated code
const code = await sock.requestPairingCode('1234567890');

// custom 8-character code
const code = await sock.requestPairingCode('1234567890', 'ABCD1234');
```

## Session backends

All return `{ state, saveCreds }`; always wire `sock.ev.on('creds.update', saveCreds)`.

```js
import {
  useMultiFileAuthState,
  useSingleFileAuthState,
  useSqliteAuthState,
  useKeyvAuthState
} from '@tristancage/baileys';

// multiple files (default)
const { state, saveCreds } = await useMultiFileAuthState('./auth');

// single JSON file with atomic writes
const single = await useSingleFileAuthState('./auth.json');

// SQLite (bun:sqlite, node:sqlite or better-sqlite3)
const sqlite = await useSqliteAuthState('./auth.db');

// Keyv (you will need: npm i keyv plus an adapter, for example @keyv/redis)
const keyv = await useKeyvAuthState('session-id', keyvInstance);
```

Sessions persist LID mappings, device lists, and signal state — reusing a backend
means no re-scan on restart. If the account is logged out server-side
(`DisconnectReason.loggedOut`), delete the stored session and pair again.

## Document history

> *Created 19:39 Thursday Dec 2026 — wiki-style docs folder.*
> *Edited 19:50 Thursday Dec 2026 — rewrote the pairing steps and the Keyv note.*
