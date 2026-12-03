# Messages

## Sending

```js
await sock.sendMessage(jid, { text: 'Hello' });
await sock.sendMessage(jid, { image: { url: 'https://example.com/a.jpg' }, caption: 'Photo' });
await sock.sendMessage(jid, { video: { url: 'https://example.com/a.mp4' }, caption: 'Video' });
await sock.sendMessage(jid, { document: { url: 'https://example.com/a.pdf' }, fileName: 'a.pdf' });
await sock.sendMessage(jid, { audio: { url: 'https://example.com/a.mp3' }, ptt: true });
await sock.sendMessage(jid, { sticker: { url: 'https://example.com/a.webp' } });
await sock.sendMessage(jid, { location: { degreesLatitude: 6.5, degreesLongitude: 3.3 } });
await sock.sendMessage(jid, { react: { text: '👍', key: msg.key } });
```

Quote and mention:

```js
await sock.sendMessage(jid, { text: '@user hello', mentions: ['1234567890@s.whatsapp.net'] }, { quoted: msg });
```

Animated (Lottie) stickers and spoilers:

```js
await sock.sendMessage(jid, { sticker: { url: 'https://example.com/a.json' }, isLottie: true });
await sock.sendMessage(jid, { image: { url: 'https://example.com/a.jpg' }, spoiler: true });
```

View-once media is tagged `<meta view_once="true"/>` automatically. Use
`isViewOnceMessage(content)` to test content before sending.

Group sends are forgiving about dead devices: if one companion device can't be
reached and the server refuses its keys, that device is skipped and everyone
else still gets the message, instead of the whole send failing.

## Receiving

```js
sock.ev.on('messages.upsert', ({ messages, type }) => {   // type: 'append' | 'notify'
  for (const msg of messages) console.log(msg.key.remoteJid, msg.message);
});
```

Statuses arrive here too — see [status.md](status.md).

## Media download

```js
import { downloadMediaMessage } from '@tristancage/baileys';
const buffer = await downloadMediaMessage(msg, 'buffer', {});
```

Only `mmg.whatsapp.net` URLs are trusted; anything else is rebuilt from `directPath`,
so unresolvable placeholder hosts never break downloads.

## Edits

Encrypted edits are detectable and decryptable (needs the 32-byte secret of the
original message):

```js
import { isEncryptedMessageEdit, decryptMessageEdit, normalizeMessageContent } from '@tristancage/baileys';

const content = normalizeMessageContent(msg.message);
if (isEncryptedMessageEdit(content)) {
  const edited = decryptMessageEdit(content.secretEncryptedMessage, {
    originalSenderJid: msg.key.participant || msg.key.remoteJid,
    originalMsgId: msg.key.id,
    messageSecret: msg.messageSecret,
    editorJid: msg.key.participant || msg.key.remoteJid,
  });
}
```

Encrypted edits never count as new messages (`isRealMessage` excludes them).

## Receipts

`messages.update` carries `{ status }` only. The actual delivery, read, and play
times arrive in a separate event, measured in seconds:

```js
sock.ev.on('message-receipt.update', updates => {
  for (const { key, receipt } of updates) {
    const { userJid, receiptTimestamp, readTimestamp, playedTimestamp } = receipt;
    console.log(key.id, userJid, receiptTimestamp ?? readTimestamp ?? playedTimestamp);
  }
});
```

## Message actions

```js
await sock.sendMessage(jid, { delete: msg.key });          // delete for everyone
await sock.readMessages([msg.key]);                       // mark read
await sock.sendPresenceUpdate('composing', jid);          // composing | recording | paused
```

## Document history

> *Created 19:39 Thursday Dec 2026 — wiki-style docs folder.*
> *Edited 19:50 Thursday Dec 2026 — friendlier wording (receipts, dead-device sends).*
