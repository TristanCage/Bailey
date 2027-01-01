import { Boom } from '@hapi/boom';
import { proto } from '../../WAProto/index.js';
import { areJidsSameUser, getBinaryNodeChild, getBinaryNodeChildren, isHostedLidUser, isHostedPnUser, isJidBroadcast, isJidGroup, isJidMetaAI, isJidNewsletter, isJidStatusBroadcast, isLidUser, isPnBot, isPnUser, jidDecode
 } from '../WABinary/index.js';
import { unpadRandomMax16 } from './generics.js';
import { getContentType } from './messages.js';
import { aesDecryptGCM, hkdf, toMessageSecretBytes } from './crypto.js';
import { normalizeUsername } from './username.js';
export const getDecryptionJid = async (sender, repository) => {
    if (isLidUser(sender) || isHostedLidUser(sender)) {
        return sender;
    }
    const mapped = await repository.lidMapping.getLIDForPN(sender);
    return mapped || sender;
};
const storeMappingFromEnvelope = async (stanza, sender, repository, decryptionJid, logger) => {
    
    const { senderAlt } = extractAddressingContext(stanza);
    if (senderAlt && isLidUser(senderAlt) && isPnUser(sender) && decryptionJid === sender) {
        try {
            await repository.lidMapping.storeLIDPNMappings([{ lid: senderAlt, pn: sender }]);
            await repository.migrateSession(sender, senderAlt);
            logger.debug({ sender, senderAlt }, 'Stored LID mapping from envelope');
        }
        catch (error) {
            logger.warn({ sender, senderAlt, error }, 'Failed to store LID mapping');
        }
    }
};
export const NO_MESSAGE_FOUND_ERROR_TEXT = 'Message absent from node';
export const MISSING_KEYS_ERROR_TEXT = 'Key used already or never filled';

export const DECRYPTION_RETRY_CONFIG = {
    maxRetries: 3,
    baseDelayMs: 100,
    sessionRecordErrors: ['No session record', 'SessionError: No session record']
};
export const NACK_REASONS = {
    SenderReachoutTimelocked: 463,
    ParsingError: 487,
    UnrecognizedStanza: 488,
    UnrecognizedStanzaClass: 489,
    UnrecognizedStanzaType: 490,
    InvalidProtobuf: 491,
    InvalidHostedCompanionStanza: 493,
    MissingMessageSecret: 495,
    SignalErrorOldCounter: 496,
    MessageDeletedOnPeer: 499,
    UnhandledError: 500,
    UnsupportedAdminRevoke: 550,
    UnsupportedLIDGroup: 551,
    DBOperationFailed: 552,
    NackInvalidHostedCompanionStanza: 493,
    NackUnhandledError: 500,
    NackUnsupportedAdminRevoke: 550,
    NackUnsupportedLIDGroup: 551,
    NackDBOperationFailed: 552
};

export const SERVER_ERROR_CODES = {
    
    StaleGroupAddressingMode: '421',
    
    MessageAccountRestriction: '463',
    
    NewChatMessagesCapped: '475',
    
    SmaxInvalid: '479'
};

export const ACCOUNT_RESTRICTED_TEXT = 'Your account has been restricted';
export const extractAddressingContext = (stanza) => {
    let senderAlt;
    let recipientAlt;
    const sender = stanza.attrs.participant || stanza.attrs.from;
    const addressingMode = stanza.attrs.addressing_mode || (sender?.endsWith('lid') ? 'lid' : 'pn');
    if (addressingMode === 'lid') {
        
        
        senderAlt = stanza.attrs.participant_pn || stanza.attrs.sender_pn || stanza.attrs.peer_recipient_pn;
        recipientAlt = stanza.attrs.recipient_pn;
    }
    else {
        
        
        senderAlt = stanza.attrs.participant_lid || stanza.attrs.sender_lid || stanza.attrs.peer_recipient_lid;
        recipientAlt = stanza.attrs.recipient_lid;
    }
    return {
        addressingMode,
        senderAlt,
        recipientAlt
    };
};

export function decodeMessageNode(stanza, meId, meLid) {
    let msgType;
    let chatId;
    let author;
    let fromMe = false;
    const msgId = stanza.attrs.id;
    const from = stanza.attrs.from;
    const participant = stanza.attrs.participant;
    const recipient = stanza.attrs.recipient;
    if (!msgId) {
        throw new Boom('Invalid message stanza: missing id attribute', { data: stanza });
    }
    if (!from) {
        throw new Boom('Invalid message stanza: missing from attribute', { data: stanza });
    }
    const addressingContext = extractAddressingContext(stanza);
    const isMe = (jid) => areJidsSameUser(jid, meId);
    const isMeLid = (jid) => areJidsSameUser(jid, meLid);
    if (isPnUser(from) || isLidUser(from) || isHostedLidUser(from) || isHostedPnUser(from)) {
        if (recipient && !isJidMetaAI(recipient)) {
            if (!isMe(from) && !isMeLid(from)) {
                throw new Boom('receipient present, but msg not from me', { data: stanza });
            }
            if (isMe(from) || isMeLid(from)) {
                fromMe = true;
            }
            chatId = recipient;
        }
        else {
            
            
            
            if (isMe(from) || isMeLid(from)) {
                fromMe = true;
            }
            chatId = from;
        }
        msgType = 'chat';
        author = from;
    }
    else if (isJidGroup(from)) {
        if (!participant) {
            throw new Boom('No participant in group message');
        }
        if (isMe(participant) || isMeLid(participant)) {
            fromMe = true;
        }
        msgType = 'group';
        author = participant;
        chatId = from;
    }
    else if (isJidBroadcast(from)) {
        if (!participant) {
            throw new Boom('No participant in group message');
        }
        
        
        const isParticipantMe = isMe(participant) || isMeLid(participant);
        if (isJidStatusBroadcast(from)) {
            msgType = isParticipantMe ? 'direct_peer_status' : 'other_status';
        }
        else {
            msgType = isParticipantMe ? 'peer_broadcast' : 'other_broadcast';
        }
        fromMe = isParticipantMe;
        chatId = from;
        author = participant;
    }
    else if (isJidNewsletter(from)) {
        msgType = 'newsletter';
        chatId = from;
        author = from;
        if (isMe(from) || isMeLid(from)) {
            fromMe = true;
        }
    }
    else {
        throw new Boom('Unknown message type', { data: stanza });
    }
    const pushname = stanza?.attrs?.notify;
    
    
    const selfChatAlt = isLidUser(chatId) || isHostedLidUser(chatId) ? stanza.attrs.peer_recipient_pn : stanza.attrs.peer_recipient_lid;
    const remoteJidAlt = isJidGroup(chatId)
        ? undefined
        : fromMe && msgType === 'chat'
            ? selfChatAlt
            : addressingContext.senderAlt;
    
    
    
    
    const isStatusMessage = msgType === 'direct_peer_status' || msgType === 'other_status';
    const remoteJidUsername = msgType === 'chat'
        ? (normalizeUsername(fromMe ? stanza.attrs.peer_recipient_username : stanza.attrs.username) ??
            normalizeUsername(stanza.attrs.peer_recipient_username || stanza.attrs.recipient_username))
        : undefined;
    const participantUsername = participant
        ? normalizeUsername(isStatusMessage ? stanza.attrs.username || stanza.attrs.participant_username : stanza.attrs.participant_username)
        : undefined;
    const metaNode = getBinaryNodeChild(stanza, 'meta');
    
    
    const isGroupStatus = msgType === 'group' && (stanza.tag === 'status' || metaNode?.attrs.is_group_status === 'true');
    const key = {
        remoteJid: chatId,
        remoteJidAlt,
        remoteJidUsername,
        fromMe,
        id: msgId,
        participant,
        
        
        participantAlt: isJidGroup(chatId) || isJidBroadcast(chatId) ? addressingContext.senderAlt : undefined,
        participantUsername,
        addressingMode: addressingContext.addressingMode,
        ...(msgType === 'newsletter' && stanza.attrs.server_id ? { server_id: stanza.attrs.server_id } : {}),
        ...(isGroupStatus ? { isGroupStatus: true } : {})
    };
    const botNode = getBinaryNodeChild(stanza, 'bot');
    const fullMessage = {
        key,
        category: stanza.attrs.category,
        messageTimestamp: +stanza.attrs.t,
        pushName: pushname,
        broadcast: isJidBroadcast(from),
        botInfo: botNode ? {
            editType: botNode.attrs.edit,
            editTargetId: botNode.attrs.edit_target_id,
            editSenderTimestampMs: +botNode.attrs.sender_timestamp_ms
        } : undefined,
        metaInfo: metaNode ? {
            targetId: metaNode.attrs.target_id,
            targetSenderJid: metaNode.attrs.target_sender_jid,
            targetChatJid: metaNode.attrs.target_chat_jid
        } : undefined
    };
    if (key.fromMe) {
        fullMessage.status = proto.WebMessageInfo.Status.SERVER_ACK;
    }
    
    
    if (isStatusMessage && metaNode?.attrs.status_mentioned === 'true') {
        fullMessage.isMentionedInStatus = true;
    }
    return {
        fullMessage,
        author,
        sender: msgType === 'chat' ? author : chatId
    };
}
export const decryptMessageNode = (stanza, meId, meLid, repository, config) => {
    const { logger } = config;
    const { fullMessage, author, sender } = decodeMessageNode(stanza, meId, meLid);
    
    
    
    
    const sessionScope = getBinaryNodeChild(stanza, 'meta')?.attrs.session_scope === 'status' &&
        (isJidStatusBroadcast(fullMessage.key.remoteJid) || !!fullMessage.key.isGroupStatus) &&
        !isHostedPnUser(author) &&
        !isHostedLidUser(author) &&
        !isPnBot(author) &&
        !isJidMetaAI(author)
        ? 'status'
        : undefined;
    return {
        fullMessage,
        category: stanza.attrs.category,
        author,
        sessionScope,
        async decrypt() {
            let decryptables = 0;
            let hasEmptySkmsg = false;
            if (Array.isArray(stanza.content)) {
                const decryptNodes = [...stanza.content];
                const participantsNode = getBinaryNodeChild(stanza, 'participants');
                if (participantsNode && isJidGroup(fullMessage.key.remoteJid)) {
                    const ownJids = [meId, meLid].filter(Boolean);
                    const matchesOwnDevice = (jid) => {
                        if (!jid) return false;
                        const target = jidDecode(jid);
                        if (!target) return false;
                        return ownJids.some((own) => {
                            const ownDecoded = jidDecode(own);
                            return ownDecoded && ownDecoded.user === target.user && (ownDecoded.device ?? 0) === (target.device ?? 0);
                        });
                    };
                    for (const toNode of getBinaryNodeChildren(participantsNode, 'to')) {
                        if (!matchesOwnDevice(toNode.attrs?.jid)) continue;
                        for (const child of (Array.isArray(toNode.content) ? toNode.content : [])) {
                            if (child.tag === 'enc' && child.content instanceof Uint8Array) {
                                decryptNodes.push(child);
                            }
                        }
                    }
                }
                for (const { tag, attrs, content } of decryptNodes) {
                    if (tag === 'verified_name' && content instanceof Uint8Array) {
                        const cert = proto.VerifiedNameCertificate.decode(content);
                        const details = proto.VerifiedNameCertificate.Details.decode(cert.details);
                        fullMessage.verifiedBizName = details.verifiedName;
                    }
                    if (tag === 'unavailable' && attrs.type === 'view_once') {
                        fullMessage.key.isViewOnce = true; 
                        fullMessage.key.viewOnceStubType = attrs.type;
                    }
                    if (attrs.count && tag === 'enc') {
                        fullMessage.retryCount = Number(attrs.count);
                    }
                    if (tag !== 'enc' && tag !== 'plaintext') {
                        continue;
                    }
                    if (tag === 'enc' && attrs.type === 'skmsg' && (!content || content.length === 0)) {
                        hasEmptySkmsg = true;
                        continue;
                    }
                    if (!(content instanceof Uint8Array)) {
                        continue;
                    }
                    decryptables += 1;
                    let msgBuffer;
                    const decryptionJid = await getDecryptionJid(author, repository);
                    if (tag !== 'plaintext') {
                        
                        await storeMappingFromEnvelope(stanza, author, repository, decryptionJid, logger);
                    }
                    try {
                        const e2eType = tag === 'plaintext' ? 'plaintext' : attrs.type;
                        switch (e2eType) {
                            case 'skmsg':
                                msgBuffer = await repository.decryptGroupMessage({
                                    group: sender,
                                    authorJid: decryptionJid,
                                    msg: content
                                });
                                break;
                            case 'pkmsg':
                            case 'msg':
                                msgBuffer = await repository.decryptMessage({
                                    jid: decryptionJid,
                                    type: e2eType,
                                    ciphertext: content,
                                    
                                    stateless: e2eType === 'pkmsg' && attrs.state === 'false',
                                    ...(sessionScope ? { scope: sessionScope } : {})
                                });
                                break;
                            case 'msmsg':
                                if (fullMessage.metaInfo?.targetId) {
                                    const targetMsg = await config.getMessage({ id: fullMessage.metaInfo.targetId, remoteJid: fullMessage.key.remoteJid });
                                    const messageSecret = toMessageSecretBytes(targetMsg?.messageContextInfo?.messageSecret);
                                    if (messageSecret) {
                                        const targetSenderJid = fullMessage.metaInfo.targetSenderJid || (fullMessage.key.fromMe ? meLid || meId : author);
                                        const botMsgSecret = await hkdf(messageSecret, 32, { info: 'Bot Message' });
                                        const msgID = fullMessage.botInfo?.editTargetId || fullMessage.key.id;
                                        const useCaseSecret = Buffer.concat([
                                            Buffer.from(msgID),
                                            Buffer.from(targetSenderJid),
                                            Buffer.from(author),
                                            Buffer.from('')
                                        ]);
                                        const botMsgKey = await hkdf(botMsgSecret, 32, { info: useCaseSecret.toString('latin1') });
                                        const additionalData = Buffer.concat([
                                            Buffer.from(msgID),
                                            Buffer.from('\x00'),
                                            Buffer.from(author)
                                        ]);
                                        const msMsg = proto.MessageSecretMessage.decode(content);
                                        msgBuffer = aesDecryptGCM(msMsg.encPayload, botMsgKey, msMsg.encIv, additionalData);
                                    }
                                    else {
                                        throw new Error('Message secret not found for msmsg');
                                    }
                                }
                                else {
                                    throw new Error('targetId missing for msmsg');
                                }
                                break;
                            case 'plaintext':
                                msgBuffer = content;
                                break;
                            default:
                                throw new Error(`Unknown e2e type: ${e2eType}`);
                        }
                        let msg = proto.Message.decode(e2eType !== 'plaintext' ? unpadRandomMax16(msgBuffer) : msgBuffer);
                        if (msg.deviceSentMessage?.message) {
                            const innerMessage = msg.deviceSentMessage.message;
                            const outerContext = msg.messageContextInfo;
                            msg = {
                                ...innerMessage,
                                messageContextInfo: {
                                    ...outerContext,
                                    ...innerMessage.messageContextInfo
                                }
                            };
                        }
                        if (msg.senderKeyDistributionMessage) {
                            
                            try {
                                await repository.processSenderKeyDistributionMessage({
                                    authorJid: author,
                                    item: msg.senderKeyDistributionMessage
                                });
                            }
                            catch (err) {
                                logger.error({ key: fullMessage.key, err }, 'failed to process sender key distribution message');
                            }
                        }
                        if (fullMessage.message) {
                            Object.assign(fullMessage.message, msg);
                        }
                        else {
                            fullMessage.message = msg;
                        }
                        const viewOnceInner = msg.viewOnceMessage?.message || msg.viewOnceMessageV2?.message || msg.viewOnceMessageV2Extension?.message;
                        if (viewOnceInner?.imageMessage?.viewOnce || viewOnceInner?.videoMessage?.viewOnce || viewOnceInner?.audioMessage?.viewOnce) {
                            fullMessage.key.isViewOnce = true;
                        }
                    }
                    catch (err) {
                        const errorContext = {
                            key: fullMessage.key,
                            err,
                            messageType: tag === 'plaintext' ? 'plaintext' : attrs.type,
                            sender,
                            author,
                            isSessionRecordError: isSessionRecordError(err)
                        };
                        logger.error(errorContext, 'failed to decrypt message');
                        fullMessage.messageStubType = proto.WebMessageInfo.StubType.CIPHERTEXT;
                        fullMessage.messageStubParameters = [err.message.toString()];
                    }
                }
            }
            if (!decryptables && !fullMessage.key?.isViewOnce) {
                if (hasEmptySkmsg) {
                    fullMessage.groupDirectHidden = true;
                }
                else {
                    fullMessage.messageStubType = proto.WebMessageInfo.StubType.CIPHERTEXT;
                    fullMessage.messageStubParameters = [NO_MESSAGE_FOUND_ERROR_TEXT];
                }
            }
        }
    };
};

function isSessionRecordError(error) {
    const errorMessage = error?.message || error?.toString() || '';
    return DECRYPTION_RETRY_CONFIG.sessionRecordErrors.some(errorPattern => errorMessage.includes(errorPattern));
}
