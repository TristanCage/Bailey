# Quickstart

Connect and send your first message in minutes.

```js
import makeWASocket, { useMultiFileAuthState, DisconnectReason } from '@tristancage/baileys';

const { state, saveCreds } = await useMultiFileAuthState('./auth');
const sock = makeWASocket({ auth: state });

sock.ev.on('creds.update', saveCreds);
sock.ev.on('connection.update', ({ connection, qr, lastDisconnect }) => {
  if (qr) console.log('Scan this QR:', qr);
  if (connection === 'open') console.log('Connected');
  if (connection === 'close') {
    const code = lastDisconnect?.error?.output?.statusCode;
    if (code !== DisconnectReason.loggedOut) console.log('Reconnect...');
  }
});

sock.ev.on('messages.upsert', async ({ messages }) => {
  for (const msg of messages) {
    if (!msg.message || msg.key.fromMe) continue;
    const text = msg.message.conversation || msg.message.extendedTextMessage?.text || '';
    await sock.sendMessage(msg.key.remoteJid, { text: `You said: ${text}` });
  }
});
```

Next: [authentication.md](authentication.md) for pairing codes and session backends,
[connection.md](connection.md) for the full connection lifecycle.
