# Advanced

## Username API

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

## Interactive buttons, lists, polls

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

## WhatsApp Flows

```js
import { parseWhatsAppFlowResponse, resolveNativeFlowButtons } from '@tristancage/baileys';

await sock.sendWhatsAppFlow(jid, { flowId: 'FLOW_ID', flowToken: 'TOKEN', cta: 'Open form', body: 'Complete the form', footer: 'Bot' });
const flow = parseWhatsAppFlowResponse(msg.message);
```

## Rich messages & layouts

```js
await sock.sendRichResponse(jid, { headerText: '# Report', contentText: '...', footerText: 'Bot' });
// advanced: RichLayout builder, sendRichLayout, richTable/richCode/richImage/richMap/…
```

Primitives: `richMarkdown`, `richCode`, `richTable`, `richImage`, `richInlineImage`,
`richInlineLink`, `richVideo`, `richReel`, `richPost`, `richProduct`, `richSearchResult`,
`richMap`, `richDynamic`, `richWidget`, `richFooterAction`, `richSocialProfile`, `richMenu`.

## A2UI, grids, sticker packs

```js
await sock.sendA2UI(jid, [A2UI.text('root', 'Welcome', { variant: 'h1' })]);
await sock.sendGridImage(jid, ['https://example.com/1.png', 'https://example.com/2.png']);
await sock.sendStickerPack(jid, { name, publisher, stickers: [{ data, emojis }] });
```

## Store, search, presence

```js
import { makeInMemoryStore, searchMessages, MessageSearchManager, PresenceTracker } from '@tristancage/baileys';

const store = makeInMemoryStore({ socket: sock });
store.bind(sock.ev);
searchMessages(store.messages[jid].array, 'invoice', { limit: 10 });

const tracker = new PresenceTracker(sock, ['1234567890@s.whatsapp.net']);
tracker.on('typing', ({ jid }) => console.log(jid, 'typing'));
```

## Spam reporting

```js
await sock.reportSpam(jid);                    // uses cached reporting tags
await sock.reportAndBlockUser(jid, 'spam');    // spam | harassment | impersonation | scam | other
```

## Scheduled messages & chat mods

```js
const s = await sock.sendScheduledMessage(jid, { text: 'Reminder!' }, Math.floor(Date.now() / 1000) + 3600);
await sock.unscheduleMessage(jid, s.key);
await sock.chatModify({ pin: true }, jid);     // pin | archive | clear (+ lastMessages)
```

## Protocol debugging

```js
import { captureEventStream, readAndEmitEventStream, ProtocolDebug } from '@tristancage/baileys';

captureEventStream(sock.ev, './events.jsonl');
const debug = new ProtocolDebug({ protocolDebug: true, protocolDebugDir: './logs/protocol' });
```

## vCard & JID utilities

```js
import { generateVCard, parseVCard, createContactCard, quickContact } from '@tristancage/baileys';
import { parseJid, normalizePhoneToJid, extractPhoneNumber, getRemoteJidFromMessage } from '@tristancage/baileys';
```

## Local message scheduler

A separate in-process queue, different from the server-side scheduling above:

```js
import { createMessageScheduler } from '@tristancage/baileys';

const scheduler = createMessageScheduler((jid, content) => sock.sendMessage(jid, content));
const entry = scheduler.scheduleDelay(jid, { text: 'Later' }, 60_000);
scheduler.cancel(entry.id);
```

## Modern message builders

Friendly-key builders normalized into protobuf fields (`prepareModernMessageContent`):

- Questions, replies, responses; status quotes, mentions, sticker interactions, notifications
- Comments, event invites, scheduled call create/edit, poll add-option
- Newsletter admin/follower invites, status attributions, message associations

## Extras

- Payments: `money`, `buildSplitPayment`, `buildPaymentReminder` (+ readers)
- Sticker annotations: location/channel/link/music/message stickers, `normalizeStickers`
- Music messages: `buildMusicMessage`, `isMusicHostAllowed`

## USync & media host

```js
import { USyncFeatureProtocol } from '@tristancage/baileys';   // encrypt*, voip, multi_agent, bot_eligible
const host = await sock.getMediaHost();                        // live host from media_conn
```

## Core notes

- LID-aware addressing throughout (sender-key delivery, device fanout, blocklist);
  PN↔LID pairs persist in the auth store (`lid-mapping.update` events)
- App-state sync with fetch retry/backoff and fatal-error classification
- `fetchNewChatMessageCap()` — new-chat quota/usage via MEX
- 463 reach-out timelocks surface on `connection.update` as `reachoutTimeLock`
- Profile-picture tctoken recovery, `WIN_HYBRID` platform support

## Document history

> *Created 19:39 Thursday Dec 2026 — wiki-style docs folder.*
> *Edited 19:44 Thursday Dec 2026 — merged scheduler, builders, extras, USync, core notes from POST-6.7.10-CHANGES.md (removed).*
> *Edited 19:50 Thursday Dec 2026 — reworded the scheduler intro.*
