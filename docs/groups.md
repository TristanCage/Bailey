# Groups & Communities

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

See [messages.md](messages.md) for sender-key group sends and prekey-refusal tolerance.
