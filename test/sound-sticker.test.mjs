import assert from 'node:assert/strict';
import test from 'node:test';
import { extractMessageContent, extractStickerAudio, generateWAMessageContent, getContentType, getMediaType, normalizeMessageContent, prepareWAMessageMedia } from '../lib/Utils/messages.js';
import { isRealMessage } from '../lib/Utils/process-message.js';
import { proto } from '../WAProto/index.js';

const stubLogger = () => {
    const l = { level: 'fatal', child: () => l };
    for (const m of ['debug', 'info', 'warn', 'error', 'trace', 'fatal']) {
        l[m] = () => {};
    }
    return l;
};
const mockUpload = async () => ({ mediaUrl: 'https://mmg.whatsapp.net/d', directPath: '/v/test.enc' });
const fakeWebp = Buffer.from('RIFF....WEBPVP8 fake-sticker-bytes');
const fakeOgg = Buffer.from('OggS fake-opus-audio-bytes');

test('01 envelope round-trips through proto and unwraps', () => {
    const inner = {
        stickerMessage: {
            url: 'https://mmg.whatsapp.net/d',
            directPath: '/v/test.enc',
            mimetype: 'image/webp',
            fileSha256: Buffer.alloc(32),
            audioMessage: {
                url: 'https://mmg.whatsapp.net/a',
                directPath: '/v/a.enc',
                mimetype: 'audio/ogg; codecs=opus',
                fileSha256: Buffer.alloc(32)
            }
        }
    };
    const bytes = proto.Message.encode({ audioStickerMessage: { message: inner } }).finish();
    const decoded = proto.Message.decode(bytes);
    assert.ok(decoded.audioStickerMessage);
    const normalized = normalizeMessageContent(decoded);
    assert.ok(normalized.stickerMessage);
    assert.equal(getContentType(normalized), 'stickerMessage');
    assert.equal(getMediaType({ audioStickerMessage: decoded.audioStickerMessage }), 'sticker');
    assert.equal(extractStickerAudio(decoded)?.mimetype, 'audio/ogg; codecs=opus');
    assert.equal(getContentType(extractMessageContent(decoded)), 'stickerMessage');
});

test('02 sound sticker counts as a real message', () => {
    const msg = {
        key: { remoteJid: '1@s.whatsapp.net', fromMe: false, id: 'X' },
        message: { audioStickerMessage: { message: { stickerMessage: { mimetype: 'image/webp' } } } }
    };
    assert.equal(isRealMessage(msg), true);
});

test('03 prepare attaches audio to the sticker', async () => {
    const out = await prepareWAMessageMedia({ sticker: fakeWebp, stickerAudio: fakeOgg }, { upload: mockUpload, logger: stubLogger() });
    assert.ok(out.stickerMessage);
    assert.equal(out.stickerMessage.mimetype, 'image/webp');
    assert.ok(out.stickerMessage.audioMessage);
    assert.equal(out.stickerMessage.audioMessage.mimetype, 'audio/ogg; codecs=opus');
    assert.ok(!out.audioStickerMessage, 'no envelope at prep stage');
});

test('04 generated content wraps the sound sticker in the 134 envelope', async () => {
    const out = await generateWAMessageContent({ sticker: fakeWebp, stickerAudio: fakeOgg }, { upload: mockUpload, logger: stubLogger() });
    assert.ok(out.audioStickerMessage);
    const inner = out.audioStickerMessage.message;
    assert.ok(inner.stickerMessage);
    assert.ok(inner.stickerMessage.audioMessage);
    assert.equal(inner.stickerMessage.audioMessage.mimetype, 'audio/ogg; codecs=opus');
    assert.equal(getMediaType(out), 'sticker');
});

test('05 plain stickers are untouched', async () => {
    const out = await generateWAMessageContent({ sticker: fakeWebp }, { upload: mockUpload, logger: stubLogger() });
    assert.ok(out.stickerMessage);
    assert.ok(!out.stickerMessage.audioMessage);
    assert.ok(!out.audioStickerMessage);
});
