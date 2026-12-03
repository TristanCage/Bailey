import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildNewsletterUploadUrl, shouldIncludeServerTranscode } from '../lib/Utils/messages-media.js';
import { isViewOnceMessage, prepareGroupStatusMessage, receiptTimestampField } from '../lib/Utils/messages.js';
import { assertSessionsSkippingRefused } from '../lib/Utils/assert-sessions.js';
import { decryptMessageEdit, isEncryptedMessageEdit } from '../lib/Utils/decrypt-message-edit.js';
import { ReconnectionSupervisor } from '../lib/Utils/connection-resilience.js';
import { SessionHealthTracker } from '../lib/Utils/session-health.js';
import { LIDMappingStore } from '../lib/Signal/lid-mapping.js';
import { version as defaultsVersion } from '../lib/Defaults/index.js';
import { proto } from '../WAProto/index.js';
import { aesEncryptGCM, hmacSign } from '../lib/Utils/crypto.js';
const libDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'lib');

test('01 newsletter upload URL carries thumb and transcode params', () => {
    const video = buildNewsletterUploadUrl('mmg.whatsapp.net', 'video', 'ABCD', 'AUTH');
    assert.ok(video.includes('server_thumb_gen=1'));
    assert.ok(video.includes('server_transcode=1'));
    assert.ok(video.startsWith('https://mmg.whatsapp.net/'));
    const image = buildNewsletterUploadUrl('mmg.whatsapp.net', 'image', 'ABCD', 'AUTH');
    assert.ok(image.includes('server_thumb_gen=1'));
    assert.ok(!image.includes('server_transcode'));
    assert.equal(shouldIncludeServerTranscode('gif'), true);
    assert.equal(shouldIncludeServerTranscode('ptv'), true);
    assert.equal(shouldIncludeServerTranscode('audio'), false);
    assert.equal(shouldIncludeServerTranscode('document'), false);
});

test('02 WA version matches the ported bump', () => {
    assert.deepEqual(defaultsVersion, [2, 3000, 1057002372]);
});

test('03 prekey helper passes empty recipient lists through', async () => {
    let called = false;
    const refused = await assertSessionsSkippingRefused(async () => {
        called = true;
        return true;
    }, [], { warn: () => {} });
    assert.deepEqual(refused, []);
    assert.equal(called, false);
});

test('04 edit helpers detect MESSAGE_EDIT blobs and reject bad input', () => {
    assert.equal(isEncryptedMessageEdit({ secretEncryptedMessage: { secretEncType: proto.Message.SecretEncryptedMessage.SecretEncType.MESSAGE_EDIT } }), true);
    assert.equal(isEncryptedMessageEdit({ conversation: 'plain' }), false);
    assert.throws(() => decryptMessageEdit({ encPayload: Buffer.alloc(4) }, { originalSenderJid: 'a', originalMsgId: 'b', editorJid: 'c', messageSecret: Buffer.alloc(32) }), /IV length/);
});

test('05 receipt timestamp field maps each ack type', () => {
    assert.equal(receiptTimestampField(proto.WebMessageInfo.Status.DELIVERY_ACK), 'receiptTimestamp');
    assert.equal(receiptTimestampField(proto.WebMessageInfo.Status.READ), 'readTimestamp');
    assert.equal(receiptTimestampField(proto.WebMessageInfo.Status.PLAYED), 'playedTimestamp');
    assert.equal(receiptTimestampField(proto.WebMessageInfo.Status.SERVER_ACK), undefined);
});

test('06 one missing PN does not null the LID batch', async () => {
    const noop = () => {};
    const fakeKeys = {
        get: async () => ({}),
        set: async () => {},
        transaction: async (fn) => {
            await fn();
        }
    };
    const store = new LIDMappingStore(fakeKeys, { trace: noop, debug: noop, info: noop, warn: noop, error: noop, child: () => ({}) }, undefined);
    await store.storeLIDPNMappings([{ lid: '100@lid', pn: '200@s.whatsapp.net' }]);
    const pairs = await store._getLIDsForPNsImpl(['200@s.whatsapp.net', '999@s.whatsapp.net']);
    assert.ok(Array.isArray(pairs), 'expected an array, not null');
    assert.equal(pairs.length, 1);
    assert.equal(pairs[0].lid, '100@lid');
});

test('07 group status prep retries, skips, or wraps', () => {
    const retry = prepareGroupStatusMessage({ message: {}, messageStubType: proto.WebMessageInfo.StubType.CIPHERTEXT });
    assert.equal(retry, 'retry');
    const skip = prepareGroupStatusMessage({ message: {}, messageStubType: proto.WebMessageInfo.StubType.SENDER });
    assert.equal(skip, 'skip');
    const msg = { message: { conversation: 'hello' } };
    assert.equal(prepareGroupStatusMessage(msg), 'upsert');
    assert.deepEqual(Object.keys(msg.message), ['groupStatusMessageV2']);
    const already = { message: { groupStatusMessageV2: { message: 'x' } } };
    assert.equal(prepareGroupStatusMessage(already), 'upsert');
    assert.deepEqual(already.message, { groupStatusMessageV2: { message: 'x' } });
});

test('08 mex handler covers the new newsletter operations', () => {
    const source = readFileSync(join(libDir, 'Socket', 'messages-recv.js'), 'utf8');
    for (const op of ['NotificationNewsletterAdminDemote', 'NotificationNewsletterJoin', 'NotificationNewsletterLeave', 'NotificationNewsletterStateChange', 'NotificationNewsletterOwnerUpdate', 'NotificationNewsletterBlockUser', 'NewsletterResponseStateUpdate']) {
        assert.ok(source.includes(`case '${op}':`), `missing case ${op}`);
    }
    assert.ok(source.includes(`ev.emit('newsletter-state.update'`));
    assert.ok(source.includes(`ev.emit('newsletter.update'`));
});

test('09 supervisor reconnects on reset but not on logout', async () => {
    const supervisor = new ReconnectionSupervisor({ maxRetries: 3 });
    const loggedOut = supervisor.handleDisconnect(new Error('logged out'), () => {});
    assert.equal(loggedOut.scheduled, false);
    assert.equal(loggedOut.decision.shouldReconnect, false);
    const reset = new Error('socket hang up');
    reset.code = 'ECONNRESET';
    let ran = false;
    const outcome = supervisor.handleDisconnect(reset, () => {
        ran = true;
    });
    assert.equal(outcome.scheduled, true);
    assert.equal(outcome.decision.shouldReconnect, true);
    supervisor.abort();
    assert.equal(ran, false);
    const tracker = new SessionHealthTracker();
    assert.equal((await tracker.checkHealth()).status, 'UNHEALTHY');
});

test('10 view-once detection covers ptv and ignores bare media', () => {
    assert.equal(isViewOnceMessage({ viewOnceMessageV2: { message: { ptvMessage: {} } } }), true);
    assert.equal(isViewOnceMessage({ videoMessage: {} }), false);
});

test('11 MESSAGE_EDIT decrypts through the live secret-message path', async () => {
    const { decryptSecretEncryptedMessage } = await import('../lib/Utils/process-message.js');
    const messageSecret = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
    const info = Buffer.concat([Buffer.from('M1'), Buffer.from('1@s.whatsapp.net'), Buffer.from('1@s.whatsapp.net'), Buffer.from('Message Edit'), new Uint8Array([1])]);
    const key = hmacSign(info, hmacSign(messageSecret, new Uint8Array(32), 'sha256'), 'sha256');
    const iv = Buffer.alloc(12, 3);
    const encPayload = aesEncryptGCM(proto.Message.encode({ conversation: 'live edit' }).finish(), key, iv, new Uint8Array(0));
    const out = await decryptSecretEncryptedMessage({
        secretEncType: proto.Message.SecretEncryptedMessage.SecretEncType.MESSAGE_EDIT,
        targetMessageKey: { id: 'M1', remoteJid: '1@s.whatsapp.net', fromMe: true },
        encPayload,
        encIv: iv
    }, {
        getMessage: async () => ({ messageContextInfo: { messageSecret } }),
        signalRepository: { lidMapping: { getPNForLID: async () => null, getLIDForPN: async () => null } },
        meId: '1@s.whatsapp.net',
        meLid: undefined,
        msgKey: { remoteJid: '1@s.whatsapp.net', fromMe: true, id: 'M9' },
        logger: undefined
    });
    assert.equal(out?.conversation, 'live edit');
});
