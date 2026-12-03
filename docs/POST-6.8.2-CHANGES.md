# Changes after v6.8.2

> **Version policy:** this document tracks everything added after v6.8.2. **v6.8.3** is the
> release containing these changes; npm stays on its own publish cycle.

---

## 1. Status stanzas are now messages (`c881c98`, `7898bd0`)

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

## 2. Ported fork updates (`c5c9c26`)

### Newsletter media upload (`lib/Utils/messages-media.js`)
- `getWANewsletterUploadToServer` appends `server_thumb_gen=1` for all newsletter media
  and `server_transcode=1` for `video`/`gif`/`ptv`; captures `thumbnailDirectPath` /
  `thumbnailSha256` from `thumbnail_info` in the upload response.
- New `shouldIncludeServerTranscode(mediaType)` helper. Thanks to itsliaaa/baileys.

### WA Web version (`lib/Defaults/index.js`, `lib/Utils/generics.js`)
- Bumped to `[2, 3000, 1057002372]`, ahead of official `1056491763`. Thanks to Maelvyr/Baileys.

### Prekey-refusal resilience (`lib/Utils/assert-sessions.js`, `lib/Socket/messages-send.js`)
- `isRefusedPrekeyFetch` (404/406 Booms only), `assertSessionsSkippingRefused`
  (budgeted bisection isolating refused devices), `removeRefusedRecipients`.
- Wired into the group sender-key path and the 1:1/participant path: dead devices are
  excluded instead of failing the whole send. 429s/5xx still throw. Thanks to Maelvyr `d68b05a`.

### Authenticated edit decryption (`lib/Utils/decrypt-message-edit.js`, `lib/Utils/decode-wa-message.js`)
- `isEncryptedMessageEdit` / `decryptMessageEdit`, using HKDF-bound `MESSAGE_EDIT`.
- `deviceSentMessage` context-merge fix, keeping the outer `messageContextInfo`.
- No `isRealMessage` change needed: ours already excludes all `secretEncryptedMessage`.
  Thanks to gabrielMalonso `ff7c593`.

### Receipt timestamps (`lib/Socket/messages-recv.js`)
- Direct receipts emit `messages.update` with `{ status }` only, plus a separate
  `message-receipt.update` carrying `receiptTimestamp` / `readTimestamp` / `playedTimestamp`.
  Receipt time no longer masquerades as `messageTimestamp`. Thanks to gabrielMalonso `f5cd20f`, receipt half.

### LID mapping (`lib/Signal/lid-mapping.js`)
- `_getLIDsForPNsImpl` rewritten to official form: single batched key-store read,
  `continue` instead of aborting the batch on one bad entry, `null` when empty.
  Fixes a bug where one bad entry nulled the whole batch.

### Mex notifications (`lib/Socket/messages-recv.js`, `lib/Types/Events.d.ts`)
- New cases: `AdminDemote`, `Join`/`Leave`, `StateChange` (new `newsletter-state.update`
  event), plus `OwnerUpdate`, `AdminMetadataUpdate`, `AdminInviteRevoke`,
  `WamoSubStatusChange`, `BlockUser`, `PaidPartnership`, `Milestone`,
  `UserSettingChange`, `ResponseStateUpdate` routed to a new generic `newsletter.update`
  event. All declared in `Events.d.ts`. Matches the official master switch.

### Connection health utilities (`lib/Utils/connection-resilience.js`, `lib/Utils/session-health.js`)
- `evaluateDisconnect` (fatal-vs-retryable decision table), `calculateReconnectBackoff`,
  `ReconnectionSupervisor`, `SessionHealthTracker` (HEALTHY/DEGRADED/UNHEALTHY + score).
  Exported and optional — not wired into the socket lifecycle yet, so nothing changes
  unless you use them. Thanks to mfsavana-baileys.

### View-once send correctness (`lib/Utils/messages.js`, `lib/Socket/messages-send.js`, `lib/Utils/decode-wa-message.js`)
- `isViewOnceMessage` (ephemeral-aware, media-only wrappers); outbound stanzas tagged
  `<meta view_once="true"/>`; `getMediaType` recurses through view-once wrappers;
  `key.isViewOnce` set when inner image/video/audio carries `viewOnce`.
  Thanks to KING-DAVIDX `77bc3e4`. Album support was already present, so nothing was taken.

---

## 3. Tests

- `test/ported-updates.test.mjs` (12 tests): version pin, refusal classifier, bisection
  isolation, non-refusal rethrow, recipient filtering, edit round-trip + input validation,
  disconnect classification, backoff bounds, health tracker, view-once detection.
- Full suite: 30/30 green (`test/argo-metadata.test.mjs` unchanged).

## Document history

> *Created 19:32 Thursday Dec 2026 — v6.8.3 release notes.*
> *Edited 19:50 Thursday Dec 2026 — reworded the health note, rewrote source credits as thanks.*
