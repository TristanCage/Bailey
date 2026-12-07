# Changes after v6.8.4

> **Release notes:** this document tracks everything added after v6.8.4. **v6.8.5** is the
> release containing these changes.

---

## 1. Sound stickers (`127d27a`)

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

## 2. Tests

- New `test/sound-sticker.test.mjs` (5 tests): envelope proto round-trip and unwrap,
  real-message detection, prep attach, send-path envelope wrap, plain-sticker
  regression.
- Full suite: 46/46 green (18 argo + 12 ported + 11 new + 5 sound).

## Document history

> *Created 21:00 Thursday Dec 2026 — v6.8.5 release notes.*
