# Events

Every socket event in one place. Bufferable events are held and flushed together,
as listed in `lib/Utils/event-buffer.js`. The rest emit immediately.

## Document history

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
  (see [messages.md](messages.md)).
- `messages.upsert` also carries Status updates (`status@broadcast`) — see [status.md](status.md).
- `lid-mapping.update` fires when a PN↔LID pair is learned.
- `message-capping.update` / `account-reachout-timelock.update` come from MEX
  notifications; timelock restrictions surface on `connection.update` as `reachoutTimeLock`.
