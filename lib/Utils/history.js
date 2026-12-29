import { Boom } from '@hapi/boom';
import { pipeline } from 'stream/promises';
import { promisify } from 'util';
import { createInflate, inflate } from 'zlib';
import { proto } from '../../WAProto/index.js';
import { WAMessageStubType } from '../Types/index.js';
import { isHostedLidUser, isHostedPnUser, isJidGroup, isJidStatusBroadcast, isLidUser, isPnUser, STORIES_JID } from '../WABinary/index.js';
import { toNumber } from './generics.js';
import { normalizeMessageContent } from './messages.js';
import { downloadContentFromMessage } from './messages-media.js';
const inflatePromise = promisify(inflate);
export const HISTORY_MAX_INFLATED_BYTES = 256 * 1024 * 1024;
const tooLarge = () => new Boom('history sync inflates beyond the size limit', { statusCode: 413 });
const inflateInline = (payload, maxOutputLength) => inflatePromise(payload, { maxOutputLength }).catch(err => {
    throw err?.code === 'ERR_BUFFER_TOO_LARGE' ? tooLarge() : err;
});
const extractPnFromMessages = (messages) => {
    for (const msgItem of messages) {
        const message = msgItem.message;
        
        
        if (!message?.key?.fromMe || !message.userReceipt?.length) {
            continue;
        }
        const userJid = message.userReceipt[0]?.userJid;
        if (userJid && (isPnUser(userJid) || isHostedPnUser(userJid))) {
            return userJid;
        }
    }
    return undefined;
};
export const downloadHistory = async (msg, options, host, maxInflatedBytes = HISTORY_MAX_INFLATED_BYTES) => {
    const stream = await downloadContentFromMessage(msg, 'md-msg-hist', { options, host });
    
    
    const inflater = createInflate();
    const chunks = [];
    let size = 0;
    inflater.on('data', (chunk) => {
        size += chunk.length;
        if (size > maxInflatedBytes) inflater.destroy(tooLarge());
        else chunks.push(chunk);
    });
    await pipeline(stream, inflater);
    const buffer = Buffer.concat(chunks);
    const syncData = proto.HistorySync.decode(buffer);
    return syncData;
};
export const processHistoryMessage = (item, logger, { includeStatuses = false } = {}) => {
    const messages = [];
    const contacts = [];
    const chats = [];
    const lidPnMappings = [];
    const tcTokens = [];
    logger?.trace({ progress: item.progress }, 'processing history of type ' + item.syncType?.toString());
    
    for (const m of item.phoneNumberToLidMappings || []) {
        if (m.lidJid && m.pnJid) {
            lidPnMappings.push({ lid: m.lidJid, pn: m.pnJid });
        }
    }
    switch (item.syncType) {
        case proto.HistorySync.HistorySyncType.INITIAL_BOOTSTRAP:
        case proto.HistorySync.HistorySyncType.RECENT:
        case proto.HistorySync.HistorySyncType.FULL:
        case proto.HistorySync.HistorySyncType.ON_DEMAND:
            for (const chat of item.conversations) {
                contacts.push({
                    id: chat.id,
                    name: chat.displayName || chat.name || chat.username || undefined,
                    username: chat.username || undefined,
                    lid: chat.lidJid || chat.accountLid || undefined,
                    phoneNumber: chat.pnJid || undefined
                });
                const chatId = chat.id;
                const isLid = isLidUser(chatId) || isHostedLidUser(chatId);
                const isPn = isPnUser(chatId) || isHostedPnUser(chatId);
                if (isLid && chat.pnJid) {
                    lidPnMappings.push({ lid: chatId, pn: chat.pnJid });
                }
                else if (isPn && chat.lidJid) {
                    lidPnMappings.push({ lid: chat.lidJid, pn: chatId });
                }
                else if (isLid && !chat.pnJid) {
                    
                    const pnFromReceipt = extractPnFromMessages(chat.messages || []);
                    if (pnFromReceipt) {
                        lidPnMappings.push({ lid: chatId, pn: pnFromReceipt });
                    }
                }
                if (chat.tcToken) {
                    tcTokens.push({
                        jid: chatId,
                        token: chat.tcToken,
                        timestamp: toNumber(chat.tcTokenTimestamp || 0),
                        senderTimestamp: toNumber(chat.tcTokenSenderTimestamp || 0)
                    });
                }
                const msgs = chat.messages || [];
                delete chat.messages;
                for (const item of msgs) {
                    const message = item.message;
                    
                    
                    
                    if (!message.key.participant && message.participant && (isJidGroup(chatId) || isJidStatusBroadcast(chatId))) {
                        message.key.participant = message.participant;
                    }
                    if (message.key.fromMe && message.originalSelfAuthorUserJidString) {
                        message.key.participant = message.originalSelfAuthorUserJidString;
                    }
                    messages.push(message);
                    if (!chat.messages?.length) {
                        
                        chat.messages = [{ message }];
                    }
                    if (!message.key.fromMe && !chat.lastMessageRecvTimestamp) {
                        chat.lastMessageRecvTimestamp = toNumber(message.messageTimestamp);
                    }
                    if ((message.messageStubType === WAMessageStubType.BIZ_PRIVACY_MODE_TO_BSP ||
                        message.messageStubType === WAMessageStubType.BIZ_PRIVACY_MODE_TO_FB) &&
                        message.messageStubParameters?.[0]) {
                        contacts.push({
                            id: message.key.participant || message.key.remoteJid,
                            verifiedName: message.messageStubParameters?.[0]
                        });
                    }
                }
                chats.push(chat);
            }
            break;
        case proto.HistorySync.HistorySyncType.PUSH_NAME:
            for (const c of item.pushnames) {
                contacts.push({ id: c.id, notify: c.pushname });
            }
            break;
        case proto.HistorySync.HistorySyncType.INITIAL_STATUS_V3: {
            
            if (!includeStatuses) {
                break;
            }
            
            
            const statuses = [...(item.statusV3Messages || [])].sort((a, b) => toNumber(a.messageTimestamp) - toNumber(b.messageTimestamp));
            for (const status of statuses) {
                
                
                
                if (!status.key?.id || !status.message || status.message.deviceSentMessage) {
                    continue;
                }
                const message = status;
                if (message.key.fromMe) {
                    
                    if (message.originalSelfAuthorUserJidString) {
                        message.key.participant = message.originalSelfAuthorUserJidString;
                    }
                }
                else {
                    
                    
                    const participant = message.key.participant || message.participant;
                    if (!participant || participant === '0@s.whatsapp.net') {
                        continue;
                    }
                    message.key.participant = participant;
                }
                message.key.remoteJid = STORIES_JID;
                messages.push(message);
            }
            break;
        }
    }
    return {
        chats,
        contacts,
        messages,
        lidPnMappings,
        tcTokens,
        
        
        
        nctSalt: item.nctSalt || undefined,
        
        
        companionMetaNonce: item.companionMetaNonce || undefined,
        pastParticipants: item.pastParticipants,
        syncType: item.syncType,
        progress: item.progress
    };
};
export const downloadAndProcessHistorySyncNotification = async (msg, options, logger, processOptions, maxInflatedBytes = HISTORY_MAX_INFLATED_BYTES) => {
    let historyMsg;
    if (msg.initialHistBootstrapInlinePayload) {
        historyMsg = proto.HistorySync.decode(await inflateInline(msg.initialHistBootstrapInlinePayload, maxInflatedBytes));
    }
    else {
        historyMsg = await downloadHistory(msg, options, undefined, maxInflatedBytes);
    }
    return processHistoryMessage(historyMsg, logger, processOptions);
};
export const getHistoryMsg = (message) => {
    const normalizedContent = !!message ? normalizeMessageContent(message) : undefined;
    const anyHistoryMsg = normalizedContent?.protocolMessage?.historySyncNotification;
    return anyHistoryMsg;
};

export const shouldDeleteHistorySyncBlob = (notification) => !notification.initialHistBootstrapInlinePayload?.length &&
    !!notification.directPath &&
    !!notification.fileEncSha256?.length;
