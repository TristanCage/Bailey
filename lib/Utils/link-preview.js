import { Boom } from '@hapi/boom';
import { promises as dns } from 'dns';
import { BlockList, isIP } from 'net';
import { prepareWAMessageMedia } from './messages.js';
import { extractImageThumb, getHttpStream } from './messages-media.js';
const THUMBNAIL_WIDTH_PX = 192;
const NON_PUBLIC_ADDRESSES = new BlockList();
for (const [network, prefix] of [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.0.2.0', 24],
    ['192.168.0.0', 16],
    ['198.18.0.0', 15],
    ['198.51.100.0', 24],
    ['203.0.113.0', 24],
    ['224.0.0.0', 4],
    ['240.0.0.0', 4]
]) {
    NON_PUBLIC_ADDRESSES.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
    ['::', 96],
    ['::ffff:0:0:0', 96],
    ['64:ff9b::', 96],
    ['64:ff9b:1::', 48],
    ['100::', 64],
    ['2001:db8::', 32],
    ['2002::', 16],
    ['fc00::', 7],
    ['fe80::', 10],
    ['fec0::', 10],
    ['ff00::', 8]
]) {
    NON_PUBLIC_ADDRESSES.addSubnet(network, prefix, 'ipv6');
}
const isPublicAddress = (address) => {
    const family = isIP(address);
    if (!family) return false;
    return !NON_PUBLIC_ADDRESSES.check(address, family === 6 ? 'ipv6' : 'ipv4');
};
export const assertPublicHttpUrl = async (url) => {
    let parsed;
    try {
        parsed = new URL(url);
    }
    catch {
        throw new Boom('Invalid link preview URL', { statusCode: 400 });
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Boom('Link preview URL must use http or https', { statusCode: 400 });
    }
    const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
    const addresses = await dns.lookup(hostname, { all: true, verbatim: true }).catch(() => []);
    if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
        throw new Boom('Link preview URL does not resolve to a public address', { statusCode: 403 });
    }
    return addresses[0].address;
};

const getCompressedJpegThumbnail = async (url, { thumbnailWidth, fetchOpts }) => {
    const maxSize = 10 * 1024 * 1024; 
    await assertPublicHttpUrl(url);
    const stream = await getHttpStream(url, { ...fetchOpts, maxContentLength: maxSize });
    const result = await extractImageThumb(stream, thumbnailWidth, maxSize);
    return result;
};

export const getUrlInfo = async (text, opts = {
    thumbnailWidth: THUMBNAIL_WIDTH_PX,
    fetchOpts: { timeout: 3000 }
}) => {
    try {
        
        let retries = 0;
        const maxRetry = 5;
        const { getLinkPreview } = await import('link-preview-js');
        let previewLink = text;
        if (!text.startsWith('https://') && !text.startsWith('http://')) {
            previewLink = 'https://' + previewLink;
        }
        await assertPublicHttpUrl(previewLink);
        const info = await getLinkPreview(previewLink, {
            ...opts.fetchOpts,
            followRedirects: 'follow',
            handleRedirects: (baseURL, forwardedURL) => {
                const urlObj = new URL(baseURL);
                const forwardedURLObj = new URL(forwardedURL);
                if (retries >= maxRetry) {
                    return false;
                }
                if (forwardedURLObj.hostname === urlObj.hostname ||
                    forwardedURLObj.hostname === 'www.' + urlObj.hostname ||
                    'www.' + forwardedURLObj.hostname === urlObj.hostname) {
                    retries++;
                    return true;
                }
                else {
                    return false;
                }
            },
            headers: opts.fetchOpts?.headers
        });
        if (info && 'title' in info && info.title) {
            const [image] = info.images;
            const urlInfo = {
                'canonical-url': info.url,
                'matched-text': text,
                title: info.title,
                description: info.description,
                originalThumbnailUrl: image
            };
            if (opts.uploadImage && image) {
                try {
                    await assertPublicHttpUrl(image);
                    const { imageMessage } = await prepareWAMessageMedia({ image: { url: image } }, {
                        upload: opts.uploadImage,
                        mediaTypeOverride: 'thumbnail-link',
                        options: opts.fetchOpts
                    });
                    urlInfo.jpegThumbnail = imageMessage?.jpegThumbnail ? Buffer.from(imageMessage.jpegThumbnail) : undefined;
                    urlInfo.highQualityThumbnail = imageMessage || undefined;
                }
                catch (error) {
                    opts.logger?.debug({ err: error.stack, url: previewLink }, 'error in generating thumbnail');
                }
            }
            else {
                try {
                    urlInfo.jpegThumbnail = image ? (await getCompressedJpegThumbnail(image, opts)).buffer : undefined;
                }
                catch (error) {
                    opts.logger?.debug({ err: error.stack, url: previewLink }, 'error in generating thumbnail');
                }
            }
            return urlInfo;
        }
    }
    catch (error) {
        if (!error.message.includes('receive a valid')) {
            throw error;
        }
    }
};
