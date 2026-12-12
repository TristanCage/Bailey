import { Boom } from '@hapi/boom';
import { isJidBot, isJidMetaAI, isJidNewsletter, isJidStatusBroadcast } from '../WABinary/index.js';
import { getAudioDuration, getStream } from './messages-media.js';
const MAX_STICKER_SOUND_BYTES = 1000000;
const MAX_STICKER_SOUND_SECONDS = 30;
export const canCarryStickerSound = (jid) => !jid || !(isJidNewsletter(jid) || isJidStatusBroadcast(jid) || isJidBot(jid) || isJidMetaAI(jid));
const detectSoundMimetype = (sound) => {
    if (sound.toString('latin1', 0, 4) === 'OggS' && sound.subarray(0, 512).includes('OpusHead')) {
        return 'audio/ogg; codecs=opus';
    }
    if (sound.toString('latin1', 4, 8) === 'ftyp') {
        return 'audio/mp4';
    }
    return undefined;
};
export const readStickerSound = async (sound, opts) => {
    const { stream } = await getStream(sound, opts);
    const chunks = [];
    let length = 0;
    for await (const chunk of stream) {
        length += chunk.length;
        if (length > MAX_STICKER_SOUND_BYTES) {
            throw new Boom('Sticker sound must not be larger than 1 MB', { statusCode: 400 });
        }
        chunks.push(Buffer.from(chunk));
    }
    const audio = Buffer.concat(chunks);
    const mimetype = detectSoundMimetype(audio);
    if (!mimetype) {
        throw new Boom('Sticker sound must be Ogg Opus or MP4/M4A audio', { statusCode: 400 });
    }
    const duration = await getAudioDuration(audio);
    if (!duration || duration > MAX_STICKER_SOUND_SECONDS) {
        throw new Boom(`Sticker sound must be readable and at most ${MAX_STICKER_SOUND_SECONDS} seconds long`, {
            statusCode: 400,
            data: { duration }
        });
    }
    return { audio, mimetype, seconds: Math.ceil(duration) };
};
export const wrapSoundSticker = (content) => {
    const { stickerMessage, ...rest } = content;
    return stickerMessage?.audioMessage ? { ...rest, audioStickerMessage: { message: { stickerMessage } } } : content;
};
