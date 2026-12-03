import assert from 'node:assert/strict';
import test from 'node:test';
import { Boom } from '@hapi/boom';
import { assertSessionsSkippingRefused, isRefusedPrekeyFetch, removeRefusedRecipients } from '../lib/Utils/assert-sessions.js';
import { decryptMessageEdit, isEncryptedMessageEdit } from '../lib/Utils/decrypt-message-edit.js';
import { calculateReconnectBackoff, evaluateDisconnect } from '../lib/Utils/connection-resilience.js';
import { SessionHealthTracker } from '../lib/Utils/session-health.js';
import { isViewOnceMessage } from '../lib/Utils/messages.js';
import { aesEncryptGCM } from '../lib/Utils/crypto.js';
import { hmacSign } from '../lib/Utils/crypto.js';
import { version as defaultsVersion } from '../lib/Defaults/index.js';
import { proto } from '../WAProto/index.js';

test('version constant tracks the Maelvyr bump', () => {
    assert.deepEqual(defaultsVersion, [2, 3000, 1057002372]);
});

test('isRefusedPrekeyFetch only matches 404/406 Booms', () => {
    assert.equal(isRefusedPrekeyFetch(new Boom('no keys', { statusCode: 404 })), false);
    const withData = (code) => {
        const err = new Boom('refused', { statusCode: code });
        err.data = code;
        return err;
    };
    assert.equal(isRefusedPrekeyFetch(withData(404)), true);
    assert.equal(isRefusedPrekeyFetch(withData(406)), true);
    assert.equal(isRefusedPrekeyFetch(withData(429)), false);
    assert.equal(isRefusedPrekeyFetch(new Error('econnreset')), false);
});

test('assertSessionsSkippingRefused bisects out refused devices', async () => {
    const calls = [];
    const fakeAssert = async (batch) => {
        calls.push([...batch]);
        if (batch.includes('dead@s.whatsapp.net')) {
            const err = new Boom('no keys', { statusCode: 404 });
            err.data = 404;
            throw err;
        }
        return true;
    };
    const refused = await assertSessionsSkippingRefused(fakeAssert, ['a@s.whatsapp.net', 'dead@s.whatsapp.net', 'b@s.whatsapp.net'], { warn: () => {} });
    assert.deepEqual(refused, ['dead@s.whatsapp.net']);
    assert.ok(calls.length >= 2);
});

test('assertSessionsSkippingRefused rethrows non-refusal errors', async () => {
    const fakeAssert = async () => {
        throw new Boom('rate limited', { statusCode: 429 });
    };
    await assert.rejects(() => assertSessionsSkippingRefused(fakeAssert, ['a@s.whatsapp.net'], { warn: () => {} }), /rate limited/);
});

test('removeRefusedRecipients filters in place', () => {
    const list = ['a', 'b', 'c'];
    removeRefusedRecipients(list, ['b']);
    assert.deepEqual(list, ['a', 'c']);
    removeRefusedRecipients(list, []);
    assert.deepEqual(list, ['a', 'c']);
});

test('isEncryptedMessageEdit detects MESSAGE_EDIT blobs', () => {
    assert.equal(isEncryptedMessageEdit({ secretEncryptedMessage: { secretEncType: proto.Message.SecretEncryptedMessage.SecretEncType.MESSAGE_EDIT } }), true);
    assert.equal(isEncryptedMessageEdit({ conversation: 'hi' }), false);
    assert.equal(isEncryptedMessageEdit(null), false);
});

test('decryptMessageEdit round-trips its own construction', () => {
    const messageSecret = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
    const ctx = { originalSenderJid: '1@s.whatsapp.net', originalMsgId: 'MSGID', editorJid: '1@s.whatsapp.net', messageSecret };
    const info = Buffer.concat([Buffer.from('MSGID'), Buffer.from('1@s.whatsapp.net'), Buffer.from('1@s.whatsapp.net'), Buffer.from('Message Edit'), new Uint8Array([1])]);
    const key = hmacSign(info, hmacSign(messageSecret, new Uint8Array(32), 'sha256'), 'sha256');
    const iv = Buffer.alloc(12, 7);
    const inner = proto.Message.encode({ conversation: 'edited text' }).finish();
    const encPayload = aesEncryptGCM(inner, key, iv, new Uint8Array(0));
    const out = decryptMessageEdit({ encPayload, encIv: iv }, ctx);
    assert.equal(out.conversation, 'edited text');
});

test('decryptMessageEdit rejects bad inputs', () => {
    const ctx = { originalSenderJid: 'a', originalMsgId: 'b', editorJid: 'c', messageSecret: Buffer.alloc(16) };
    assert.throws(() => decryptMessageEdit({ encPayload: Buffer.alloc(4), encIv: Buffer.alloc(12) }, ctx), /secret length/);
    const ctx32 = { ...ctx, messageSecret: Buffer.alloc(32) };
    assert.throws(() => decryptMessageEdit({ encPayload: undefined, encIv: Buffer.alloc(12) }, ctx32), /missing encrypted content/);
    assert.throws(() => decryptMessageEdit({ encPayload: Buffer.alloc(4), encIv: Buffer.alloc(8) }, ctx32), /IV length/);
});

test('evaluateDisconnect classifies fatal vs retryable', () => {
    assert.deepEqual(evaluateDisconnect(new Error('logged out')).reason, 'logged_out');
    const e403 = new Boom('x', { statusCode: 403 });
    const d403 = evaluateDisconnect(e403);
    assert.equal(d403.shouldReconnect, false);
    assert.equal(d403.isFatal, true);
    const econn = new Error('socket hang up');
    econn.code = 'ECONNRESET';
    const de = evaluateDisconnect(econn);
    assert.equal(de.shouldReconnect, true);
    assert.equal(de.reason, 'temporary_disconnect');
    const du = evaluateDisconnect(new Error('some mystery'));
    assert.equal(du.shouldReconnect, true);
    assert.equal(du.reason, 'unknown');
});

test('calculateReconnectBackoff grows with cap and jitter bounds', () => {
    const d1 = calculateReconnectBackoff(1, { jitter: false });
    const d5 = calculateReconnectBackoff(5, { jitter: false });
    assert.ok(d5 > d1);
    assert.ok(calculateReconnectBackoff(100, { jitter: false }) <= 30000);
});

test('SessionHealthTracker reports unhealthy while closed', async () => {
    const t = new SessionHealthTracker();
    const report = await t.checkHealth();
    assert.equal(report.status, 'UNHEALTHY');
    assert.equal(report.score, 20);
    t.updateConnection('open');
    t.setAuthState({ creds: { registered: true, me: { id: '1@s.whatsapp.net' } } });
    const s = t.getState();
    assert.equal(s.isHealthy, true);
});

test('isViewOnceMessage detects wrappers only around media', () => {
    assert.equal(isViewOnceMessage({ viewOnceMessageV2: { message: { imageMessage: {} } } }), true);
    assert.equal(isViewOnceMessage({ ephemeralMessage: { message: { viewOnceMessage: { message: { audioMessage: {} } } } } }), true);
    assert.equal(isViewOnceMessage({ viewOnceMessageV2: { message: { buttonsMessage: {} } } }), false);
    assert.equal(isViewOnceMessage({ conversation: 'hi' }), false);
    assert.equal(isViewOnceMessage(null), false);
});
