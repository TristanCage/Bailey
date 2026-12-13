# @tristancage/baileys

A WebSockets library for interacting with WhatsApp Web. No browser, no Selenium —
just a WebSocket. Send and receive messages, manage groups and channels, track
presence, and more.

Requires Node.js 20+.

## Installation

Requires **Node.js 20+**.

Latest release from GitHub. This tracks the newest protocol fixes:

```bash
npm install github:TristanCage/Bailey#v6.8.3 --allow-git=all
```

or with yarn:

```bash
yarn add github:TristanCage/Bailey#v6.8.3
```

Published npm snapshots, which may lag behind GitHub tags:

```bash
npm install @tristancage/baileys
```

Optional peers. Only install what you use:

```bash
npm i qrcode-terminal   # render QR in the terminal
npm i keyv @keyv/redis  # Keyv auth backend
```

Verify the install:

```js
import { version } from '@tristancage/baileys';
console.log(version); // [2, 3000, 1057002372]
```

### Document history

> *Created 19:39 Thursday Dec 2026 — wiki-style docs folder.*
> *Edited 19:50 Thursday Dec 2026 — reworded the install lead-ins.*

## Quickstart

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

Next: [authentication.md](#authentication) for pairing codes and session backends,
[connection.md](#connection) for the full connection lifecycle.

## Authentication

Three ways to link an account, four ways to persist the session.

### QR code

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

### Pairing code

Link without scanning — enter the 8-digit code on the phone under Linked devices,
then Link a device, then Link with phone number:

```js
// auto-generated code
const code = await sock.requestPairingCode('1234567890');

// custom 8-character code
const code = await sock.requestPairingCode('1234567890', 'ABCD1234');
```

### Session backends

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

### Document history

> *Created 19:39 Thursday Dec 2026 — wiki-style docs folder.*
> *Edited 19:50 Thursday Dec 2026 — rewrote the pairing steps and the Keyv note.*

## Connection

### Lifecycle

```js
sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
  if (connection === 'open') console.log('Connected as', sock.user?.id);
  if (connection === 'connecting') console.log('Connecting...');
  if (connection === 'close') {
    const code = lastDisconnect?.error?.output?.statusCode;
    const loggedOut = code === DisconnectReason.loggedOut;
    console.log(loggedOut ? 'Logged out — delete session and re-pair' : 'Dropped — reconnect');
  }
});
```

### Disconnect classification

`evaluateDisconnect(err)` turns any disconnect error into a decision — use it instead
of guessing from status codes:

```js
import { evaluateDisconnect } from '@tristancage/baileys';

const decision = evaluateDisconnect(err);
// { shouldReconnect, isFatal, isLoggedOut, reason, statusCode }
// reason: 'logged_out' | 'forbidden' | 'bad_session' | 'connection_replaced'
//       | 'temporary_disconnect' | 'timeout' | 'unknown'
```

Fatal means never reconnect: logged out, forbidden or banned, bad session, replaced elsewhere.
Retryable: resets, timeouts, closed connections, restart-required, unavailable service.

### Guarded reconnects

`ReconnectionSupervisor` dedupes burst disconnects, so you never get double timers
or phantom attempt counts, with capped exponential backoff and jitter:

```js
import { ReconnectionSupervisor } from '@tristancage/baileys';

const supervisor = new ReconnectionSupervisor({ maxRetries: 10, baseDelayMs: 2000, maxDelayMs: 30000 });
sock.ev.on('connection.update', ({ connection, lastDisconnect }) => {
  if (connection === 'open') supervisor.onConnected();   // reset counters
  if (connection === 'close') supervisor.handleDisconnect(lastDisconnect?.error, () => startSocket());
});
```

### Health reports

`SessionHealthTracker` gives point-in-time health for dashboards and watchdogs:

```js
import { SessionHealthTracker } from '@tristancage/baileys';

const health = new SessionHealthTracker(state, (node, ms) => sock.query(node, ms));
health.updateConnection('open');
health.setQrPending(false);
health.recordMessageReceived();   // also: recordMessageSent(), recordActivity(), recordPing(ms)

const report = await health.checkHealth();
// { status: 'HEALTHY' | 'DEGRADED' | 'UNHEALTHY', score, latencyMs,
//   uptimeSeconds, memoryUsage, stats, diagnosticMessages, timestamp }
```

`checkHealth()` pings the server over `w:p`, checks registration, PreKey buffer depth,
and memory. Subscribe to changes with `health.onStateUpdate(state => …)`.

### Document history

> *Created 19:39 Thursday Dec 2026 — wiki-style docs folder.*
> *Edited 19:50 Thursday Dec 2026 — reworded the fatal-reconnect and supervisor notes.*

## Messages

### Sending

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

Animated Lottie stickers and spoilers:

```js
await sock.sendMessage(jid, { sticker: { url: 'https://example.com/a.json' }, isLottie: true });
await sock.sendMessage(jid, { image: { url: 'https://example.com/a.jpg' }, spoiler: true });
```

Sound stickers (sticker + audio clip, plays on tap):

```js
await sock.sendMessage(jid, {
  sticker: { url: 'https://example.com/a.webp' },
  stickerAudio: { url: 'https://example.com/clip.ogg' },   // ogg opus, mono, 48 kHz
});

// the shorter alias works too
await sock.sendMessage(jid, { sticker: buffer, sound: clip });
```

The clip is checked before upload: Ogg Opus or MP4/M4A only, at most 1 MB and
30 seconds. Bigger or longer clips are refused up front with a clear error.
Sound stickers cannot be sent to channels, statuses or bots.

The audio uploads through the normal audio path (`audio/ogg; codecs=opus`), attaches as
`stickerMessage.audioMessage`, and the whole thing wraps in the `audioStickerMessage`
envelope clients expect. Quoted and forwarded sound stickers lose their sound,
matching WA Web. On receive, the envelope unwraps automatically, so the message
arrives as a normal sticker — read the clip with:

```js
import { extractStickerAudio, downloadContentFromMessage } from '@tristancage/baileys';

const audio = extractStickerAudio(msg.message);
if (audio) {
  const stream = await downloadContentFromMessage(audio, 'audio');
}
```

View-once media is tagged `<meta view_once="true"/>` automatically. Use
`isViewOnceMessage(content)` to test content before sending.

Group sends are forgiving about dead devices: if one companion device can't be
reached and the server refuses its keys, that device is skipped and everyone
else still gets the message, instead of the whole send failing.

### Receiving

```js
sock.ev.on('messages.upsert', ({ messages, type }) => {   // type: 'append' | 'notify'
  for (const msg of messages) console.log(msg.key.remoteJid, msg.message);
});
```

Statuses arrive here too — see [status.md](#status-stories).

### Media download

```js
import { downloadMediaMessage } from '@tristancage/baileys';
const buffer = await downloadMediaMessage(msg, 'buffer', {});
```

Only `mmg.whatsapp.net` URLs are trusted; anything else is rebuilt from `directPath`,
so unresolvable placeholder hosts never break downloads.

### Edits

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

### Receipts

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

### Message actions

```js
await sock.sendMessage(jid, { delete: msg.key });          // delete for everyone
await sock.readMessages([msg.key]);                       // mark read
await sock.sendPresenceUpdate('composing', jid);          // composing | recording | paused
```

### Document history

> *Created 19:39 Thursday Dec 2026 — wiki-style docs folder.*
> *Edited 19:50 Thursday Dec 2026 — rewrote the receipts and group-send notes.*
> *Edited 20:40 Thursday Dec 2026 — documented sound stickers.*

## Events

Every socket event in one place. Bufferable events are held and flushed together,
as listed in `lib/Utils/event-buffer.js`. The rest emit immediately.

### Document history

> *Created 19:39 Thursday Dec 2026 — wiki-style docs folder.*
> *Edited 19:50 Thursday Dec 2026 — reworded the bufferable-events intro.*

```
connection.update   creds.update        messages.upsert     messages.update
messages.delete     messages.reaction   message-receipt.update
chats.upsert        chats.update        chats.delete        contacts.upsert
contacts.update     groups.upsert       groups.update       group-participants.update
presence.update     blocklist.set       blocklist.update    lid-mapping.update
newsletter.status   newsletter.update   newsletter-state.update
newsletter-participants.update          newsletter-settings.update
newsletter.reaction newsletter.view
message-capping.update                  account-reachout-timelock.update
messaging-history.set
```

Notes:

- `messages.update` carries `{ status }` only — times come via `message-receipt.update`
  (see [messages.md](#messages)).
- `messages.upsert` also carries Status updates (`status@broadcast`) — see [status.md](#status-stories).
- `lid-mapping.update` fires when a PN↔LID pair is learned.
- `message-capping.update` / `account-reachout-timelock.update` come from MEX
  notifications; timelock restrictions surface on `connection.update` as `reachoutTimeLock`.

## Channels (Newsletters)

```js
await sock.newsletterCreate('Name', 'Description');
await sock.newsletterMetadata('jid', '1203...@newsletter');       // 'jid' or 'invite'
await sock.newsletterFollow(jid);
await sock.newsletterUnfollow(jid);
await sock.newsletterMute(jid);
await sock.newsletterUnmute(jid);
await sock.newsletterUpdateName(jid, 'New name');
await sock.newsletterUpdateDescription(jid, 'New description');
await sock.newsletterUpdatePicture(jid, buffer);
await sock.newsletterRemovePicture(jid);
await sock.newsletterReactMessage(jid, serverId, '👍');
await sock.newsletterMarkViewed(jid, [serverId]);
await sock.newsletterSubscribers(jid);                            // subscriber count
await sock.newsletterAdminCount(jid);
await sock.newsletterChangeOwner(jid, newOwnerJid);
await sock.newsletterDemote(jid, userJid);
await sock.newsletterDelete(jid);
await sock.newsletterFetchMessages(jid, 20);                      // recent channel messages
```

### All followed channels

```js
const followed = await sock.newsletterListSubscribed();
for (const ch of followed) {
  console.log(ch.id, ch.thread_metadata?.name?.text, ch.viewer_metadata?.role);
}
```

Metadata uses full thread variables, with `view_role: 'GUEST'`, images, pinned messages,
reaction codes and verification, and decodes the Argo wire format — see
[argo.md](#argo-mex-newsletter-decoding).

### Channel events

```js
sock.ev.on('newsletter-participants.update', u => console.log(u.action, u.user)); // promote|demote|join|leave
sock.ev.on('newsletter-settings.update', u => console.log(u.update));
sock.ev.on('newsletter-state.update', u => console.log(u.state));
sock.ev.on('newsletter.update', u => console.log(u.operation, u.update));        // owner/meta/block/…
sock.ev.on('newsletter.reaction', r => console.log(r));
sock.ev.on('newsletter.status', s => console.log(s.text));                        // channel text statuses
```

Channel media uploads request server-side thumbnails and transcodes automatically;
the result exposes `thumbnailDirectPath` / `thumbnailSha256`.

### Document history

> *Created 19:10 Thursday Dec 2026 — wiki-style docs folder.*
> *Edited 19:44 Thursday Dec 2026 — Argo reference moved to argo.md.*
> *Edited 19:50 Thursday Dec 2026 — reworded the metadata paragraph.*

## Status / Stories

### Sending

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

### Receiving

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

## Groups & Communities

```js
await sock.groupCreate('Name', ['1234567890@s.whatsapp.net']);
await sock.groupParticipantsUpdate(groupJid, [jid], 'add');    // add | remove | promote | demote
await sock.groupUpdateSubject(groupJid, 'New name');
await sock.groupUpdateDescription(groupJid, 'New description');
await sock.groupSettingUpdate(groupJid, 'announcement');       // announcement | not_announcement
await sock.groupMetadata(groupJid);
await sock.groupInviteCode(groupJid);
await sock.communityCreate('Name', 'Description');
```

Group events:

```js
sock.ev.on('groups.upsert', groups => console.log('new groups', groups));
sock.ev.on('groups.update', updates => console.log(updates));
sock.ev.on('group-participants.update', u => console.log(u.action, u.participants));
```

See [messages.md](#messages) for sender-key group sends and prekey-refusal tolerance.

## Anti-Ban Toolkit

Nothing here runs on its own. Call `wrapSocket()` or instantiate a class to switch it on.

```js
import { wrapSocket } from '@tristancage/baileys';

wrapSocket(sock, {
  rateLimiter: { maxPerMinute: 8, maxPerHour: 200, maxPerDay: 1500, minDelayMs: 1500, maxDelayMs: 5000 },
  warmup: { dayOneLimit: 20, growthPerDay: 20, maxPerDay: 1500 },
  groupGuard: { limits: { add: { max: 3, windowMs: 600000 } } },
  timelockGuard: {},          // handles 463 reach-out restrictions
  reconnectThrottle: {},      // exponential backoff with jitter
  humanEntropy: { jids: ['1234567890@s.whatsapp.net'] },
});

sock.antiban.rateLimiter.stats();
sock.antiban.unwire();
```

Standalone pieces you can import and use on their own:

- `RateLimiter` — per-minute/hour/day caps with Gaussian-jittered delays
- `WarmUp` — ramp new accounts up over days
- `GroupOperationGuard` + `classifyGroupOpError` — throttle risky group ops
- `TimelockGuard` — backs off on 463 restrictions
- `ReconnectThrottle` — backoff with jitter (see also `ReconnectionSupervisor`
  in [connection.md](#connection))
- `HumanEntropy` — defensible timing jitter

We left these out on purpose — ban-evasion spoofing is out of scope:

### Document history

> *Created 19:39 Thursday Dec 2026 — wiki-style docs folder.*
> *Edited 19:50 Thursday Dec 2026 — retitled the toolkit, rewrote the intro and exclusions.*

## Advanced

### Username API

```js
const jid = await sock.getJidForUsername('alice');            // cached, live fallback
const username = await sock.getUsernameForJid('1234567890@s.whatsapp.net');
const result = await sock.resolveUsername('alice');           // { status, jid?, username? }
await sock.checkUsername('newname');
await sock.getMyUsername();
await sock.setUsername('newname');
await sock.deleteUsername();
await sock.setUsernamePin('1234');
await sock.getUsernameRecommendations();
await sock.findUserByUsername('alice');
await sock.fetchContactUsernames('1234567890@s.whatsapp.net');
```

Username ↔ JID mappings persist in the auth store and auto-populate from incoming
messages, group updates, and lookups.

### Interactive buttons, lists, polls

```js
import {
  sendButtons, sendUrlButtons, sendCopyButtons, sendCallButtons,
  sendList, sendInteractiveList, sendPoll, sendFooterOnly, sendInteractive,
  getButtonReplyId, getListReplyId,
  quickReply, ctaUrl, ctaCopy, ctaCall, singleSelectButton
} from '@tristancage/baileys';

await sendButtons(sock, jid, {
  text: 'Pick one:', footer: 'Tap a button',
  buttons: [{ id: 'yes', displayText: 'Yes ✅' }, { id: 'no', displayText: 'No ❌' }],
});
await sendPoll(sock, jid, { name: 'Best color?', options: ['Red', 'Blue'], selectableOptionsCount: 1 });

// replies
const buttonId = getButtonReplyId(msg.message);
const rowId = getListReplyId(msg.message);
```

`ai` defaults to `false` on all senders.

Buttons and lists carry a `<biz>` node so phone apps render them. The flow name is
derived from your first button, and lists plus legacy button messages are sent as
from a hosted business, which is the form regular WhatsApp on Android and iOS
renders. Recipients see a "secure service from Meta" notice on those. Native flow
buttons keep the plain node and show no notice.

Copy-code buttons (`cta_copy`) need the generic `mixed` hosted shape: the server
rejects the per-type flow name with error 405 and the message never arrives.
With the mixed hosted node the message is delivered everywhere and the button
renders on WhatsApp Web. Phone apps show the text without the button, so include
the code itself in the message body for phone users:

### WhatsApp Flows

```js
import { parseWhatsAppFlowResponse, resolveNativeFlowButtons } from '@tristancage/baileys';

await sock.sendWhatsAppFlow(jid, { flowId: 'FLOW_ID', flowToken: 'TOKEN', cta: 'Open form', body: 'Complete the form', footer: 'Bot' });
const flow = parseWhatsAppFlowResponse(msg.message);
```

### Rich messages & layouts

```js
await sock.sendRichResponse(jid, { headerText: '# Report', contentText: '...', footerText: 'Bot' });
// advanced: RichLayout builder, sendRichLayout, richTable/richCode/richImage/richMap/…
```

Primitives: `richMarkdown`, `richCode`, `richTable`, `richImage`, `richInlineImage`,
`richInlineLink`, `richVideo`, `richReel`, `richPost`, `richProduct`, `richSearchResult`,
`richMap`, `richDynamic`, `richWidget`, `richFooterAction`, `richSocialProfile`, `richMenu`.

### A2UI, grids, sticker packs

```js
await sock.sendA2UI(jid, [A2UI.text('root', 'Welcome', { variant: 'h1' })]);
await sock.sendGridImage(jid, ['https://example.com/1.png', 'https://example.com/2.png']);
await sock.sendStickerPack(jid, { name, publisher, stickers: [{ data, emojis }] });
```

### Store, search, presence

```js
import { makeInMemoryStore, searchMessages, MessageSearchManager, PresenceTracker } from '@tristancage/baileys';

const store = makeInMemoryStore({ socket: sock });
store.bind(sock.ev);
searchMessages(store.messages[jid].array, 'invoice', { limit: 10 });

const tracker = new PresenceTracker(sock, ['1234567890@s.whatsapp.net']);
tracker.on('typing', ({ jid }) => console.log(jid, 'typing'));
```

### Spam reporting

```js
await sock.reportSpam(jid);                    // uses cached reporting tags
await sock.reportAndBlockUser(jid, 'spam');    // spam | harassment | impersonation | scam | other
```

### Scheduled messages & chat mods

```js
const s = await sock.sendScheduledMessage(jid, { text: 'Reminder!' }, Math.floor(Date.now() / 1000) + 3600);
await sock.unscheduleMessage(jid, s.key);
await sock.chatModify({ pin: true }, jid);     // pin | archive | clear (+ lastMessages)
```

### Protocol debugging

```js
import { captureEventStream, readAndEmitEventStream, ProtocolDebug } from '@tristancage/baileys';

captureEventStream(sock.ev, './events.jsonl');
const debug = new ProtocolDebug({ protocolDebug: true, protocolDebugDir: './logs/protocol' });
```

### vCard & JID utilities

```js
import { generateVCard, parseVCard, createContactCard, quickContact } from '@tristancage/baileys';
import { parseJid, normalizePhoneToJid, extractPhoneNumber, getRemoteJidFromMessage } from '@tristancage/baileys';
```

### Local message scheduler

A separate in-process queue, different from the server-side scheduling above:

```js
import { createMessageScheduler } from '@tristancage/baileys';

const scheduler = createMessageScheduler((jid, content) => sock.sendMessage(jid, content));
const entry = scheduler.scheduleDelay(jid, { text: 'Later' }, 60_000);
scheduler.cancel(entry.id);
```

### Modern message builders

Friendly-key builders normalized into protobuf fields (`prepareModernMessageContent`):

- Questions, replies, responses; status quotes, mentions, sticker interactions, notifications
- Comments, event invites, scheduled call create/edit, poll add-option
- Newsletter admin/follower invites, status attributions, message associations

### Extras

- Payments: `money`, `buildSplitPayment`, `buildPaymentReminder` (+ readers)
- Sticker annotations: location/channel/link/music/message stickers, `normalizeStickers`
- Music messages: `buildMusicMessage`, `isMusicHostAllowed`

### USync & media host

```js
import { USyncFeatureProtocol } from '@tristancage/baileys';   // encrypt*, voip, multi_agent, bot_eligible
const host = await sock.getMediaHost();                        // live host from media_conn
```

### Core notes

- LID-aware addressing throughout (sender-key delivery, device fanout, blocklist);
  PN↔LID pairs persist in the auth store (`lid-mapping.update` events)
- App-state sync with fetch retry/backoff and fatal-error classification
- `fetchNewChatMessageCap()` — new-chat quota/usage via MEX
- 463 reach-out timelocks surface on `connection.update` as `reachoutTimeLock`
- Profile-picture tctoken recovery, `WIN_HYBRID` platform support

### Document history

> *Created 19:39 Thursday Dec 2026 — wiki-style docs folder.*
> *Edited 19:44 Thursday Dec 2026 — merged scheduler, builders, extras, USync, core notes from POST-6.7.10-CHANGES.md (removed).*
> *Edited 19:50 Thursday Dec 2026 — reworded the scheduler intro.*
> *Edited 21:30 Thursday Dec 2026 — noted button rendering on phone apps.*
> *Edited 21:10 Thursday Dec 2026 — noted the copy-code server rejection.*
> *Edited 21:25 Thursday Dec 2026 — copy buttons use the mixed hosted shape.*

## Argo / MEX newsletter decoding

Some MEX queries answer with binary **Argo** (`<result format="argo">`) instead of
JSON — notably `newsletterMetadata` in both invite and JID shapes, `FOLLOW`, `UNFOLLOW`,
and the subscribed-list query. Plain `JSON.parse` throws on these payloads.

`executeWMexQuery` branches on the `format` attribute, so every MEX query is covered;
the JSON path is unchanged. Malformed Argo throws a descriptive `Boom` with a base64
preview instead of a raw `SyntaxError`.

### Query IDs and variables

Verified against the live `web.whatsapp.com` bundle (and independently confirmed by
`wacore`):

- `WAWebMexFetchNewsletterJobQuery` → `params.id = "27456920720571478"`
  (`QueryIds.METADATA`); `UPDATE_METADATA` is `24250201037901610`
- Subscribed list → `params.id = "25399611239711790"` (`QueryIds.SUBSCRIBED`)
- Variables include `fetch_creation_time`, `fetch_full_image`, `fetch_pinned_messages`,
  `fetch_status_metadata`, `fetch_viewer_metadata`, `fetch_wamo_sub`, and
  `input` carrying `key`, `type` (`JID`/`INVITE`) and `view_role` (`GUEST`).
  The server rejects the request as `400 Bad Request` when they are missing.

Official Baileys still uses the old mobile-generation ID and has no Argo handling.

### Wire format

The header `0x04` decodes to bitset `2`, which means SelfDescribing, but the Core is
**not** a `DESC` value: WhatsApp writes it against the query's wire schema. A DESC parse reads
the first `00` as `false` and stops immediately.

A metadata payload splits into scalar blocks (IDs, state/type/verification enums,
the big `String` block with times/text/paths/invite/counts, reaction-code enums)
plus a Core that must be walked field by field against the
`WAWebMexFetchNewsletterJobQuery` schema (newsletter, join/leave, update/create).
`lib/Utils/argo.js` assigns blocks lazily in schema-encounter order with bounds
checks and descriptive errors. Error responses are bare records (`message`,
`location`, `path`, `extensions`) — never nullable-wrapped.

Numeric-ish leaves (`creation_time`, `update_time`, `subscribers_count`, picture
`id`) arrive as strings. Invite lookups carry `viewer_metadata: null`; JID lookups
add picture, viewer role, and the user-settings list, which lives in its own
string pool block.

### Verification

`test/argo-metadata.test.mjs` hard-codes a real captured Argo fixture plus
JSON-path regression, malformed-payload errors, and a genuine SelfDescribing
payload. Run:

```
yarn node --test test/argo-metadata.test.mjs
```

### Document history

> *Created 19:55 Thursday Dec 2026 — distilled from ARGO-MEX-NOTE.md (removed).*
> *Edited 19:50 Thursday Dec 2026 — reworded the wire-format intro.*

## Changelog

### Changes after v6.8.6

> **Release notes:** this document tracks everything added after v6.8.6, starting with v6.8.7.

---

#### 1. Buttons and lists render on phone apps (`interactive-biz.js`)

Regular WhatsApp on Android and iOS was dropping buttons and lists that
Web and Business apps showed fine. The cause was the `<biz>` stanza node:

- The native flow name is now derived from the first button
  (`quick_reply`, `cta_url`, `cta_call`, `cta_copy`, and the rest of the
  WA Web mapping) instead of always sending `mixed`. Receivers ignore
  buttons whose flow name does not match.
- Lists and legacy button messages are sent as from a hosted business
  (`actual_actors`, `host_storage`, `privacy_mode_ts`, plus a third-party
  `quality_control` child), the form phone apps render. Recipients see a
  "secure service from Meta" notice on those two kinds only.
- Native flow buttons keep the plain node and show no notice.
- The core relay adds the node automatically for `buttonsMessage`,
  `listMessage` and interactive sends, unless the caller already supplied
  one (the Buttons, A2UI and grid helpers supply their own).

#### 2. Copy-code buttons (`cta_copy`)

- Copy buttons now use the generic `mixed` hosted shape (hosted biz attrs,
  `quality_control`, native flow `mixed` v9, text header, empty
  `messageParamsJson`). The per-type flow name is rejected by the server
  with error 405 and the message never arrives.
- With the mixed shape the message is delivered everywhere and the button
  renders on WhatsApp Web. Phone apps show the text without the button for
  linked-device senders, so include the code itself in the message body.

#### 3. Chat themes and wallpapers

- `sock.setChatTheme(jid, themeIdOrSetting)` applies a built-in color scheme.
- `sock.setChatThemeColor(jid, { colorLight, colorDark, backgroundLightArgb, backgroundDarkArgb, isDoodleEnabled })`
  sets a solid background color (hex strings are converted to ARGB numbers).
- `sock.setChatWallpaper(jid, image, { dimLevel })` uploads an image buffer or
  `{ url }` as encrypted `chat-wallpaper-image` media and applies it.
- `sock.clearChatTheme(jid)` removes the custom theme.
- All four send a `CHAT_THEME_SETTING` protocol message. Groups need admin rights.

#### 4. Retry budget per message

- Batched retry receipts now charge the resend budget once per message id up
  front. One exhausted id no longer blocks resends of the others in the batch.

#### 5. View-once recovery helper

- `handleViewOnce(sock, { onViewOnce, onError })` watches incoming messages,
  downloads view-once media, and recovers it from the sender's own keyed copy
  when WhatsApp withholds the keys. Sender copies are cached for 24 hours and
  stay downloadable via `getSenderCopy` / `downloadSenderCopy`.
- `getViewOnceMedia(content)` and `downloadViewOnceMessage(sock, message)`
  are exported for one-off use.

#### 6. Poll and presence fixes

- Polls of type V5 and V6 are classified correctly everywhere (stanza type,
  vote aggregation), matching the current WhatsApp poll versions.
- Presence name updates only send when a name actually arrived, so routine
  credential updates no longer flip you to available with a bare presence.

#### 7. Tests

- Interactive biz tests (7): flow name derivation, biz shapes, hosted node,
  sendButtons/sendList/sendCopyButtons stanza capture, core relay wiring,
  copy-code mixed shape.
- Feature tests (7): theme builders and ARGB conversion, view-once direct
  delivery, sender-copy recovery, expiry errors, retry budget wiring.
- Poll and presence tests (3): V5/V6 classification and vote aggregation,
  presence name guard.
- Full suite: 72/72 green.

#### Document history

> *Created 21:30 Thursday Dec 2026 — button rendering fix.*
> *Edited 21:40 Thursday Dec 2026 — added themes, retry budget, view-once recovery, poll and presence fixes.*

### Changes after v6.8.5

> **Release notes:** this document tracks everything added after v6.8.5. **v6.8.6** is the
> release containing these changes.

---

#### 1. Sound sticker sending, hardened (`0449127`)

- Sticker sound now validates before upload: Ogg Opus or MP4/M4A only, at most
  1 MB and 30 seconds, detected from the clip bytes in `lib/Utils/sticker-sound.js`.
- New `sound` option works exactly like `stickerAudio`:
  `{ sticker, sound: clip }`.
- Sound cannot ride to channels, statuses or bots — the send fails fast with a
  clear error instead of silently dropping the clip.
- Quoted sound stickers lose their sound in the quote, and forwards to a
  destination that cannot carry sound lose it too, matching WA Web.
- `seconds` on the nested clip is always set from the measured duration.

#### 2. Animated sticker detection

- Stickers now get `isAnimated` detected from the WebP header automatically
  (RIFF/WEBP/VP8X animation bit), from a buffer or a file, instead of relying
  on the caller to pass it.

#### 3. Send-path fixes

- The outgoing `mediatype` attribute now unwraps containers (ephemeral,
  view-once, document-with-caption, spoiler and friends) recursively with a
  depth guard, and covers albums, stickers packs, music and more.
- Quoting a message from the same chat no longer sets `contextInfo.remoteJid`
  (device suffixes and LID/PN aliases no longer break the quote on mobile).
- Group participant updates now include `phoneNumber` when the server sends it,
  which matters in LID groups.
- Channel creation no longer crashes when the new channel has no picture,
  and the duplicate create-response type is merged with nullable fields.

#### 4. Channel media upload

- Server thumbnail generation is now requested only for channel images and
  videos, matching WA Web. Transcode stays for video, gif and PTV.

#### 5. Web client version

- Bumped to `[2, 3000, 1057620564]`.

#### 6. Tests

- New `test/fork-6.8.6.test.mjs` (9 tests): version pin, sound validation,
  carry restrictions, `sound` alias, animated header detection, enc mediatype
  unwrapping, quoted chat handling, channel create guards, group phone numbers.
- Full suite: 55/55 green.

#### Document history

> *Created 21:20 Thursday Dec 2026 — v6.8.6 release notes.*

### Changes after v6.8.4

> **Release notes:** this document tracks everything added after v6.8.4. **v6.8.5** is the
> release containing these changes.

---

#### 1. Sound stickers (`127d27a`)

Stickers with an audio clip that plays on tap (rolling out on WhatsApp since
November 2026), now supported for sending and receiving:

- `normalizeMessageContent` unwraps the `audioStickerMessage` (field 134) envelope,
  so incoming sound stickers decode as normal stickers instead of empty messages.
- `prepareWAMessageMedia` accepts `stickerAudio`: the clip uploads through the normal
  audio path as `audio/ogg; codecs=opus` and attaches as `stickerMessage.audioMessage`
  (field 26).
- The send path wraps the result in the 134 envelope clients expect;
  `getMediaType` classifies it as `sticker`.
- New `extractStickerAudio` helper plus a download path for the nested clip.
- Live-tested against production: sticker delivered with playable audio.

#### 2. Tests

- New `test/sound-sticker.test.mjs` (5 tests): envelope proto round-trip and unwrap,
  real-message detection, prep attach, send-path envelope wrap, plain-sticker
  regression.
- Full suite: 46/46 green (18 argo + 12 ported + 11 new + 5 sound).

#### Document history

> *Created 21:00 Thursday Dec 2026 — v6.8.5 release notes.*

### Changes after v6.8.3

> **Release notes:** this document tracks everything added after v6.8.3. **v6.8.4** is the
> release containing these changes.

---

#### 1. Doc-audit fixes (`88ccc7f`)

- **Authenticated edit decryption is now live**: `decryptSecretPayload`
  (`lib/Utils/process-message.js`) delegates `MESSAGE_EDIT` payloads to
  `decryptMessageEdit` (`lib/Utils/decrypt-message-edit.js`), gaining its input
  validation. Other secret types keep the generic path, and the sender-combination
  loop is unchanged.
- **Mex operations are typed**: new `NewsletterUpdateOperation` union in
  `lib/Types/Newsletter.d.ts` (all 13 operation strings), used by
  `newsletter.update` in `lib/Types/Events.d.ts`. No runtime change.
- **Tests**: new test 11 proves a `MESSAGE_EDIT` blob decrypts through the real
  `decryptSecretEncryptedMessage` path.

#### 2. Tests

- Full suite: 41/41 green (18 argo + 12 ported + 11 new).

#### Document history

> *Created 20:05 Thursday Dec 2026 — v6.8.4 release notes.*

### Changes after v6.8.2

> **Version policy:** this document tracks everything added after v6.8.2. **v6.8.3** is the
> release containing these changes; npm stays on its own publish cycle.

---

#### 1. Status stanzas are now messages (`c881c98`, `7898bd0`)

WhatsApp delivers contacts' status updates as top-level `<status>` stanzas. They are now
decrypted and surfaced instead of acked-and-dropped:

- `handleStatus` (`lib/Socket/messages-recv.js`): ignore-list check → `enc` check →
  `decryptMessageNode` (LID-aware session) → `cleanMessage` (3-arg) → `upsertMessage`
  (`offline ? 'append' : 'notify'`) → `sendMessageAck` in every path, including catch.
- Group stanzas (`isJidGroup(from)`): content check, wrap in `groupStatusMessageV2` when
  missing, `sendRetryRequest` on `CIPHERTEXT` instead of silent decode failure.
- Channel (`@newsletter`) stanzas keep flowing to `decodeChannelStatus` → `newsletter.status`.
- Removed the old drop path and the now-dead `isNewsletterStatus` branch + type flag.
- Downstream shape: statuses arrive on the normal `messages.upsert` stream with
  `remoteJid = 'status@broadcast'` — existing `status@broadcast` filters keep working.
- Matches official #2958 (v7.0.1) direction; differs deliberately: no delivery receipts
  are sent to the status poster (ack only).

---

#### 2. Ported fork updates (`c5c9c26`)

##### Newsletter media upload (`lib/Utils/messages-media.js`)
- `getWANewsletterUploadToServer` appends `server_thumb_gen=1` for all newsletter media
  and `server_transcode=1` for `video`/`gif`/`ptv`; captures `thumbnailDirectPath` /
  `thumbnailSha256` from `thumbnail_info` in the upload response.
- New `shouldIncludeServerTranscode(mediaType)` helper. Thanks to itsliaaa/baileys.

##### WA Web version (`lib/Defaults/index.js`, `lib/Utils/generics.js`)
- Bumped to `[2, 3000, 1057002372]`, ahead of official `1056491763`. Thanks to Maelvyr/Baileys.

##### Prekey-refusal resilience (`lib/Utils/assert-sessions.js`, `lib/Socket/messages-send.js`)
- `isRefusedPrekeyFetch` (404/406 Booms only), `assertSessionsSkippingRefused`
  (budgeted bisection isolating refused devices), `removeRefusedRecipients`.
- Wired into the group sender-key path and the 1:1/participant path: dead devices are
  excluded instead of failing the whole send. 429s/5xx still throw. Thanks to Maelvyr `d68b05a`.

##### Authenticated edit decryption (`lib/Utils/decrypt-message-edit.js`, `lib/Utils/decode-wa-message.js`)
- `isEncryptedMessageEdit` / `decryptMessageEdit`, using HKDF-bound `MESSAGE_EDIT`.
- `deviceSentMessage` context-merge fix, keeping the outer `messageContextInfo`.
- No `isRealMessage` change needed: ours already excludes all `secretEncryptedMessage`.
  Thanks to gabrielMalonso `ff7c593`.

##### Receipt timestamps (`lib/Socket/messages-recv.js`)
- Direct receipts emit `messages.update` with `{ status }` only, plus a separate
  `message-receipt.update` carrying `receiptTimestamp` / `readTimestamp` / `playedTimestamp`.
  Receipt time no longer masquerades as `messageTimestamp`. Thanks to gabrielMalonso `f5cd20f`, receipt half.

##### LID mapping (`lib/Signal/lid-mapping.js`)
- `_getLIDsForPNsImpl` rewritten to official form: single batched key-store read,
  `continue` instead of aborting the batch on one bad entry, `null` when empty.
  Fixes a bug where one bad entry nulled the whole batch.

##### Mex notifications (`lib/Socket/messages-recv.js`, `lib/Types/Events.d.ts`)
- New cases: `AdminDemote`, `Join`/`Leave`, `StateChange` (new `newsletter-state.update`
  event), plus `OwnerUpdate`, `AdminMetadataUpdate`, `AdminInviteRevoke`,
  `WamoSubStatusChange`, `BlockUser`, `PaidPartnership`, `Milestone`,
  `UserSettingChange`, `ResponseStateUpdate` routed to a new generic `newsletter.update`
  event. All declared in `Events.d.ts`. Matches the official master switch.

##### Connection health utilities (`lib/Utils/connection-resilience.js`, `lib/Utils/session-health.js`)
- `evaluateDisconnect` (fatal-vs-retryable decision table), `calculateReconnectBackoff`,
  `ReconnectionSupervisor`, `SessionHealthTracker` (HEALTHY/DEGRADED/UNHEALTHY + score).
  Exported and optional — not wired into the socket lifecycle yet, so nothing changes
  unless you use them. Thanks to mfsavana-baileys.

##### View-once send correctness (`lib/Utils/messages.js`, `lib/Socket/messages-send.js`, `lib/Utils/decode-wa-message.js`)
- `isViewOnceMessage` (ephemeral-aware, media-only wrappers); outbound stanzas tagged
  `<meta view_once="true"/>`; `getMediaType` recurses through view-once wrappers;
  `key.isViewOnce` set when inner image/video/audio carries `viewOnce`.
  Thanks to KING-DAVIDX `77bc3e4`. Album support was already present, so nothing was taken.

---

#### 3. Tests

- `test/ported-updates.test.mjs` (12 tests): version pin, refusal classifier, bisection
  isolation, non-refusal rethrow, recipient filtering, edit round-trip + input validation,
  disconnect classification, backoff bounds, health tracker, view-once detection.
- Full suite: 41/41 green (18 argo + 12 ported + 11 new).

#### Document history

> *Created 19:32 Thursday Dec 2026 — v6.8.3 release notes.*
> *Edited 19:50 Thursday Dec 2026 — reworded the health note, rewrote source credits as thanks.*

## Disclaimer

This project is not affiliated with WhatsApp or Meta. Use at your own discretion and in
compliance with WhatsApp's Terms of Service.
