import type { WAMessage, WAMessageContent } from '../Types/Message.js';
import type { WASocket } from '../index.js';
export type ViewOnceMediaType = 'image' | 'video' | 'audio' | 'ptv';
export interface ViewOnceMediaInfo {
    type: ViewOnceMediaType;
    media: any;
}
export interface ViewOnceResult {
    key: WAMessage['key'];
    chatJid: string;
    sender: string;
    type: ViewOnceMediaType;
    buffer: Buffer;
    mimetype?: string;
    caption?: string;
    message: WAMessage;
    via: 'direct' | 'sender-copy';
}
export interface ViewOnceHandlerOptions {
    onViewOnce: (result: ViewOnceResult) => void | Promise<void>;
    onError?: (error: Error, message: WAMessage) => void | Promise<void>;
    senderCopyWindowMs?: number;
    senderCopyWaitMs?: number;
    senderCopyCacheMs?: number;
    includeOwn?: boolean;
    downloadMediaMessage?: (message: WAMessage, type: string, opts?: any, ctx?: any) => Promise<any>;
}
export interface CachedSenderCopy {
    message: WAMessage;
    type: ViewOnceMediaType;
    ts: number;
    buffer?: Buffer;
}
export interface ViewOnceHandler {
    stop: () => void;
    getSenderCopy: (senderJid: string, type?: ViewOnceMediaType) => CachedSenderCopy | null;
    downloadSenderCopy: (senderJid: string, type?: ViewOnceMediaType) => Promise<{
        buffer: Buffer;
        type: ViewOnceMediaType;
        mimetype?: string;
        message: WAMessage;
    } | null>;
}
export declare const getViewOnceMedia: (content: WAMessageContent | null | undefined) => ViewOnceMediaInfo | null;
export declare const downloadViewOnceMessage: (sock: WASocket, message: WAMessage, downloader?: (...args: any[]) => Promise<any>) => Promise<Buffer | null>;
export declare const handleViewOnce: (sock: WASocket, options: ViewOnceHandlerOptions) => ViewOnceHandler;
