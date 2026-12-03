# Channels (Newsletters)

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

## All followed channels

```js
const followed = await sock.newsletterListSubscribed();
for (const ch of followed) {
  console.log(ch.id, ch.thread_metadata?.name?.text, ch.viewer_metadata?.role);
}
```

Metadata uses full thread variables, with `view_role: 'GUEST'`, images, pinned messages,
reaction codes and verification, and decodes the Argo wire format — see
[argo.md](argo.md).

## Channel events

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

## Document history

> *Created 19:10 Thursday Dec 2026 — wiki-style docs folder.*
> *Edited 19:44 Thursday Dec 2026 — Argo reference moved to argo.md.*
> *Edited 19:50 Thursday Dec 2026 — reworded the metadata paragraph.*
