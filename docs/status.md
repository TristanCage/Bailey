# Status / Stories

## Sending

```js
import { StatusHelper, createTextStatus, sendStatus } from '@tristancage/baileys';

// personal status to specific contacts
await sock.sendStatus(StatusHelper.text('Hello world', '#25D366', 0), ['1234567890@s.whatsapp.net']);

// image / video / gif / voice note
await sock.sendStatus(StatusHelper.image(buffer, 'Caption'), ['1234567890@s.whatsapp.net']);
await sock.sendStatus(StatusHelper.videoUrl('https://example.com/a.mp4', 'Clip'), []);
await sock.sendStatus(StatusHelper.gif(buffer, 'GIF'), []);
await sock.sendStatus(StatusHelper.voiceNote(buffer), []);

// group status
await sock.sendGroupStatus(groupJid, { text: 'Group update' });

// channel status
await sock.sendChannelStatus(channelJid, { text: 'Channel update' });
sock.ev.on('newsletter.status', status => console.log(status));
```

`STATUS_BACKGROUNDS` and `STATUS_FONTS` are exported for text styling.

## Receiving

Contacts' statuses arrive on the normal `messages.upsert` stream with
`remoteJid === 'status@broadcast'` — decrypted, cleaned, and acked automatically,
without sending viewed-receipts to the poster:

```js
sock.ev.on('messages.upsert', ({ messages }) => {
  for (const msg of messages) {
    if (msg.key.remoteJid !== 'status@broadcast') continue;
    console.log('status from', msg.key.participant, 'view-once:', !!msg.key.isViewOnce);
  }
});
```

Group statuses are wrapped in `groupStatusMessageV2`; undecryptable ones trigger a
retry request automatically. Channel text statuses emit `newsletter.status` separately.

Existing `status@broadcast` filters keep working — they now match real decrypted
content instead of nothing.
