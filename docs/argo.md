# Argo / MEX newsletter decoding

Some MEX queries answer with binary **Argo** (`<result format="argo">`) instead of
JSON — notably `newsletterMetadata` in both invite and JID shapes, `FOLLOW`, `UNFOLLOW`,
and the subscribed-list query. Plain `JSON.parse` throws on these payloads.

`executeWMexQuery` branches on the `format` attribute, so every MEX query is covered;
the JSON path is unchanged. Malformed Argo throws a descriptive `Boom` with a base64
preview instead of a raw `SyntaxError`.

## Query IDs and variables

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

## Wire format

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

## Verification

`test/argo-metadata.test.mjs` hard-codes a real captured Argo fixture plus
JSON-path regression, malformed-payload errors, and a genuine SelfDescribing
payload. Run:

```
yarn node --test test/argo-metadata.test.mjs
```

## Document history

> *Created 19:55 Thursday Dec 2026 — distilled from ARGO-MEX-NOTE.md (removed).*
> *Edited 19:50 Thursday Dec 2026 — reworded the wire-format intro.*
