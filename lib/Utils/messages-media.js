import { Boom } from '@hapi/boom';
import { execFile } from 'child_process';
import * as Crypto from 'crypto';
import { once } from 'events';
import { createReadStream, createWriteStream, promises as fs, WriteStream } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pipeline, Readable, Transform } from 'stream';
import { URL } from 'url';
import { proto } from '../../WAProto/index.js';
import { DEFAULT_ORIGIN, MEDIA_HKDF_KEY_MAPPING, MEDIA_PATH_MAP, NEWSLETTER_MEDIA_PATH_MAP } from '../Defaults/index.js';
import { getBinaryNodeChild, getBinaryNodeChildBuffer, jidNormalizedUser } from '../WABinary/index.js';
import { aesDecryptGCM, aesEncryptGCM, hkdf } from './crypto.js';
import { generateMessageIDV2 } from './generics.js';
const getTmpFilesDirectory = () => tmpdir();
const getImageProcessingLibrary = async () => {
    
    const [jimp, sharp] = await Promise.all([import('jimp').catch(() => { }), import('sharp').catch(() => { })]);
    if (sharp) {
        return { sharp };
    }
    if (jimp) {
        return { jimp };
    }
    throw new Boom('No image processing library available');
};
export const hkdfInfoKey = (type) => {
    const hkdfInfo = MEDIA_HKDF_KEY_MAPPING[type];
    return `WhatsApp ${hkdfInfo} Keys`;
};
export const getRawMediaUploadData = async (media, mediaType, logger) => {
    const { stream } = await getStream(media);
    logger?.debug('got stream for raw upload');
    const hasher = Crypto.createHash('sha256');
    const filePath = join(tmpdir(), mediaType + generateMessageIDV2());
    const fileWriteStream = createWriteStream(filePath);
    let fileLength = 0;
    try {
        for await (const data of stream) {
            fileLength += data.length;
            hasher.update(data);
            if (!fileWriteStream.write(data)) {
                await once(fileWriteStream, 'drain');
            }
        }
        fileWriteStream.end();
        await once(fileWriteStream, 'finish');
        stream.destroy();
        const fileSha256 = hasher.digest();
        logger?.debug('hashed data for raw upload');
        return {
            filePath: filePath,
            fileSha256,
            fileLength
        };
    }
    catch (error) {
        fileWriteStream.destroy();
        stream.destroy();
        try {
            await fs.unlink(filePath);
        }
        catch {
        }
        throw error;
    }
};

export async function getMediaKeys(buffer, mediaType) {
    if (!buffer) {
        throw new Boom('Cannot derive from empty media key');
    }
    if (typeof buffer === 'string') {
        buffer = Buffer.from(buffer.replace('data:;base64,', ''), 'base64');
    }
    
    const expandedMediaKey = hkdf(buffer, 112, { info: hkdfInfoKey(mediaType) });
    return {
        iv: expandedMediaKey.slice(0, 16),
        cipherKey: expandedMediaKey.slice(16, 48),
        macKey: expandedMediaKey.slice(48, 80)
    };
}

const FFMPEG_VIDEO_FORMATS = 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,asf,flv,mpeg,mpegts,mpegvideo,m4v,h264,hevc,ogg,gif,dv,mxf,rm,wtv';
const FFMPEG_THUMB_TIMEOUT_MS = 60000;
const extractVideoThumb = async (path, destPath, time, size) => new Promise((resolve, reject) => {
    const isLink = /^https?:\/\//i.test(path);
    const args = [
        '-nostdin',
        '-protocol_whitelist',
        isLink ? 'http,https,tcp,tls' : 'file',
        '-format_whitelist',
        FFMPEG_VIDEO_FORMATS,
        '-ss',
        time,
        '-i',
        isLink || path.startsWith('file:') ? path : `file:${path}`,
        '-y',
        '-vf',
        `scale=${size.width}:-1`,
        '-vframes',
        '1',
        '-f',
        'image2',
        destPath
    ];
    execFile('ffmpeg', args, { timeout: FFMPEG_THUMB_TIMEOUT_MS, killSignal: 'SIGKILL' }, err => {
        if (err) {
            reject(err);
        }
        else {
            resolve();
        }
    });
});
export const extractImageThumb = async (bufferOrFilePath, width = 32, maxSize) => {
    
    
    if (bufferOrFilePath instanceof Readable) {
        bufferOrFilePath = await toBuffer(bufferOrFilePath, maxSize);
    }
    const lib = await getImageProcessingLibrary();
    if ('sharp' in lib && typeof lib.sharp?.default === 'function') {
        const img = lib.sharp.default(bufferOrFilePath);
        const dimensions = await img.metadata();
        const buffer = await img.resize(width).jpeg({ quality: 50 }).toBuffer();
        return {
            buffer,
            original: {
                width: dimensions.width,
                height: dimensions.height
            }
        };
    }
    else if ('jimp' in lib && typeof lib.jimp?.Jimp === 'object') {
        const jimp = await lib.jimp.Jimp.read(bufferOrFilePath);
        const dimensions = {
            width: jimp.width,
            height: jimp.height
        };
        const buffer = await jimp
            .resize({ w: width, mode: lib.jimp.ResizeStrategy.BILINEAR })
            .getBuffer('image/jpeg', { quality: 50 });
        return {
            buffer,
            original: dimensions
        };
    }
    else {
        throw new Boom('No image processing library available');
    }
};
export const encodeBase64EncodedStringForUpload = (b64) => encodeURIComponent(b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/\=+$/, ''));
export const generateProfilePicture = async (mediaUpload, dimensions) => {
    let buffer;
    const { width: w = 640, height: h = 640 } = dimensions || {};
    if (Buffer.isBuffer(mediaUpload)) {
        buffer = mediaUpload;
    }
    else {
        
        const { stream } = await getStream(mediaUpload);
        
        buffer = await toBuffer(stream);
    }
    const lib = await getImageProcessingLibrary();
    let img;
    if ('sharp' in lib && typeof lib.sharp?.default === 'function') {
        img = lib.sharp
            .default(buffer)
            .resize(w, h)
            .jpeg({
            quality: 50
        })
            .toBuffer();
    }
    else if ('jimp' in lib && typeof lib.jimp?.Jimp === 'function') {
        const jimp = await lib.jimp.Jimp.read(buffer);
        const min = Math.min(jimp.width, jimp.height);
        const cropped = jimp.crop({ x: 0, y: 0, w: min, h: min });
        img = cropped.resize({ w, h, mode: lib.jimp.ResizeStrategy.BILINEAR }).getBuffer('image/jpeg', { quality: 50 });
    }
    else {
        throw new Boom('No image processing library available');
    }
    return {
        img: await img
    };
};
export const generateProfilePictureHD = async (mediaUpload) => {
    let buffer;
    if (Buffer.isBuffer(mediaUpload)) {
        buffer = mediaUpload;
    }
    else {
        const { stream } = await getStream(mediaUpload);
        buffer = await toBuffer(stream);
    }
    const lib = await getImageProcessingLibrary();
    let img;
    if ('sharp' in lib && lib.sharp?.default) {
        const metadata = await lib.sharp.default(buffer).metadata();
        const origWidth = metadata.width || 720;
        const origHeight = metadata.height || 720;
        const maxDim = Math.max(origWidth, origHeight);
        let pipeline = lib.sharp.default(buffer);
        if (maxDim > 720) {
            pipeline = pipeline.resize(720, 720, {
                fit: 'inside',
                withoutEnlargement: true
            });
        }
        img = pipeline
            .jpeg({ quality: 85, mozjpeg: true })
            .toBuffer();
    }
    else if ('image' in lib && lib.image?.Transformer) {
        img = new lib.image
            .Transformer(buffer)
            .resize(720, 720)
            .jpeg(85);
    }
    else if ('jimp' in lib && lib.jimp?.Jimp) {
        const jimp = await lib.jimp.Jimp.read(buffer);
        const origWidth = jimp.width;
        const origHeight = jimp.height;
        const maxDim = Math.max(origWidth, origHeight);
        let processed = jimp;
        if (maxDim > 720) {
            const scale = 720 / maxDim;
            processed = jimp.resize({
                w: Math.round(origWidth * scale),
                h: Math.round(origHeight * scale),
                mode: lib.jimp.ResizeStrategy.BILINEAR
            });
        }
        img = processed.getBuffer('image/jpeg', { quality: 85 });
    }
    else {
        throw new Boom('No image processing library available');
    }
    const result = await img;
    return { img: result };
};

export const mediaMessageSHA256B64 = (message) => {
    const media = Object.values(message)[0];
    return media?.fileSha256 && Buffer.from(media.fileSha256).toString('base64');
};
export async function getAudioDuration(buffer) {
    const musicMetadata = await import('music-metadata');
    let metadata;
    const options = {
        duration: true
    };
    if (Buffer.isBuffer(buffer)) {
        metadata = await musicMetadata.parseBuffer(buffer, undefined, options);
    }
    else if (typeof buffer === 'string') {
        metadata = await musicMetadata.parseFile(buffer, options);
    }
    else {
        if (!(buffer instanceof Readable)) {
            buffer = Readable.fromWeb(buffer);
        }
        metadata = await musicMetadata.parseStream(buffer, undefined, options);
    }
    return metadata.format.duration;
}

export async function getAudioWaveform(buffer, logger) {
    try {
        
        const { default: decoder } = await import('audio-decode');
        let audioData;
        if (Buffer.isBuffer(buffer)) {
            audioData = buffer;
        }
        else if (typeof buffer === 'string') {
            const rStream = createReadStream(buffer);
            audioData = await toBuffer(rStream);
        }
        else {
            audioData = await toBuffer(buffer);
        }
        const audioBuffer = await decoder(audioData);
        const rawData = audioBuffer.getChannelData(0); 
        const samples = 64; 
        const blockSize = Math.floor(rawData.length / samples); 
        const filteredData = [];
        for (let i = 0; i < samples; i++) {
            const blockStart = blockSize * i; 
            let sum = 0;
            for (let j = 0; j < blockSize; j++) {
                sum = sum + Math.abs(rawData[blockStart + j]); 
            }
            filteredData.push(sum / blockSize); 
        }
        
        const multiplier = Math.pow(Math.max(...filteredData), -1);
        const normalizedData = filteredData.map(n => n * multiplier);
        
        const waveform = new Uint8Array(normalizedData.map(n => Math.floor(100 * n)));
        return waveform;
    }
    catch (e) {
        logger?.debug('Failed to generate waveform: ' + e);
    }
}
export const toReadable = (buffer) => {
    const readable = new Readable({ read: () => { } });
    readable.push(buffer);
    readable.push(null);
    return readable;
};
export const toBuffer = async (stream, maxSize) => {
    const chunks = [];
    let totalSize = 0;
    for await (const chunk of stream) {
        totalSize += chunk.length;
        if (maxSize && totalSize > maxSize) {
            throw new Boom(`Stream size ${totalSize} exceeds maxSize ${maxSize}`, { statusCode: 413 });
        }
        chunks.push(chunk);
    }
    if (typeof stream.destroy === 'function') {
        stream.destroy();
    }
    return Buffer.concat(chunks);
};
export const getStream = async (item, opts) => {
    if (Buffer.isBuffer(item)) {
        return { stream: toReadable(item), type: 'buffer' };
    }
    if ('stream' in item) {
        return { stream: item.stream, type: 'readable' };
    }
    const urlStr = item.url.toString();
    if (urlStr.startsWith('data:')) {
        const buffer = Buffer.from(urlStr.split(',')[1], 'base64');
        return { stream: toReadable(buffer), type: 'buffer' };
    }
    if (urlStr.startsWith('http://') || urlStr.startsWith('https://')) {
        return { stream: await getHttpStream(item.url, opts), type: 'remote' };
    }
    return { stream: createReadStream(item.url), type: 'file' };
};

const WEBP_ANIMATION_HEADER_LENGTH = 21;
export const isAnimatedWebp = (buffer) => buffer.length >= WEBP_ANIMATION_HEADER_LENGTH &&
    buffer.toString('latin1', 0, 4) === 'RIFF' &&
    buffer.toString('latin1', 8, 12) === 'WEBP' &&
    buffer.toString('latin1', 12, 16) === 'VP8X' &&
    (buffer[20] & 0x02) !== 0;
export const isAnimatedWebpFile = async (filePath) => {
    const file = await fs.open(filePath, 'r');
    try {
        const header = Buffer.alloc(WEBP_ANIMATION_HEADER_LENGTH);
        const { bytesRead } = await file.read(header, 0, header.length, 0);
        return isAnimatedWebp(header.subarray(0, bytesRead));
    }
    finally {
        await file.close();
    }
};
export async function generateThumbnail(file, mediaType, options) {
    let thumbnail;
    let originalImageDimensions;
    if (mediaType === 'image') {
        const { buffer, original } = await extractImageThumb(file);
        thumbnail = buffer.toString('base64');
        if (original.width && original.height) {
            originalImageDimensions = {
                width: original.width,
                height: original.height
            };
        }
    }
    else if (mediaType === 'video') {
        const imgFilename = join(getTmpFilesDirectory(), generateMessageIDV2() + '.jpg');
        try {
            await extractVideoThumb(file, imgFilename, '00:00:00', { width: 32, height: 32 });
            const buff = await fs.readFile(imgFilename);
            thumbnail = buff.toString('base64');
            await fs.unlink(imgFilename);
        }
        catch (err) {
            options.logger?.debug('could not generate video thumb: ' + err);
        }
    }
    return {
        thumbnail,
        originalImageDimensions
    };
}
const MAX_MEDIA_REDIRECTS = 5;
export const getHttpStream = async (url, options = {}) => {
    const { isAllowedRedirect } = options;
    let current = new URL(url.toString());
    const initialOrigin = current.origin;
    let response;
    for (let redirects = 0; ; redirects++) {
        const headers = new Headers(options.headers || {});
        if (current.origin !== initialOrigin) {
            headers.delete('authorization');
            headers.delete('cookie');
            headers.delete('proxy-authorization');
        }
        response = await fetch(current.toString(), {
            dispatcher: options.dispatcher,
            method: 'GET',
            headers,
            signal: options.signal,
            redirect: isAllowedRedirect ? 'manual' : 'follow'
        });
        const location = response.headers.get('location');
        if (!isAllowedRedirect || response.status < 300 || response.status >= 400 || !location) {
            break;
        }
        await response.body?.cancel();
        const next = new URL(location, current);
        if (redirects >= MAX_MEDIA_REDIRECTS || !isAllowedRedirect(next)) {
            throw new Boom('Media redirect is not allowed', { statusCode: 400, data: { url: next.host } });
        }
        current = next;
    }
    if (!response.ok) {
        throw new Boom(`Failed to fetch stream from ${url}`, { statusCode: response.status, data: { url } });
    }
    const contentLength = +(response.headers.get('content-length') || 0);
    if (options.maxContentLength && contentLength > options.maxContentLength) {
        throw new Boom(`Content-Length ${contentLength} exceeds maxContentLength ${options.maxContentLength}`, { data: { url } });
    }
    return (response.body instanceof Readable ? response.body : Readable.fromWeb(response.body));
};
export const encryptedStream = async (media, mediaType, { logger, saveOriginalFileIfRequired, opts, mediaKey: providedMediaKey } = {}) => {
    const { stream, type } = await getStream(media, opts);
    logger?.debug('fetched media stream');
    const mediaKey = providedMediaKey ?? Crypto.randomBytes(32);
    const { cipherKey, iv, macKey } = await getMediaKeys(mediaKey, mediaType);
    const encFilePath = join(getTmpFilesDirectory(), mediaType + generateMessageIDV2() + '-enc');
    const encFileWriteStream = createWriteStream(encFilePath);
    let originalFileStream;
    let originalFilePath;
    if (saveOriginalFileIfRequired) {
        originalFilePath = join(getTmpFilesDirectory(), mediaType + generateMessageIDV2() + '-original');
        originalFileStream = createWriteStream(originalFilePath);
    }
    let fileLength = 0;
    const aes = Crypto.createCipheriv('aes-256-cbc', cipherKey, iv);
    const hmac = Crypto.createHmac('sha256', macKey).update(iv);
    const sha256Plain = Crypto.createHash('sha256');
    const sha256Enc = Crypto.createHash('sha256');
    const onChunk = async (buff) => {
        sha256Enc.update(buff);
        hmac.update(buff);
        
        if (!encFileWriteStream.write(buff)) {
            await once(encFileWriteStream, 'drain');
        }
    };
    try {
        for await (const data of stream) {
            fileLength += data.length;
            if (type === 'remote' &&
                opts?.maxContentLength &&
                fileLength + data.length > opts.maxContentLength) {
                throw new Boom(`content length exceeded when encrypting "${type}"`, {
                    data: { media, type }
                });
            }
            if (originalFileStream) {
                if (!originalFileStream.write(data)) {
                    await once(originalFileStream, 'drain');
                }
            }
            sha256Plain.update(data);
            await onChunk(aes.update(data));
        }
        await onChunk(aes.final());
        const mac = hmac.digest().slice(0, 10);
        sha256Enc.update(mac);
        const fileSha256 = sha256Plain.digest();
        const fileEncSha256 = sha256Enc.digest();
        encFileWriteStream.write(mac);
        const encFinishPromise = once(encFileWriteStream, 'finish');
        const originalFinishPromise = originalFileStream ? once(originalFileStream, 'finish') : Promise.resolve();
        encFileWriteStream.end();
        originalFileStream?.end();
        stream.destroy();
        await encFinishPromise;
        await originalFinishPromise;
        logger?.debug('encrypted data successfully');
        return {
            mediaKey,
            originalFilePath,
            encFilePath,
            mac,
            fileEncSha256,
            fileSha256,
            fileLength
        };
    }
    catch (error) {
        
        encFileWriteStream.destroy();
        originalFileStream?.destroy?.();
        aes.destroy();
        hmac.destroy();
        sha256Plain.destroy();
        sha256Enc.destroy();
        stream.destroy();
        try {
            await fs.unlink(encFilePath);
            if (originalFilePath) {
                await fs.unlink(originalFilePath);
            }
        }
        catch (err) {
            logger?.error({ err }, 'failed deleting tmp files');
        }
        throw error;
    }
};

export const DEF_MEDIA_HOST = 'mmg.whatsapp.net';
const AES_CHUNK_SIZE = 16;
const toSmallestChunkSize = (num) => {
    return Math.floor(num / AES_CHUNK_SIZE) * AES_CHUNK_SIZE;
};
const invalidMediaUrl = (message) => new Boom(message, { statusCode: 400 });
export const getUrlFromDirectPath = (directPath, host = DEF_MEDIA_HOST) => {
    if (typeof directPath !== 'string' || !directPath.startsWith('/') || directPath.startsWith('//')) {
        throw invalidMediaUrl('Invalid media directPath');
    }
    const url = `https://${host}${directPath}`;
    let parsed;
    let expectedHost;
    try {
        parsed = new URL(url);
        expectedHost = new URL(`https://${host}`).host;
    }
    catch {
        throw invalidMediaUrl('Invalid media URL');
    }
    if (parsed.protocol !== 'https:' || parsed.host !== expectedHost) {
        throw invalidMediaUrl('Invalid media URL');
    }
    return url;
};
const PLACEHOLDER_MEDIA_HOST = 'a.whatsapp.net';
const MEDIA_HOST_DOMAIN = 'whatsapp.net';
export const isWhatsAppMediaHost = (host) => {
    const hostname = host.toLowerCase();
    return hostname !== PLACEHOLDER_MEDIA_HOST && hostname.endsWith(`.${MEDIA_HOST_DOMAIN}`);
};
const parseTrustedMediaUrl = (url) => {
    if (!url) return undefined;
    try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'https:' || parsed.port || parsed.username || parsed.password || !isWhatsAppMediaHost(parsed.hostname)) {
            return undefined;
        }
        return parsed;
    }
    catch {
        return undefined;
    }
};
export const downloadContentFromMessage = async ({ mediaKey, directPath, url }, type, opts = {}) => {
    const trustedUrl = parseTrustedMediaUrl(url);
    let downloadUrl;
    if (directPath) {
        downloadUrl = getUrlFromDirectPath(directPath, opts.host ?? trustedUrl?.host);
    }
    else if (url) {
        if (!trustedUrl) {
            throw invalidMediaUrl('Media URL is not on a WhatsApp media host');
        }
        downloadUrl = trustedUrl.toString();
    }
    if (!downloadUrl) {
        throw invalidMediaUrl('No valid media URL or directPath present in message');
    }
    const keys = await getMediaKeys(mediaKey, type);
    return downloadEncryptedContent(downloadUrl, keys, opts);
};

const MEDIA_MAC_LENGTH = 10;
export const downloadEncryptedContent = async (downloadUrl, { cipherKey, iv, macKey }, { startByte, endByte, options } = {}) => {
    let bytesFetched = 0;
    let startChunk = 0;
    let firstBlockIsIV = false;
    
    if (startByte) {
        const chunk = toSmallestChunkSize(startByte || 0);
        if (chunk) {
            startChunk = chunk - AES_CHUNK_SIZE;
            bytesFetched = chunk;
            firstBlockIsIV = true;
        }
    }
    const endChunk = endByte ? toSmallestChunkSize(endByte || 0) + AES_CHUNK_SIZE : undefined;
    const headersInit = options?.headers ? options.headers : undefined;
    const headers = {
        ...(headersInit
            ? Array.isArray(headersInit)
                ? Object.fromEntries(headersInit)
                : headersInit
            : {}),
        Origin: DEFAULT_ORIGIN
    };
    if (startChunk || endChunk) {
        headers.Range = `bytes=${startChunk}-`;
        if (endChunk) {
            headers.Range += endChunk;
        }
    }
    
    const initialHost = new URL(downloadUrl).host;
    const fetched = await getHttpStream(downloadUrl, {
        ...(options || {}),
        headers,
        isAllowedRedirect: next => next.protocol === 'https:' && !next.username && !next.password && (next.host === initialHost || (!next.port && isWhatsAppMediaHost(next.hostname)))
    });
    let remainingBytes = Buffer.from([]);
    let aes;
    const hmac = !startByte && !endByte && macKey ? Crypto.createHmac('sha256', macKey).update(iv) : undefined;
    const pushBytes = (bytes, push) => {
        if (startByte || endByte) {
            const start = bytesFetched >= startByte ? undefined : Math.max(startByte - bytesFetched, 0);
            const end = bytesFetched + bytes.length < endByte ? undefined : Math.max(endByte - bytesFetched, 0);
            push(bytes.slice(start, end));
            bytesFetched += bytes.length;
        }
        else {
            push(bytes);
        }
    };
    const output = new Transform({
        transform(chunk, _, callback) {
            let data = remainingBytes.length ? Buffer.concat([remainingBytes, chunk]) : chunk;
            const reserved = hmac ? MEDIA_MAC_LENGTH : 0;
            const decryptLength = toSmallestChunkSize(Math.max(data.length - reserved, 0));
            remainingBytes = data.slice(decryptLength);
            data = data.slice(0, decryptLength);
            hmac?.update(data);
            if (!aes) {
                let ivValue = iv;
                if (firstBlockIsIV) {
                    ivValue = data.slice(0, AES_CHUNK_SIZE);
                    data = data.slice(AES_CHUNK_SIZE);
                }
                aes = Crypto.createDecipheriv('aes-256-cbc', cipherKey, ivValue);
                
                
                if (endByte) {
                    aes.setAutoPadding(false);
                }
            }
            try {
                pushBytes(aes.update(data), b => this.push(b));
                callback();
            }
            catch (error) {
                callback(error);
            }
        },
        final(callback) {
            try {
                if (hmac) {
                    if (remainingBytes.length !== MEDIA_MAC_LENGTH) {
                        throw new Boom('Media file is truncated or malformed', { statusCode: 400 });
                    }
                    const expectedMac = hmac.digest().subarray(0, MEDIA_MAC_LENGTH);
                    if (!Crypto.timingSafeEqual(expectedMac, remainingBytes)) {
                        throw new Boom('Media MAC mismatch', { statusCode: 400 });
                    }
                }
                if (!aes) {
                    throw new Boom('Media file is empty', { statusCode: 400 });
                }
                pushBytes(aes.final(), b => this.push(b));
                callback();
            }
            catch (error) {
                callback(error);
            }
        }
    });
    pipeline(fetched, output, () => {});
    return output;
};
export function extensionForMediaMessage(message) {
    const getExtension = (mimetype) => mimetype.split(';')[0]?.split('/')[1];
    const type = Object.keys(message)[0];
    let extension;
    if (type === 'locationMessage' || type === 'liveLocationMessage' || type === 'productMessage') {
        extension = '.jpeg';
    }
    else {
        const messageContent = message[type];
        extension = getExtension(messageContent.mimetype);
    }
    return extension;
}
const isNodeRuntime = () => {
    return (typeof process !== 'undefined' &&
        process.versions?.node !== null &&
        typeof process.versions.bun === 'undefined' &&
        typeof globalThis.Deno === 'undefined');
};
export const uploadWithNodeHttp = async ({ url, filePath, headers, timeoutMs, agent }, redirectCount = 0) => {
    if (redirectCount > 5) {
        throw new Error('Too many redirects');
    }
    const parsedUrl = new URL(url);
    const httpModule = parsedUrl.protocol === 'https:' ? await import('https') : await import('http');
    
    const fileStats = await fs.stat(filePath);
    const fileSize = fileStats.size;
    return new Promise((resolve, reject) => {
        const req = httpModule.request({
            hostname: parsedUrl.hostname,
            port: parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80),
            path: parsedUrl.pathname + parsedUrl.search,
            method: 'POST',
            headers: {
                ...headers,
                'Content-Length': fileSize
            },
            agent,
            timeout: timeoutMs
        }, res => {
            
            if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                res.resume(); 
                const newUrl = new URL(res.headers.location, url).toString();
                resolve(uploadWithNodeHttp({
                    url: newUrl,
                    filePath,
                    headers,
                    timeoutMs,
                    agent
                }, redirectCount + 1));
                return;
            }
            let body = '';
            res.on('data', chunk => (body += chunk));
            res.on('end', () => {
                try {
                    resolve(JSON.parse(body));
                }
                catch {
                    resolve(undefined);
                }
            });
        });
        req.on('error', reject);
        req.on('timeout', () => {
            req.destroy();
            reject(new Error('Upload timeout'));
        });
        const stream = createReadStream(filePath);
        stream.pipe(req);
        stream.on('error', err => {
            req.destroy();
            reject(err);
        });
    });
};
const uploadWithFetch = async ({ url, filePath, headers, timeoutMs, agent }) => {
    
    const nodeStream = createReadStream(filePath);
    const webStream = Readable.toWeb(nodeStream);
    
    const dispatcher = typeof agent?.dispatch === 'function' ? agent : undefined;
    const response = await fetch(url, {
        ...(dispatcher ? { dispatcher } : {}),
        method: 'POST',
        body: webStream,
        headers,
        duplex: 'half',
        signal: timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined
    });
    try {
        return (await response.json());
    }
    catch {
        return undefined;
    }
};

const uploadMedia = async (params, logger) => {
    if (isNodeRuntime()) {
        logger?.debug('Using Node.js https module for upload (avoids undici buffering bug)');
        return uploadWithNodeHttp(params);
    }
    else {
        logger?.debug('Using web-standard Fetch API for upload');
        return uploadWithFetch(params);
    }
};
export const shouldIncludeServerTranscode = (mediaType) => !!(mediaType === 'video' || mediaType === 'gif' || mediaType === 'ptv');
export const buildNewsletterUploadUrl = (hostname, mediaType, fileHashB64Encoded, auth) => {
    const serverThumb = (mediaType === 'image' || mediaType === 'video') ? '&server_thumb_gen=1' : '';
    let url = `https://${hostname}${NEWSLETTER_MEDIA_PATH_MAP[mediaType]}/${fileHashB64Encoded}?auth=${auth}&token=${fileHashB64Encoded}${serverThumb}`;
    if (shouldIncludeServerTranscode(mediaType)) {
        url += '&server_transcode=1';
    }
    return url;
};
export const getWAUploadToServer = ({ customUploadHosts, fetchAgent, logger, options }, refreshMediaConn) => {
    return async (filePath, { mediaType, fileEncSha256B64, timeoutMs }) => {
        
        let uploadInfo = await refreshMediaConn(false);
        let urls;
        const hosts = [...customUploadHosts, ...uploadInfo.hosts];
        fileEncSha256B64 = encodeBase64EncodedStringForUpload(fileEncSha256B64);
        
        const customHeaders = (() => {
            const hdrs = options?.headers;
            if (!hdrs)
                return {};
            return Array.isArray(hdrs) ? Object.fromEntries(hdrs) : hdrs;
        })();
        const headers = {
            ...customHeaders,
            'Content-Type': 'application/octet-stream',
            Origin: DEFAULT_ORIGIN
        };
        for (const { hostname } of hosts) {
            logger.debug(`uploading to "${hostname}"`);
            const auth = encodeURIComponent(uploadInfo.auth);
            const url = `https://${hostname}${MEDIA_PATH_MAP[mediaType]}/${fileEncSha256B64}?auth=${auth}&token=${fileEncSha256B64}`;
            let result;
            try {
                result = await uploadMedia({
                    url,
                    filePath,
                    headers,
                    timeoutMs,
                    agent: fetchAgent
                }, logger);
                if (result?.url || result?.direct_path) {
                    urls = {
                        mediaUrl: result?.url || '',
                        directPath: result?.direct_path || '',
                        meta_hmac: result?.meta_hmac,
                        fbid: result?.fbid,
                        ts: result?.ts
                    };
                    break;
                }
                else {
                    uploadInfo = await refreshMediaConn(true);
                    throw new Error(`upload failed, reason: ${JSON.stringify(result)}`);
                }
            }
            catch (error) {
                const isLast = hostname === hosts[uploadInfo.hosts.length - 1]?.hostname;
                logger.warn({ trace: error?.stack, uploadResult: result }, `Error in uploading to ${hostname} ${isLast ? '' : ', retrying...'}`);
            }
        }
        if (!urls) {
            throw new Boom('Media upload failed on all hosts', { statusCode: 500 });
        }
        return urls;
    };
};
export const getWANewsletterUploadToServer = ({ customUploadHosts, fetchAgent, logger, options }, refreshMediaConn) => {
    return async (filePath, { mediaType, fileSha256B64, timeoutMs }) => {
        
        let uploadInfo = await refreshMediaConn(false);
        let urls;
        const hosts = [...customUploadHosts, ...uploadInfo.hosts];
        const fileSha256B64Encoded = encodeBase64EncodedStringForUpload(fileSha256B64);
        
        const customHeaders = (() => {
            const hdrs = options?.headers;
            if (!hdrs)
                return {};
            return Array.isArray(hdrs) ? Object.fromEntries(hdrs) : hdrs;
        })();
        const headers = {
            ...customHeaders,
            'Content-Type': 'application/octet-stream',
            Origin: DEFAULT_ORIGIN,
            Referer: DEFAULT_ORIGIN + '/'
        };
        for (const { hostname } of hosts) {
            const auth = encodeURIComponent(uploadInfo.auth);
            const url = buildNewsletterUploadUrl(hostname, mediaType, fileSha256B64Encoded, auth);
            let result;
            try {
                result = await uploadMedia({
                    url,
                    filePath,
                    headers,
                    timeoutMs,
                    agent: fetchAgent
                }, logger);
                logger.debug({ result }, 'newsletter upload result');
                if (result?.url || result?.direct_path || result?.handle) {
                    urls = {
                        mediaUrl: result?.url || '',
                        directPath: result?.direct_path || '',
                        meta_hmac: result?.meta_hmac,
                        fbid: result?.fbid || result?.handle,
                        ts: result?.ts,
                        thumbnailDirectPath: result?.thumbnail_info?.thumbnail_direct_path,
                        thumbnailSha256: result?.thumbnail_info?.thumbnail_sha256
                    };
                    break;
                }
                else {
                    uploadInfo = await refreshMediaConn(true);
                    throw new Error(`upload failed, reason: ${JSON.stringify(result)}`);
                }
            }
            catch (error) {
                const isLast = hostname === hosts[uploadInfo.hosts.length - 1]?.hostname;
                logger.warn({ trace: error?.stack, uploadResult: result }, `Error in uploading to ${hostname} ${isLast ? '' : ', retrying...'}`);
            }
        }
        if (!urls) {
            throw new Boom('Media upload failed on all hosts', { statusCode: 500 });
        }
        return urls;
    };
};
const getMediaRetryKey = (mediaKey) => {
    return hkdf(mediaKey, 32, { info: 'WhatsApp Media Retry Notification' });
};

export const encryptMediaRetryRequest = (key, mediaKey, meId) => {
    const recp = { stanzaId: key.id };
    const recpBuffer = proto.ServerErrorReceipt.encode(recp).finish();
    const iv = Crypto.randomBytes(12);
    const retryKey = getMediaRetryKey(mediaKey);
    const ciphertext = aesEncryptGCM(recpBuffer, retryKey, iv, Buffer.from(key.id));
    const req = {
        tag: 'receipt',
        attrs: {
            id: key.id,
            to: jidNormalizedUser(meId),
            type: 'server-error'
        },
        content: [
            
            
            
            {
                tag: 'encrypt',
                attrs: {},
                content: [
                    { tag: 'enc_p', attrs: {}, content: ciphertext },
                    { tag: 'enc_iv', attrs: {}, content: iv }
                ]
            },
            {
                tag: 'rmr',
                attrs: {
                    jid: key.remoteJid,
                    from_me: (!!key.fromMe).toString(),
                    
                    participant: key.participant || undefined
                }
            }
        ]
    };
    return req;
};
export const decodeMediaRetryNode = (node) => {
    const rmrNode = getBinaryNodeChild(node, 'rmr');
    const event = {
        key: {
            id: node.attrs.id,
            remoteJid: rmrNode.attrs.jid,
            fromMe: rmrNode.attrs.from_me === 'true',
            participant: rmrNode.attrs.participant
        }
    };
    const errorNode = getBinaryNodeChild(node, 'error');
    if (errorNode) {
        const errorCode = +errorNode.attrs.code;
        event.error = new Boom(`Failed to re-upload media (${errorCode})`, {
            data: errorNode.attrs,
            statusCode: getStatusCodeForMediaRetry(errorCode)
        });
    }
    else {
        const encryptedInfoNode = getBinaryNodeChild(node, 'encrypt');
        const ciphertext = getBinaryNodeChildBuffer(encryptedInfoNode, 'enc_p');
        const iv = getBinaryNodeChildBuffer(encryptedInfoNode, 'enc_iv');
        if (ciphertext && iv) {
            event.media = { ciphertext, iv };
        }
        else {
            event.error = new Boom('Failed to re-upload media (missing ciphertext)', { statusCode: 404 });
        }
    }
    return event;
};
export const decryptMediaRetryData = ({ ciphertext, iv }, mediaKey, msgId) => {
    const retryKey = getMediaRetryKey(mediaKey);
    const plaintext = aesDecryptGCM(ciphertext, retryKey, iv, Buffer.from(msgId));
    const notification = proto.MediaRetryNotification.decode(plaintext);
    
    
    if (notification.stanzaId !== msgId) {
        throw new Boom('Media re-upload reply id mismatch', {
            statusCode: 500,
            data: { expected: msgId, got: notification.stanzaId }
        });
    }
    return notification;
};
export const getStatusCodeForMediaRetry = (code) => MEDIA_RETRY_STATUS_MAP[code];
const MEDIA_RETRY_STATUS_MAP = {
    [proto.MediaRetryNotification.ResultType.SUCCESS]: 200,
    [proto.MediaRetryNotification.ResultType.DECRYPTION_ERROR]: 412,
    [proto.MediaRetryNotification.ResultType.NOT_FOUND]: 404,
    [proto.MediaRetryNotification.ResultType.GENERAL_ERROR]: 418
};
export const prepareNewsletterMedia = async (media, options) => {
    const { filePath, fileSha256, fileLength } = await getRawMediaUploadData(media, options.mediaTypeOverride, options.logger);
    const fileSha256B64 = fileSha256.toString('base64');
    const result = await options.upload(filePath, {
        fileSha256B64,
        mediaType: options.mediaTypeOverride,
        timeoutMs: options.mediaUploadTimeoutMs,
        isNewsletter: true
    });
    const mediaType = options.mediaTypeOverride;
    const actualMediaType = mediaType === 'ptt' ? 'audio' : (mediaType === 'gif' ? 'video' : mediaType);
    const message = {
        [`${actualMediaType}Message`]: {
            url: result.mediaUrl,
            directPath: result.directPath,
            fileSha256: fileSha256,
            fileLength: fileLength,
        }
    };
    return {
        message,
        handle: result.fbid?.toString()
    };
};
