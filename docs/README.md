# Documentation

Full user docs for `@tristancage/baileys`. Start here, then open a topic page:

## Get started

- [installation.md](installation.md) — install from GitHub tag or npm, Node 20+, optional peers
- [quickstart.md](quickstart.md) — connect and send your first message in minutes
- [authentication.md](authentication.md) — QR, pairing code, session backends, persistence

## Core

- [connection.md](connection.md) — lifecycle, disconnect reasons, reconnect, health utilities
- [messages.md](messages.md) — send/receive text, media, edits, view-once, receipts, actions
- [events.md](events.md) — every socket event in one table

## Features

- [channels.md](channels.md) — newsletters: follow, list, metadata, react, admin ops
- [status.md](status.md) — send and receive Status updates, group/channel status
- [groups.md](groups.md) — groups, communities, participants, invites
- [anti-ban.md](anti-ban.md) — rate limiting, warmup, guards and human entropy for cautious sending

## Advanced

- [advanced.md](advanced.md) — username API, buttons/Flows, rich messages, A2UI, grids,
  sticker packs, store, search, presence tracker, vCard/JID utils, spam reporting,
  scheduled messages, chat mods, protocol debug

## Notes & history

- [argo.md](argo.md) — how the Argo/MEX newsletter decoder works
- [POST-6.8.2-CHANGES.md](POST-6.8.2-CHANGES.md) — everything added after v6.8.2

## Edit convention

Every change to a docs page gets a stamp on the next line, so readers (and agents)
can tell what is old and what is new:

> *Edited 19:42 Thursday Dec 2026 — what changed, in one line.*

Each page keeps a `## Document history` footer with the full stamp trail (rebuilt
from git history where needed).

## Document history

> *Created 19:39 Thursday Dec 2026 — wiki-style docs folder.*
> *Edited 19:50 Thursday Dec 2026 — reworded the anti-ban index line.*
