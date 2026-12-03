# Changes after v6.8.3

> **Release notes:** this document tracks everything added after v6.8.3. **v6.8.4** is the
> release containing these changes.

---

## 1. Doc-audit fixes (`88ccc7f`)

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

## 2. Tests

- Full suite: 41/41 green (18 argo + 12 ported + 11 new).

## Document history

> *Created 20:05 Thursday Dec 2026 — v6.8.4 release notes.*
