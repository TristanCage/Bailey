import NodeCache from '@cacheable/node-cache';
import { randomBytes, randomUUID } from 'crypto';
import { unlink } from 'fs/promises';
import { Boom } from '@hapi/boom';
import { proto } from '../../WAProto/index.js';
import { DEFAULT_CACHE_TTLS, DEFAULT_ORIGIN, BIZ_BOT_SUPPORT_PAYLOAD, BOT_RENDERING_CONFIG_METADATA, MEDIA_PATH_MAP, WA_DEFAULT_EPHEMERAL } from '../Defaults/index.js';
import { aggregateMessageKeysNotFromMe, assertMediaContent, assertMeId, assertSessionsSkippingRefused, bindWaitForEvent, buildTcTokenFromJid, resolveIssuanceJid, decryptMediaRetryData, DEF_MEDIA_HOST, downloadContentFromMessage, encryptedStream, encodeNewsletterMessage, encodeSignedDeviceIdentity, encodeWAMessage, encryptMediaRetryRequest, extractDeviceJids, generateCsToken, generateMessageIDV2, generateParticipantHashV2, generateWAMessage, generateWAMessageFromContent, getBizBinaryNode, getBizNodeForMessage, buildChatThemeProtocolMessage, buildClearThemeSetting, buildCustomImageSetting, buildSolidColorSetting, buildThemeSetting, getMediaType, getRawMediaUploadData, getStatusCodeForMediaRetry, getUrlFromDirectPath, getWANewsletterUploadToServer, getWAUploadToServer, isTcTokenExpired, isViewOnceMessage, makeRecentStatusCache, MessageRetryManager, normalizeMessageContent, parseAndInjectE2ESessions, patchInteractiveMessageForDevice, prepareNewsletterMedia, prepareWAMessageMedia, removeRefusedRecipients, resolveTcTokenJid, shouldSendNewTcToken, toBuffer, toPhashDeviceString, unixTimestampSeconds } from '../Utils/index.js';
import { getUrlInfo } from '../Utils/link-preview.js';
import { makeKeyedMutex, makeMutex } from '../Utils/make-mutex.js';
import { getMessageReportingToken, shouldIncludeReportingToken } from '../Utils/reporting-utils.js';
import { areJidsSameUser, getBinaryNodeChild, getBinaryNodeChildren, isHostedLidUser, isHostedPnUser, isJidGroup, isJidMetaAI, isJidStatusBroadcast, isLidUser, isPnUser, jidDecode, jidEncode, jidNormalizedUser, S_WHATSAPP_NET } from '../WABinary/index.js';
import { USyncQuery, USyncUser } from '../WAUSync/index.js';
import { sendGroupStatus as sendGroupStatusHelper } from '../GroupStatus/index.js';
import { sendChannelStatus as sendChannelStatusHelper } from '../ChannelStatus/index.js';
import { sendStickerPack as sendStickerPackHelper } from '../StickerPack/index.js';
import { sendWhatsAppFlow as sendWhatsAppFlowHelper } from '../Flows/index.js';
import { sendRichResponse as sendRichResponseHelper } from '../RichMessages/index.js';
import {
    reportSpam as reportSpamHelper,
    reportContact as reportContactHelper,
    reportGroup as reportGroupHelper,
    reportUser as reportUserHelper,
    reportMessage as reportMessageHelper,
    reportAndBlockUser as reportAndBlockUserHelper,
    getReportingInfoStore
} from '../SpamReport/index.js';
import { makeNewsletterSocket } from './newsletter.js';
import { sendScheduledMessage as sendScheduledMessageHelper, unscheduleMessage as unscheduleMessageHelper } from '../ScheduledMessages/index.js';
import { sendA2UI as sendA2UIHelper, sendA2UIMessage as sendA2UIMessageHelper } from '../A2UI/index.js';
import { sendRichLayout as sendRichLayoutHelper } from '../RichMessages/layouts.js';
import { sendStatus as sendStatusHelper } from '../Status/index.js';
import { sendVerticalAlbum as sendVerticalAlbumHelper, sendGridImage as sendGridImageHelper, sendVideoGrid as sendVideoGridHelper } from '../GridMessages/index.js';
import { sendPersonalGroupMessage as sendPersonalGroupMessageHelper } from '../GroupPersonal/index.js';
import { BotCapabilityType, buildBotRichResponse } from '../Utils/bot-capabilities.js';
import { captureUnifiedResponse, generateCodeBlockContent, generateLatexContent, generateListContent, generateRichAIResponseContent, generateTableContent, generateUnifiedResponseContent } from '../Utils/message-composer.js';
import { prepareMetaA2UIMessage } from '../Utils/meta-a2ui.js';
import { attachBotVerificationProofs, buildRichLabelMessage, hasVerifiableProofs, normalizeLocationButtonCardThumbnail, normalizeUnifiedThemedMessageContent, prepareA2UICommandMenu, prepareA2UIMessage, prepareAIRichCommandMenu, prepareBotPttTranscriptMessage, prepareBotPromptSuggestionsMessage, prepareBotSourcesMessage, prepareCopyToClipboardMessage, prepareGridImageMessage, prepareHtmlMessage, prepareInstagramProfileMessage, prepareInteractiveContactCardMessage, prepareLocationButtonCardMessage, prepareMenuButtonCardMessage, prepareRichDynamicMediaMessage, prepareRichGenerationMessage, prepareRichHtmlMessage, prepareRichImageMessage, prepareRichLinkMessage, prepareRichMapMessage, prepareRichMediaMessage, prepareRichMenuMessage, prepareRichQuoteMessage, prepareRichQuizMessage, prepareRichResponseMessage, prepareRichTextMessage, prepareSocialEntityMessage, prepareSocialProfileMessage, prepareUnifiedResponseMessage, prepareVerticalAlbumMessage, prepareVideoGridMessage } from '../Utils/rich-message-utils.js';
import { META_AI_BOT_JID, collectMetaAIBotParticipantJids, isMetaAIBotResponse } from './aigroups.js';

const recentStatusCaches = new WeakMap();
const recentStatusCacheOf = (creds) => {
    let cache = recentStatusCaches.get(creds);
    if (!cache) {
        cache = makeRecentStatusCache();
        recentStatusCaches.set(creds, cache);
    }
    return cache;
};

const withStatusSetting = (nodes, setting) => {
    const at = nodes.findIndex(node => node.tag === 'meta');
    if (at < 0) {
        return [...nodes, { tag: 'meta', attrs: { status_setting: setting } }];
    }
    const meta = nodes[at];
    return [...nodes.slice(0, at), { ...meta, attrs: { ...meta.attrs, status_setting: setting } }, ...nodes.slice(at + 1)];
};

const editAttributeOf = (message) => {
    const content = normalizeMessageContent(message);
    const protocol = content?.protocolMessage;
    if (protocol?.type === proto.Message.ProtocolMessage.Type.REVOKE) {
        return isJidGroup(protocol.key?.remoteJid || undefined) && protocol.key?.fromMe === false ? '8' : '7';
    }
    if (protocol?.type === proto.Message.ProtocolMessage.Type.MESSAGE_EDIT) {
        return '1';
    }
    if (content?.pinInChatMessage) {
        return '2';
    }
    return undefined;
};
export const makeMessagesSocket = (config) => {
    const { logger, linkPreviewImageThumbnailWidth, generateHighQualityLinkPreview, options: httpRequestOptions, patchMessageBeforeSending, cachedGroupMetadata, enableRecentMessageCache, maxMsgRetryCount } = config;
    const sock = makeNewsletterSocket(config);
    const { ev, authState, messageMutex, signalRepository, upsertMessage, query, fetchPrivacySettings, sendNode, groupMetadata, groupToggleEphemeral } = sock;
    const userDevicesCache = config.userDevicesCache ||
        new NodeCache({
            stdTTL: DEFAULT_CACHE_TTLS.USER_DEVICES,
            useClones: false
        });
    
    const devicesMutex = makeMutex();
    const peerSessionsCache = new NodeCache({
        stdTTL: DEFAULT_CACHE_TTLS.USER_DEVICES,
        useClones: false
    });
    
    
    
    
    const tcTokenSenderTsCache = new NodeCache({
        stdTTL: 4 * 604800,
        useClones: false
    });
    
    const messageRetryManager = enableRecentMessageCache
        ? new MessageRetryManager(logger, maxMsgRetryCount, recentStatusCacheOf(authState.creds))
        : null;
    
    const encryptionMutex = makeKeyedMutex();
    let mediaConn;
    
    let mediaHost = DEF_MEDIA_HOST;
    const refreshMediaConn = async (forceGet = false) => {
        
        const media = await mediaConn?.catch(() => undefined);
        if (!media || forceGet || new Date().getTime() - media.fetchDate.getTime() > media.ttl * 1000) {
            mediaConn = (async () => {
                const result = await query({
                    tag: 'iq',
                    attrs: {
                        type: 'set',
                        xmlns: 'w:m',
                        to: S_WHATSAPP_NET
                    },
                    content: [{ tag: 'media_conn', attrs: {} }]
                });
                const mediaConnNode = getBinaryNodeChild(result, 'media_conn');
                
                const node = {
                    hosts: getBinaryNodeChildren(mediaConnNode, 'host').map(({ attrs }) => ({
                        hostname: attrs.hostname,
                        maxContentLengthBytes: +attrs.maxContentLengthBytes
                    })),
                    auth: mediaConnNode.attrs.auth,
                    ttl: +mediaConnNode.attrs.ttl,
                    fetchDate: new Date()
                };
                logger.debug('fetched media conn');
                if (node.hosts[0]) {
                    mediaHost = node.hosts[0].hostname;
                }
                return node;
            })();
        }
        return mediaConn;
    };
    
    const sendReceipt = async (jid, participant, messageIds, type, stanzaClass) => {
        if (!messageIds || messageIds.length === 0) {
            throw new Boom('missing ids in receipt');
        }
        const node = {
            tag: 'receipt',
            attrs: {
                id: messageIds[0]
            }
        };
        const isReadReceipt = type === 'read' || type === 'read-self';
        if (isReadReceipt) {
            node.attrs.t = unixTimestampSeconds().toString();
        }
        if (type === 'sender' && (isPnUser(jid) || isLidUser(jid))) {
            node.attrs.recipient = jid;
            node.attrs.to = participant;
        }
        else {
            node.attrs.to = jid;
            if (participant) {
                node.attrs.participant = participant;
            }
        }
        
        
        
        if (type === 'read' &&
            isJidStatusBroadcast(jid) &&
            participant &&
            isLidUser(participant) &&
            sock.serverProps.lidStatusNonSoakedClientSupport) {
            const pn = await signalRepository.lidMapping.getPNForLID(jidNormalizedUser(participant));
            if (pn) {
                node.attrs.peer_participant_pn = jidNormalizedUser(pn);
            }
            else {
                logger.debug({ participant }, 'no PN known for status LID; receipt sent without peer_participant_pn');
            }
        }
        
        
        
        const receiptClass = stanzaClass ?? (isJidStatusBroadcast(jid) ? 'status' : undefined);
        if (receiptClass) {
            node.attrs.class = receiptClass;
        }
        if (type) {
            node.attrs.type = type;
        }
        const remainingMessageIds = messageIds.slice(1);
        if (remainingMessageIds.length) {
            node.content = [
                {
                    tag: 'list',
                    attrs: {},
                    content: remainingMessageIds.map(id => ({
                        tag: 'item',
                        attrs: { id }
                    }))
                }
            ];
        }
        logger.debug({ attrs: node.attrs, messageIds }, 'sending receipt for messages');
        await sendNode(node);
    };
    
    const sendReceipts = async (keys, type) => {
        
        
        const groupStatusKeys = keys.filter(key => key.isGroupStatus);
        const otherKeys = groupStatusKeys.length ? keys.filter(key => !key.isGroupStatus) : keys;
        for (const { jid, participant, messageIds } of aggregateMessageKeysNotFromMe(otherKeys)) {
            await sendReceipt(jid, participant, messageIds, type);
        }
        for (const { jid, participant, messageIds } of aggregateMessageKeysNotFromMe(groupStatusKeys)) {
            await sendReceipt(jid, participant, messageIds, type, 'status');
        }
    };
    
    const readMessages = async (keys) => {
        const privacySettings = await fetchPrivacySettings();
        
        const readType = privacySettings.readreceipts === 'all' ? 'read' : 'read-self';
        
        const groupStatusKeys = keys.filter(key => key.isGroupStatus);
        await sendReceipts(groupStatusKeys.length ? keys.filter(key => !key.isGroupStatus) : keys, readType);
        if (groupStatusKeys.length) {
            await sendReceipts(groupStatusKeys, 'read');
        }
    };
    
    const getUSyncDevices = async (jids, useCache, ignoreZeroDevices) => {
        const deviceResults = [];
        if (!useCache) {
            logger.debug('not using cache for devices');
        }
        const toFetch = [];
        const jidsWithUser = jids
            .map(jid => {
            const decoded = jidDecode(jid);
            const user = decoded?.user;
            const device = decoded?.device;
            const isExplicitDevice = typeof device === 'number' && device >= 0;
            if (isExplicitDevice && user) {
                deviceResults.push({
                    user,
                    device,
                    jid
                });
                return null;
            }
            jid = jidNormalizedUser(jid);
            return { jid, user };
        })
            .filter(jid => jid !== null);
        let mgetDevices;
        if (useCache && userDevicesCache.mget) {
            const usersToFetch = jidsWithUser.map(j => j?.user).filter(Boolean);
            mgetDevices = await userDevicesCache.mget(usersToFetch);
        }
        const results = await Promise.all(jidsWithUser.map(async ({ jid, user }) => {
            if (useCache) {
                const devices = mgetDevices?.[user] || (userDevicesCache.mget ? undefined : await userDevicesCache.get(user));
                if (devices) {
                    const devicesWithJid = devices.map(d => ({
                        ...d,
                        jid: jidEncode(d.user, d.server, d.device)
                    }));
                    logger.trace({ user }, 'using cache for devices');
                    return devicesWithJid;
                }
            }
            return jid;
        }));
        for (const item of results) {
            if (typeof item === 'string') {
                toFetch.push(item);
            }
            else {
                deviceResults.push(...item);
            }
        }
        if (!toFetch.length) {
            return deviceResults;
        }
        const requestedLidUsers = new Set();
        for (const jid of toFetch) {
            if (isLidUser(jid) || isHostedLidUser(jid)) {
                const user = jidDecode(jid)?.user;
                if (user)
                    requestedLidUsers.add(user);
            }
        }
        const query = new USyncQuery().withContext('message').withDeviceProtocol().withLIDProtocol();
        for (const jid of toFetch) {
            query.withUser(new USyncUser().withId(jid)); 
        }
        const result = await sock.executeUSyncQuery(query);
        if (result) {
            
            const lidResults = result.list.filter(a => !!a.lid);
            if (lidResults.length > 0) {
                logger.trace('Storing LID maps from device call');
                await signalRepository.lidMapping.storeLIDPNMappings(lidResults.map(a => ({ lid: a.lid, pn: a.id })));
                
                try {
                    const lids = lidResults.map(a => a.lid);
                    if (lids.length) {
                        await assertSessions(lids);
                    }
                }
                catch (e) {
                    logger.warn({ e, count: lidResults.length }, 'failed to assert sessions for newly mapped LIDs');
                }
            }
            const extracted = extractDeviceJids(result?.list, authState.creds.me.id, authState.creds.me.lid, ignoreZeroDevices);
            const deviceMap = {};
            for (const item of extracted) {
                deviceMap[item.user] = deviceMap[item.user] || [];
                deviceMap[item.user]?.push(item);
            }
            
            for (const [user, userDevices] of Object.entries(deviceMap)) {
                const isLidUser = requestedLidUsers.has(user);
                
                for (const item of userDevices) {
                    const finalJid = isLidUser
                        ? jidEncode(user, item.server, item.device)
                        : jidEncode(item.user, item.server, item.device);
                    deviceResults.push({
                        ...item,
                        jid: finalJid
                    });
                    logger.debug({
                        user: item.user,
                        device: item.device,
                        finalJid,
                        usedLid: isLidUser
                    }, 'Processed device with LID priority');
                }
            }
            await devicesMutex.mutex(async () => {
                if (userDevicesCache.mset) {
                    
                    await userDevicesCache.mset(Object.entries(deviceMap).map(([key, value]) => ({ key, value })));
                }
                else {
                    for (const key in deviceMap) {
                        if (deviceMap[key])
                            await userDevicesCache.set(key, deviceMap[key]);
                    }
                }
            });
            const userDeviceUpdates = {};
            for (const [userId, devices] of Object.entries(deviceMap)) {
                if (devices && devices.length > 0) {
                    userDeviceUpdates[userId] = devices.map(d => d.device?.toString() || '0');
                }
            }
            if (Object.keys(userDeviceUpdates).length > 0) {
                try {
                    await authState.keys.set({ 'device-list': userDeviceUpdates });
                    logger.debug({ userCount: Object.keys(userDeviceUpdates).length }, 'stored user device lists for bulk migration');
                }
                catch (error) {
                    logger.warn({ error }, 'failed to store user device lists');
                }
            }
        }
        return deviceResults;
    };
    
    const updateMemberLabel = (jid, memberLabel) => {
        return relayMessage(jid, {
            protocolMessage: {
                type: proto.Message.ProtocolMessage.Type.GROUP_MEMBER_LABEL_CHANGE,
                memberLabel: {
                    label: memberLabel?.slice(0, 30),
                    labelTimestamp: unixTimestampSeconds()
                }
            }
        }, {
            additionalNodes: [
                {
                    tag: 'meta',
                    attrs: {
                        tag_reason: 'user_update',
                        appdata: 'member_tag'
                    },
                    content: undefined
                }
            ]
        });
    };
    const assertSessions = async (jids, force) => {
        let didFetchNewSession = false;
        const uniqueJids = [...new Set(jids)]; 
        const jidsRequiringFetch = [];
        logger.debug({ jids }, 'assertSessions call with jids');
        const sessionsToValidate = [];
        for (const jid of uniqueJids) {
            const signalId = signalRepository.jidToSignalProtocolAddress(jid);
            const cachedSession = peerSessionsCache.get(signalId);
            if (cachedSession !== undefined) {
                if (cachedSession && !force) {
                    continue; 
                }
            }
            sessionsToValidate.push(jid);
        }
        if (sessionsToValidate.length > 0) {
            const validationResults = await signalRepository.validateSessions(sessionsToValidate);
            for (const jid of sessionsToValidate) {
                const result = validationResults[jid];
                const hasSession = !!result?.exists;
                const signalId = signalRepository.jidToSignalProtocolAddress(jid);
                peerSessionsCache.set(signalId, hasSession);
                if (hasSession && !force) {
                    continue;
                }
                jidsRequiringFetch.push(jid);
            }
        }
        if (jidsRequiringFetch.length) {
            
            const wireJids = [
                ...jidsRequiringFetch.filter(jid => !!isLidUser(jid) || !!isHostedLidUser(jid)),
                ...((await signalRepository.lidMapping.getLIDsForPNs(jidsRequiringFetch.filter(jid => !!isPnUser(jid) || !!isHostedPnUser(jid)))) || []).map(a => a.lid)
            ];
            logger.debug({ jidsRequiringFetch, wireJids }, 'fetching sessions');
            const result = await query({
                tag: 'iq',
                attrs: {
                    xmlns: 'encrypt',
                    type: 'get',
                    to: S_WHATSAPP_NET
                },
                content: [
                    {
                        tag: 'key',
                        attrs: {},
                        content: wireJids.map(jid => {
                            const attrs = { jid };
                            if (force)
                                attrs.reason = 'identity';
                            return { tag: 'user', attrs };
                        })
                    }
                ]
            });
            await parseAndInjectE2ESessions(result, signalRepository);
            didFetchNewSession = true;
            
            for (const wireJid of wireJids) {
                const signalId = signalRepository.jidToSignalProtocolAddress(wireJid);
                peerSessionsCache.set(signalId, true);
            }
        }
        return didFetchNewSession;
    };
    
    const sendPeerMessage = async (message, opts = {}) => {
        if (!authState.creds.me?.id) {
            throw new Boom('Not authenticated');
        }
        const meJid = jidNormalizedUser(authState.creds.me.id);
        return relayMessage(meJid, message, {
            additionalAttributes: {
                category: 'peer',
                push_priority: 'high_force',
                ...opts.additionalAttributes
            },
            additionalNodes: opts.additionalNodes
        });
    };
    const sendPeerDataOperationMessage = async (pdoMessage) => {
        const protocolMessage = {
            protocolMessage: {
                peerDataOperationRequestMessage: pdoMessage,
                type: proto.Message.ProtocolMessage.Type.PEER_DATA_OPERATION_REQUEST_MESSAGE
            }
        };
        return sendPeerMessage(protocolMessage, {
            
            
            additionalAttributes: { privacy_sensitive: '1' },
            additionalNodes: [{ tag: 'meta', attrs: { appdata: 'default' } }]
        });
    };
    const createParticipantNodes = async (recipientJids, message, extraAttrs, dsmMessage) => {
        if (!recipientJids.length) {
            return { nodes: [], shouldIncludeDeviceIdentity: false };
        }
        const patched = await patchMessageBeforeSending(message, recipientJids);
        const patchedMessages = Array.isArray(patched)
            ? patched
            : recipientJids.map(jid => ({ recipientJid: jid, message: patched }));
        let shouldIncludeDeviceIdentity = false;
        const meId = authState.creds.me.id;
        const meLid = authState.creds.me?.lid;
        const meLidUser = meLid ? jidDecode(meLid)?.user : null;
        const encryptionPromises = patchedMessages.map(async ({ recipientJid: jid, message: patchedMessage }) => {
            try {
                if (!jid)
                    return null;
                let msgToEncrypt = patchedMessage;
                const { user: targetUser } = jidDecode(jid);
                const { user: ownPnUser } = jidDecode(meId);
                const ownLidUser = meLidUser;
                const isOwnUser = targetUser === ownPnUser || (ownLidUser && targetUser === ownLidUser);
                const isExactSenderDevice = jid === meId || (meLid && jid === meLid);
                if (isExactSenderDevice) {
                    return null;
                }
                if (dsmMessage) {
                    if (isOwnUser) {
                        msgToEncrypt = dsmMessage;
                        logger.debug({ jid, targetUser }, 'Using DSM for own device');
                    }
                }
                msgToEncrypt = patchInteractiveMessageForDevice(msgToEncrypt, jid);
                const bytes = encodeWAMessage(msgToEncrypt);
                const mutexKey = jid;
                const node = await encryptionMutex.mutex(mutexKey, async () => {
                    const { type, ciphertext } = await signalRepository.encryptMessage({ jid, data: bytes });
                    if (type === 'pkmsg') {
                        shouldIncludeDeviceIdentity = true;
                    }
                    return {
                        tag: 'to',
                        attrs: { jid },
                        content: [
                            {
                                tag: 'enc',
                                attrs: { v: '2', type, ...(extraAttrs || {}) },
                                content: ciphertext
                            }
                        ]
                    };
                });
                return node;
            }
            catch (err) {
                logger.error({ jid, err }, 'Failed to encrypt for recipient');
                return null;
            }
        });
        const nodes = (await Promise.all(encryptionPromises)).filter(node => node !== null);
        if (recipientJids.length > 0 && nodes.length === 0) {
            throw new Boom('All encryptions failed', { statusCode: 500 });
        }
        return { nodes, shouldIncludeDeviceIdentity };
    };
    const getPrivacyTokens = async (jids, timestamp) => {
        const t = (timestamp ?? unixTimestampSeconds()).toString();
        const result = await query({
            tag: 'iq',
            attrs: {
                to: S_WHATSAPP_NET,
                type: 'set',
                xmlns: 'privacy'
            },
            content: [
                {
                    tag: 'tokens',
                    attrs: {},
                    content: jids.map(jid => ({
                        tag: 'token',
                        attrs: {
                            jid: jidNormalizedUser(jid),
                            t,
                            type: 'trusted_contact'
                        }
                    }))
                }
            ]
        });
        return result;
    };
    
    const statusFanout = async (audience, keepTargets) => {
        const { me } = authState.creds;
        const ownUsers = [me?.id, me?.lid].filter(jid => !!jid).map(jid => jidNormalizedUser(jid));
        const others = audience.filter(jid => !ownUsers.includes(jidNormalizedUser(jid)));
        if (!others.length) {
            logger.warn({ audience: audience.length }, 'status sent to none but our own devices');
        }
        let targets = others;
        if (!keepTargets) {
            try {
                const pns = others.filter(jid => isPnUser(jid) || isHostedPnUser(jid));
                const known = await signalRepository.lidMapping.getKnownLIDsForPNs(pns);
                const lidOf = new Map(known.map(({ pn, lid }) => [pn, lid]));
                targets = others.map(jid => lidOf.get(jid) ?? jid);
            }
            catch (error) {
                logger.warn({ error }, 'could not map the status audience to LIDs, sending to it as given');
            }
        }
        return [...new Set([...targets, jidNormalizedUser(me?.lid || me?.id)])];
    };
    const relayMessage = async (jid, message, { messageId: msgId, participant, additionalAttributes, additionalNodes, useUserDevicesCache, useCachedGroupMetadata, addBizAttributes, statusJidList, statusSetting }) => {
        const meId = assertMeId(authState.creds);
        const meLid = authState.creds.me?.lid;
        msgId = msgId || generateMessageIDV2(meId);
        
        const shouldLog = process.env.BAILEYS_RELAY_LOGGING === 'true' || process.env.BAILEYS_RELAY_LOGGING === '1';
        const startMs = Date.now();
        const logSteps = [];
        const addLogStep = (name) => {
            if (shouldLog)
                logSteps.push({ name, time: Date.now() - startMs });
        };
        let isCompleted = false;
        const logDetailedCycle = (status) => {
            if (!shouldLog || isCompleted)
                return;
            const totalTime = Date.now() - startMs;
            logger.error({ msgId, jid, status, totalTime, steps: logSteps }, `relayMessage ${status}`);
        };
        const timeout = shouldLog ? setTimeout(() => logDetailedCycle('timeout'), 30000) : undefined;
        addLogStep('start');
        try {
            const isRetryResend = Boolean(participant?.jid);
            const statusJid = 'status@broadcast';
            
            
            let shouldIncludeDeviceIdentity = isRetryResend && jid !== statusJid;
            let { user, server } = jidDecode(jid);
            const isPn = server === 's.whatsapp.net';
            
            
            
            
            
            const isPeerCategory = additionalAttributes?.category === 'peer';
            let peerRecipientPn;
            if (isPn && !isRetryResend && !isJidGroup(jid) && jid !== statusJid) {
                
                
                const lid = isPeerCategory
                    ? meLid && areJidsSameUser(jid, meId)
                        ? jidEncode(jidDecode(meLid).user, 'lid')
                        : undefined
                    : await signalRepository.lidMapping.getLIDForPN(jid);
                if (lid) {
                    const decoded = jidDecode(lid);
                    if (decoded) {
                        logger.debug({ pn: jid, lid }, 'translated PN to LID for message');
                        if (!isPeerCategory) {
                            peerRecipientPn = jidNormalizedUser(jid);
                        }
                        user = decoded.user;
                        server = decoded.server;
                        jid = lid;
                    }
                }
            }
            else if (server === 'lid' && !isPeerCategory && !isRetryResend) {
                const pn = await signalRepository.lidMapping.getPNForLID(jid);
                if (pn) {
                    peerRecipientPn = jidNormalizedUser(pn);
                }
            }
            addLogStep('jid_decode_and_lid_mapping');
            const isGroup = server === 'g.us';
            const isStatus = jid === statusJid;
            const isLid = server === 'lid';
            const isNewsletter = server === 'newsletter';
            const isGroupOrStatus = isGroup || isStatus;
            const finalJid = jid;
            msgId = msgId || generateMessageIDV2(meId);
            useUserDevicesCache = useUserDevicesCache !== false;
            useCachedGroupMetadata = useCachedGroupMetadata !== false && !isStatus;
            const participants = [];
            const destinationJid = !isStatus ? finalJid : statusJid;
            const binaryNodeContent = [];
            const devices = [];
            let reportingMessage;
            
            let reportingSender;
            
            let statusAudience;
            const meMsg = {
                deviceSentMessage: {
                    destinationJid,
                    message
                },
                messageContextInfo: message.messageContextInfo
            };
            const extraAttrs = {};
            if (participant) {
                if (!isGroup && !isStatus) {
                    additionalAttributes = { ...additionalAttributes, device_fanout: 'false' };
                }
                
                
                const resendEdit = editAttributeOf(message);
                if (resendEdit) {
                    additionalAttributes = { ...additionalAttributes, edit: resendEdit };
                }
                const { user: decodedUser, device } = jidDecode(participant.jid);
                devices.push({
                    user: decodedUser,
                    device,
                    jid: participant.jid
                });
            }
            await authState.keys.transaction(async () => {
                
                
                const mediaType = getEncMediaType(message) || getMediaType(getStanzaClassificationContent(message) ?? message);
                if (mediaType && ['image', 'video', 'gif', 'audio', 'ptt', 'document', 'sticker'].includes(mediaType)) {
                    extraAttrs['mediatype'] = mediaType;
                }
                if (isNewsletter) {
                    let patched = patchMessageBeforeSending ? await patchMessageBeforeSending(message, []) : message;
                    if (Array.isArray(patched)) {
                        patched = patched[0] || message;
                    }
                    
                    const normalizedContent = normalizeMessageContent(patched);
                    const mediaType = normalizedContent ? getMediaType(normalizedContent) : '';
                    let mediaHandle;
                    if (mediaType) {
                        const mediaMessage = normalizedContent[`${mediaType}Message`];
                        if (mediaMessage && typeof mediaMessage === 'object') {
                            
                            if (mediaMessage.mediaKey) {
                                const stream = await downloadContentFromMessage(mediaMessage, mediaType);
                                const buffer = await toBuffer(stream);
                                const { message: converted, handle } = await prepareNewsletterMedia(buffer, {
                                    upload: getWANewsletterUploadToServer(config, refreshMediaConn),
                                    mediaTypeOverride: mediaType,
                                    logger
                                });
                                patched = converted;
                                mediaHandle = handle;
                                
                                const newMediaMessage = patched[`${mediaType}Message`];
                                newMediaMessage.caption = mediaMessage.caption;
                                newMediaMessage.contextInfo = mediaMessage.contextInfo;
                                newMediaMessage.mimetype = mediaMessage.mimetype;
                                newMediaMessage.jpegThumbnail = mediaMessage.jpegThumbnail;
                                if (mediaType === 'audio' || mediaType === 'ptt') {
                                    newMediaMessage.ptt = !!mediaMessage.ptt;
                                    newMediaMessage.seconds = mediaMessage.seconds;
                                    newMediaMessage.waveform = mediaMessage.waveform;
                                }
                            }
                            
                            delete mediaMessage.scansSidecar;
                            delete mediaMessage.scanLengths;
                            delete mediaMessage.streamingSidecar;
                            delete mediaMessage.qrUrl;
                            if (mediaMessage.mediaKey && !mediaHandle) {
                                throw new Boom('Encrypted media not supported in newsletters without conversion', { statusCode: 400 });
                            }
                        }
                    }
                    const bytes = encodeNewsletterMessage(patched);
                    const newsletterMediaTypes = ['image', 'video', 'audio', 'ptt', 'gif', 'sticker', 'document', 'url'];
                    const plaintextAttrs = (mediaType && newsletterMediaTypes.includes(mediaType)) ? { mediatype: mediaType } : {};
                    if (mediaHandle) {
                        additionalAttributes = { ...additionalAttributes, 'media_id': mediaHandle };
                    }
                    if (mediaType === 'reaction' && patched.reactionMessage) {
                        const reaction = patched.reactionMessage;
                        binaryNodeContent.push({
                            tag: 'reaction',
                            attrs: {
                                code: reaction.text || ''
                            }
                        });
                        
                        const serverId = reaction.key?.serverId;
                        if (serverId) {
                            additionalAttributes = { ...additionalAttributes, 'server_id': serverId };
                        }
                    }
                    else {
                        binaryNodeContent.push({
                            tag: 'plaintext',
                            attrs: plaintextAttrs,
                            content: bytes
                        });
                    }
                    const stanza = {
                        tag: 'message',
                        attrs: {
                            to: jid,
                            id: msgId,
                            type: getMessageType(patched),
                            ...(additionalAttributes || {})
                        },
                        content: binaryNodeContent
                    };
                    await sendNode(stanza);
                    return;
                }
                const msgContent = normalizeMessageContent(message);
                const isPoll = !!msgContent?.pollCreationMessage ||
                    !!msgContent?.pollCreationMessageV2 ||
                    !!msgContent?.pollCreationMessageV3 ||
                    !!msgContent?.pollCreationMessageV5 ||
                    !!msgContent?.pollCreationMessageV6 ||
                    !!msgContent?.pollUpdateMessage;
                if (isPoll || !!msgContent?.reactionMessage || !!msgContent?.pinInChatMessage || !!msgContent?.keepInChatMessage) {
                    extraAttrs['decrypt-fail'] = 'hide';
                }
                
                
                const isStatusResend = isStatus && isRetryResend;
                if (isGroupOrStatus && (!isRetryResend || isStatusResend)) {
                    const groupData = await (async () => {
                        let groupData = useCachedGroupMetadata && cachedGroupMetadata ? await cachedGroupMetadata(jid) : undefined;
                        if (groupData && Array.isArray(groupData?.participants)) {
                            logger.trace({ jid, participants: groupData.participants.length }, 'using cached group metadata');
                        }
                        else if (!isStatus) {
                            groupData = await groupMetadata(jid);
                        }
                        addLogStep('group_metadata_resolve');
                        return groupData;
                    })();
                    if (!isStatusResend) {
                        const participantsList = groupData ? groupData.participants.map(p => p.id) : [];
                        if (isStatus) {
                            participantsList.push(...(await statusFanout(statusJidList || [], !!msgContent?.reactionMessage)));
                            statusAudience = participantsList.map(jidNormalizedUser);
                        }
                        const additionalDevices = await getUSyncDevices(participantsList, !!useUserDevicesCache, false);
                        devices.push(...additionalDevices);
                        addLogStep('usync_devices_fetch');
                        logger.debug({ jid, participantsList: participantsList.length, deviceCount: devices.length }, 'group devices resolved');
                    }
                    if (groupData?.ephemeralDuration && groupData.ephemeralDuration > 0) {
                        additionalAttributes = {
                            ...additionalAttributes,
                            expiration: groupData.ephemeralDuration.toString()
                        };
                    }
                    const groupAddressingMode = additionalAttributes?.['addressing_mode'] || groupData?.addressingMode || 'lid';
                    const groupSenderIdentity = groupAddressingMode === 'lid' && meLid ? meLid : meId;
                    const senderKeyMemoryId = `${jid}:${groupSenderIdentity}`;
                    const phashList = devices.map(d => toPhashDeviceString(d.jid));
                    if (isGroup) {
                        additionalAttributes = {
                            ...additionalAttributes,
                            addressing_mode: groupAddressingMode,
                            phash: generateParticipantHashV2(phashList)
                        };
                        logger.debug({ jid, deviceCount: devices.length, phash: additionalAttributes.phash }, 'generated phash for group');
                    }
                    const senderKeyMap = await (async () => {
                        if (!participant && !isStatus) {
                            const result = await authState.keys.get('sender-key-memory', [senderKeyMemoryId]);
                            return result[senderKeyMemoryId] || {};
                        }
                        return {};
                    })();
                    const senderKeyRecipients = [];
                    const seenRecipients = new Set();
                    
                    const meDevice = jidDecode(meId)?.device;
                    const meLidDevice = meLid && meDevice ? jidEncode(jidDecode(meLid).user, 'lid', meDevice) : undefined;
                    for (const device of devices) {
                        const deviceJid = device.jid;
                        const hasKey = !!senderKeyMap[deviceJid];
                        const isExactSenderDevice = deviceJid === meId || (meLid && deviceJid === meLid) || deviceJid === meLidDevice;
                        if ((!hasKey || !!participant) &&
                            !isExactSenderDevice &&
                            !isHostedLidUser(deviceJid) &&
                            !isHostedPnUser(deviceJid) &&
                            device.device !== 99 &&
                            !seenRecipients.has(deviceJid)) {
                            seenRecipients.add(deviceJid);
                            senderKeyRecipients.push(deviceJid);
                        }
                    }
                    
                    if (isStatusResend && !senderKeyRecipients.length) {
                        logger.warn({ msgId, participant: participant.jid }, 'not resending a status to this device');
                        return;
                    }
                    if (senderKeyRecipients.length) {
                        const refused = await assertSessionsSkippingRefused(assertSessions, senderKeyRecipients, logger);
                        removeRefusedRecipients(senderKeyRecipients, refused);
                    }
                    await authState.keys.transaction(async () => {
                        const patched = await patchMessageBeforeSending(message);
                        if (Array.isArray(patched)) {
                            throw new Boom('Per-jid patching is not supported in groups');
                        }
                        const bytes = encodeWAMessage(patched);
                        reportingMessage = patched;
                        reportingSender = groupSenderIdentity;
                        logger.debug({ destinationJid, groupAddressingMode, groupSenderIdentity }, 'encrypting group message');
                        const { ciphertext, senderKeyDistributionMessage } = await signalRepository.encryptGroupMessage({
                            group: destinationJid,
                            data: bytes,
                            meId: groupSenderIdentity
                        });
                        if (senderKeyRecipients.length) {
                            logger.debug({ senderKeyJids: senderKeyRecipients }, 'sending new sender key');
                            const senderKeyMsg = {
                                senderKeyDistributionMessage: {
                                    axolotlSenderKeyDistributionMessage: senderKeyDistributionMessage,
                                    groupId: destinationJid
                                }
                            };
                            const result = await createParticipantNodes(senderKeyRecipients, senderKeyMsg, extraAttrs);
                            shouldIncludeDeviceIdentity = shouldIncludeDeviceIdentity || result.shouldIncludeDeviceIdentity;
                            participants.push(...result.nodes);
                        }
                        binaryNodeContent.push({
                            tag: 'enc',
                            attrs: { v: '2', type: 'skmsg', ...extraAttrs },
                            content: ciphertext
                        });
                        
                        if (!isStatusResend) {
                            for (const recipient of senderKeyRecipients) {
                                senderKeyMap[recipient] = true;
                            }
                            await authState.keys.set({ 'sender-key-memory': { [senderKeyMemoryId]: senderKeyMap } });
                        }
                    }, jid);
                }
                else {
                    
                    
                    let ownId = meId;
                    if (isLid && meLid) {
                        ownId = meLid;
                        logger.debug({ to: jid, ownId }, 'Using LID identity for @lid conversation');
                    }
                    else {
                        logger.debug({ to: jid, ownId }, 'Using PN identity for @s.whatsapp.net conversation');
                    }
                    const { user: ownUser } = jidDecode(ownId);
                    if (!participant) {
                        const patchedForReporting = await patchMessageBeforeSending(message, [jid]);
                        reportingMessage = Array.isArray(patchedForReporting)
                            ? patchedForReporting.find(item => item.recipientJid === jid) || patchedForReporting[0]
                            : patchedForReporting;
                        reportingSender = ownId;
                    }
                    else if (!areJidsSameUser(participant.jid, meId) && !(meLid && areJidsSameUser(participant.jid, meLid))) {
                        
                        
                        reportingMessage = message;
                        reportingSender = isGroup ? (meLid && isLidUser(participant.jid) ? meLid : meId) : ownId;
                    }
                    if (!isRetryResend) {
                        const targetUserServer = isLid ? 'lid' : 's.whatsapp.net';
                        devices.push({
                            user: jidDecode(jid).user,
                            device: 0,
                            jid: jidEncode(jidDecode(jid).user, targetUserServer, 0)
                        });
                        if (user !== ownUser) {
                            const ownUserServer = isLid ? 'lid' : 's.whatsapp.net';
                            const ownUserForAddressing = isLid && meLid ? jidDecode(meLid).user : jidDecode(meId).user;
                            devices.push({
                                user: ownUserForAddressing,
                                device: 0,
                                jid: jidEncode(ownUserForAddressing, ownUserServer, 0)
                            });
                        }
                        if (additionalAttributes?.['category'] !== 'peer') {
                            
                            devices.length = 0;
                            
                            const senderIdentity = isLid && meLid
                                ? jidEncode(jidDecode(meLid)?.user, 'lid', undefined)
                                : jidEncode(jidDecode(meId)?.user, 's.whatsapp.net', undefined);
                            
                            const sessionDevices = await getUSyncDevices([senderIdentity, jid], !!useUserDevicesCache, false);
                            devices.push(...sessionDevices);
                            addLogStep('usync_devices_fetch');
                            logger.debug({
                                deviceCount: devices.length,
                                devices: devices.map(d => `${d.user}:${d.device}@${jidDecode(d.jid)?.server}`)
                            }, 'Device enumeration complete with unified addressing');
                        }
                    }
                    
                    
                    if (!isRetryResend) {
                        const allRecipients = [];
                        const meRecipients = [];
                        const otherRecipients = [];
                        const { user: mePnUser } = jidDecode(meId);
                        const { user: meLidUser } = meLid ? jidDecode(meLid) : { user: null };
                        for (const { user: deviceUser, jid: deviceJid } of devices) {
                            const isExactSenderDevice = deviceJid === meId || (meLid && deviceJid === meLid);
                            if (isExactSenderDevice) {
                                logger.debug({ jid: deviceJid, meId, meLid }, 'Skipping exact sender device (whatsmeow pattern)');
                                continue;
                            }
                            
                            const isMe = deviceUser === mePnUser || deviceUser === meLidUser;
                            if (isMe) {
                                meRecipients.push(deviceJid);
                            }
                            else {
                                otherRecipients.push(deviceJid);
                            }
                            allRecipients.push(deviceJid);
                        }
                        const refused = await assertSessionsSkippingRefused(assertSessions, allRecipients, logger);
                        removeRefusedRecipients(allRecipients, refused);
                        removeRefusedRecipients(meRecipients, refused);
                        removeRefusedRecipients(otherRecipients, refused);
                        const [{ nodes: meNodes, shouldIncludeDeviceIdentity: s1 }, { nodes: otherNodes, shouldIncludeDeviceIdentity: s2 }] = await Promise.all([
                            
                            createParticipantNodes(meRecipients, meMsg || message, extraAttrs),
                            createParticipantNodes(otherRecipients, message, extraAttrs, meMsg)
                        ]);
                        participants.push(...meNodes);
                        participants.push(...otherNodes);
                        shouldIncludeDeviceIdentity = shouldIncludeDeviceIdentity || s1 || s2;
                        addLogStep('encryption');
                    }
                }
                
                if (isRetryResend && !isStatus) {
                    const isParticipantLid = isLidUser(participant.jid);
                    const isMe = areJidsSameUser(participant.jid, isParticipantLid ? meLid : meId);
                    
                    
                    let messageToSend = message;
                    if (isGroupOrStatus) {
                        let groupSenderIdentity;
                        if (meLid && (await signalRepository.hasSenderKey({ group: destinationJid, meId: meLid }))) {
                            groupSenderIdentity = meLid;
                        }
                        else if (await signalRepository.hasSenderKey({ group: destinationJid, meId })) {
                            groupSenderIdentity = meId;
                        }
                        if (groupSenderIdentity) {
                            try {
                                const skdm = await signalRepository.getSenderKeyDistributionMessage({
                                    group: destinationJid,
                                    meId: groupSenderIdentity
                                });
                                messageToSend = {
                                    ...message,
                                    senderKeyDistributionMessage: {
                                        groupId: destinationJid,
                                        axolotlSenderKeyDistributionMessage: skdm
                                    }
                                };
                            }
                            catch (err) {
                                logger.warn({ err, jid: destinationJid }, 'failed to build SKDM for retry, sending without it');
                            }
                        }
                    }
                    const encodedMessageToSend = isMe
                        ? encodeWAMessage({
                            deviceSentMessage: {
                                destinationJid,
                                message: messageToSend
                            }
                        })
                        : encodeWAMessage(messageToSend);
                    await assertSessions([participant.jid]);
                    const { type, ciphertext: encryptedContent } = await signalRepository.encryptMessage({
                        data: encodedMessageToSend,
                        jid: participant.jid
                    });
                    
                    binaryNodeContent.push({
                        tag: 'enc',
                        attrs: {
                            v: '2',
                            type,
                            count: participant.count.toString(),
                            ...extraAttrs
                        },
                        content: encryptedContent
                    });
                }
                if (participants.length) {
                    if (additionalAttributes?.['category'] === 'peer') {
                        const peerNode = participants[0]?.content?.[0];
                        if (peerNode) {
                            binaryNodeContent.push(peerNode); 
                        }
                    }
                    else {
                        binaryNodeContent.push({
                            tag: 'participants',
                            attrs: {},
                            content: participants
                        });
                    }
                }
                const stanza = {
                    tag: 'message',
                    attrs: {
                        id: msgId,
                        to: jid,
                        type: getMessageType(message),
                        ...(peerRecipientPn ? { peer_recipient_pn: peerRecipientPn } : {}),
                        ...(additionalAttributes || {})
                    },
                    content: binaryNodeContent
                };
                
                
                
                
                if (participant && !isStatus) {
                    if (isJidGroup(jid)) {
                        stanza.attrs.to = jid;
                        stanza.attrs.participant = participant.jid;
                    }
                    else if (areJidsSameUser(participant.jid, meId)) {
                        stanza.attrs.to = participant.jid;
                        stanza.attrs.recipient = jid;
                    }
                    else {
                        stanza.attrs.to = participant.jid;
                    }
                }
                if (shouldIncludeDeviceIdentity) {
                    ;
                    stanza.content.push({
                        tag: 'device-identity',
                        attrs: {},
                        content: encodeSignedDeviceIdentity(authState.creds.account, true)
                    });
                    logger.debug({ jid }, 'adding device identity');
                }
                if (isViewOnceMessage(message)) {
                    stanza.content.push({ tag: 'meta', attrs: { view_once: 'true' } });
                }
                
                
                
                
                
                
                if (!isNewsletter &&
                    !isPeerCategory &&
                    reportingSender &&
                    reportingMessage?.messageContextInfo?.messageSecret &&
                    !normalizeMessageContent(reportingMessage)?.groupStatusMessageV2 &&
                    shouldIncludeReportingToken(reportingMessage)) {
                    try {
                        const reportingKey = {
                            id: msgId,
                            fromMe: true,
                            remoteJid: destinationJid,
                            participant: reportingSender
                        };
                        const reportingNode = await getMessageReportingToken(proto.Message.encode(reportingMessage).finish(), reportingMessage, reportingKey);
                        if (reportingNode) {
                            ;
                            stanza.content.push(reportingNode);
                            logger.trace({ jid }, 'added reporting token to message');
                        }
                    }
                    catch (error) {
                        logger.warn({ jid, trace: error?.stack }, 'failed to attach reporting token');
                    }
                }
                const is1on1Send = !isGroup && !isRetryResend && !isStatus && !isNewsletter;
                
                const tcTokenJid = is1on1Send
                    ? await resolveTcTokenJid(destinationJid, signalRepository.lidMapping.getLIDForPN.bind(signalRepository.lidMapping))
                    : destinationJid;
                const contactTcTokenData = is1on1Send ? await authState.keys.get('tctoken', [tcTokenJid]) : {};
                const existingTokenEntry = contactTcTokenData[tcTokenJid];
                let tcTokenBuffer = existingTokenEntry?.token;
                
                
                if (tcTokenBuffer?.length && isTcTokenExpired(existingTokenEntry?.timestamp)) {
                    logger.debug({ jid: destinationJid, timestamp: existingTokenEntry?.timestamp }, 'tctoken expired, will re-fetch');
                    tcTokenBuffer = undefined;
                    
                    
                    
                    try {
                        await authState.keys.set({
                            tctoken: {
                                [tcTokenJid]: existingTokenEntry?.senderTimestamp
                                    ? { senderTimestamp: existingTokenEntry.senderTimestamp }
                                    : null
                            }
                        });
                    }
                    catch {
                    }
                }
                
                
                
                if (tcTokenBuffer?.length && sock.serverProps.privacyTokenOn1to1) {
                    ;
                    stanza.content.push({
                        tag: 'tctoken',
                        attrs: {},
                        content: tcTokenBuffer
                    });
                }
                else if (is1on1Send && authState.creds.nctSalt?.length) {
                    
                    
                    
                    const csToken = await generateCsToken({
                        jid: destinationJid,
                        nctSalt: authState.creds.nctSalt,
                        getLIDForPN: signalRepository.lidMapping.getLIDForPN.bind(signalRepository.lidMapping)
                    });
                    if (csToken?.length) {
                        ;
                        stanza.content.push({
                            tag: 'cstoken',
                            attrs: {},
                            content: csToken
                        });
                    }
                }
                
                
                const isStatusPost = isStatus &&
                    !isRetryResend &&
                    !msgContent?.reactionMessage &&
                    msgContent?.protocolMessage?.type !== proto.Message.ProtocolMessage.Type.REVOKE;
                const nodesToAdd = [...(statusSetting && isStatusPost ? withStatusSetting(additionalNodes || [], statusSetting) : (additionalNodes || []))];
                const alreadyHasBizNode = !addBizAttributes && nodesToAdd.some(n => n && n.tag === 'biz');
                if (addBizAttributes || (!isNewsletter && !alreadyHasBizNode)) {
                    const bizNode = getBizBinaryNode(message, addBizAttributes);
                    if (bizNode) {
                        nodesToAdd.push(bizNode);
                    }
                }
                if (nodesToAdd.length > 0) {
                    stanza.content.push(...nodesToAdd);
                }
                logger.debug({ msgId, destinationJid, participants: participants.length, devices: devices.length, meId, meLid }, 'sending message to devices');
                await sendNode(stanza);
                addLogStep('send_node');
                
                
                
                
                
                
                const lastIssuedTs = tcTokenSenderTsCache.get(tcTokenJid) ?? existingTokenEntry?.senderTimestamp;
                
                
                const nowSeconds = Math.floor((sock.getServerTime?.() ?? Date.now()) / 1000);
                if (is1on1Send && shouldSendNewTcToken(lastIssuedTs, nowSeconds)) {
                    const issueTimestamp = nowSeconds;
                    
                    
                    tcTokenSenderTsCache.set(tcTokenJid, issueTimestamp);
                    const getLIDForPN = signalRepository.lidMapping.getLIDForPN.bind(signalRepository.lidMapping);
                    const getPNForLID = signalRepository.lidMapping.getPNForLID.bind(signalRepository.lidMapping);
                    resolveIssuanceJid(destinationJid, sock.serverProps.lidTrustedTokenIssueToLid, getLIDForPN, getPNForLID)
                        .then(issueJid => getPrivacyTokens([issueJid], issueTimestamp))
                        .then(() => {
                        
                        
                        
                        return authState.keys.exitTransaction?.(async () => {
                            const cur = (await authState.keys.get('tctoken', [tcTokenJid]))[tcTokenJid];
                            await authState.keys.set({
                                tctoken: { [tcTokenJid]: { ...cur, senderTimestamp: issueTimestamp } }
                            });
                        })?.catch((err) => logger.debug({ jid: destinationJid, err: err?.message }, 'failed to persist tctoken senderTimestamp'));
                    })
                        .catch(err => {
                        
                        
                        if (tcTokenSenderTsCache.get(tcTokenJid) === issueTimestamp) {
                            tcTokenSenderTsCache.del(tcTokenJid);
                        }
                        logger.debug({ jid: destinationJid, err: err?.message }, 'fire-and-forget tctoken issuance failed');
                    });
                }
                
                
                if (messageRetryManager && !participant) {
                    if (statusAudience && !msgContent?.reactionMessage) {
                        messageRetryManager.addRecentStatus(msgId, message, statusAudience);
                    }
                    else {
                        messageRetryManager.addRecentMessage(destinationJid, msgId, message);
                    }
                }
            }, meId);
            isCompleted = true;
            clearTimeout(timeout);
            return msgId;
        }
        catch (error) {
            logDetailedCycle('failed');
            clearTimeout(timeout);
            throw error;
        }
    };
    const waUploadToServer = getWAUploadToServer(config, refreshMediaConn);
    const waitForMsgMediaUpdate = bindWaitForEvent(ev, 'messages.media-update');
    
    const mediaReuploadRequests = new Map();
    
    const requestMediaReupload = async (node, msgId, mediaKey) => {
        let reply = undefined;
        let error = undefined;
        await Promise.all([
            sendNode(node),
            waitForMsgMediaUpdate(async (update) => {
                const result = update.find(c => c.key.id === msgId);
                if (!result) {
                    return false;
                }
                if (result.error) {
                    error = result.error;
                }
                else {
                    try {
                        
                        
                        const media = decryptMediaRetryData(result.media, mediaKey, msgId);
                        if (media.result !== proto.MediaRetryNotification.ResultType.SUCCESS) {
                            const resultStr = proto.MediaRetryNotification.ResultType[media.result];
                            throw new Boom(`Media re-upload failed by device (${resultStr})`, {
                                data: media,
                                statusCode: getStatusCodeForMediaRetry(media.result) || 404
                            });
                        }
                        reply = media;
                    }
                    catch (err) {
                        error = err;
                    }
                }
                return true;
            })
        ]);
        if (error) {
            throw error;
        }
        return reply;
    };
    
    const deleteMedia = async (appInfo, directPath, encFileHash, encHandle) => {
        
        if (!directPath) {
            return;
        }
        const mediaConn = await refreshMediaConn(false);
        const host = mediaConn.hosts[0]?.hostname;
        if (!host) {
            throw new Boom('No media host available');
        }
        
        const queryStart = directPath.indexOf('?');
        const cleanPath = queryStart > 0 ? directPath.slice(0, queryStart) : directPath;
        
        const token = Buffer.from(encFileHash).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
        const params = {
            token,
            d_md: Buffer.from(cleanPath).toString('base64url'),
            auth: mediaConn.auth
        };
        if (encHandle) {
            params.e_handle = encHandle;
        }
        
        
        const mmsSegment = appInfo === 'md-msg-hist' || appInfo === 'md-app-state'
            ? appInfo
            : (MEDIA_PATH_MAP[appInfo] || `/mms/${appInfo}`).replace(/^\/mms\//, '');
        const url = `https://${host}/mms/${mmsSegment}/${token}?${new URLSearchParams(params).toString()}`;
        
        
        const companionMetaNonce = authState.creds.companionMetaNonce;
        const headers = {
            Origin: DEFAULT_ORIGIN,
            Referer: `${DEFAULT_ORIGIN}/`
        };
        if (companionMetaNonce && encHandle) {
            headers.Companion_User_Secret = companionMetaNonce;
        }
        
        
        const agentDispatcher = typeof config.fetchAgent?.dispatch === 'function' ? config.fetchAgent : undefined;
        const dispatcher = httpRequestOptions?.dispatcher ?? agentDispatcher;
        const response = await fetch(url, {
            ...(dispatcher ? { dispatcher } : {}),
            method: 'DELETE',
            headers,
            signal: AbortSignal.timeout(config.defaultQueryTimeoutMs ?? 60000)
        });
        if (!response.ok) {
            throw new Boom(`media delete failed: ${response.status} ${response.statusText}`, {
                statusCode: response.status
            });
        }
    };
    
    sock.setHistorySyncBlobProcessedHandler(notification => {
        deleteMedia('md-msg-hist', notification.directPath, notification.fileEncSha256, notification.encHandle || undefined).catch(err => logger.warn({ err }, 'failed to delete history sync media from server'));
    });
    const relayRichMessage = async (jid, fullMsg, options = {}) => {
        const relayOptions = {
            messageId: fullMsg.key.id,
            useCachedGroupMetadata: options.useCachedGroupMetadata,
            addBizAttributes: options.addBizAttributes,
            statusJidList: options.statusJidList,
            ...options.relayOptions
        };
        const hasRichEnvelope = fullMsg.message?.botForwardedMessage?.message?.richResponseMessage
            || fullMsg.message?.richResponseMessage
            || fullMsg.message?.botForwardedMessage?.message?.interactiveMessage?.bloksWidget
            || fullMsg.message?.interactiveMessage?.bloksWidget;
        if (hasRichEnvelope) {
            fullMsg.message.messageContextInfo = fullMsg.message.messageContextInfo || {};
            const botMetadata = fullMsg.message.messageContextInfo.botMetadata || {};
            if (!botMetadata.botRenderingConfigMetadata) {
                fullMsg.message.messageContextInfo.botMetadata = {
                    ...botMetadata,
                    pluginMetadata: botMetadata.pluginMetadata ?? {},
                    botRenderingConfigMetadata: BOT_RENDERING_CONFIG_METADATA
                };
            }
        }
        await relayMessage(jid, fullMsg.message, relayOptions);
        const richEnvelope = fullMsg.message?.botForwardedMessage?.message?.richResponseMessage;
        const wantsRichEdit = options.renderRichResponse !== false || options.edited === true;
        if (wantsRichEdit && (richEnvelope || options.forceRichEdit || hasRichEnvelope)) {
            const richBotMetadata = fullMsg.message?.messageContextInfo?.botMetadata?.botRenderingConfigMetadata
                ? fullMsg.message.messageContextInfo.botMetadata
                : {
                    pluginMetadata: {},
                    botRenderingConfigMetadata: BOT_RENDERING_CONFIG_METADATA
                };
            const editContent = proto.Message.fromObject({
                messageContextInfo: { botMetadata: richBotMetadata },
                botForwardedMessage: {
                    message: {
                        protocolMessage: {
                            key: {
                                remoteJid: jid,
                                fromMe: true,
                                id: fullMsg.key.id
                            },
                            type: proto.Message.ProtocolMessage.Type.MESSAGE_EDIT,
                            editedMessage: fullMsg.message
                        }
                    }
                }
            });
            const editMessage = generateWAMessageFromContent(jid, editContent, {
                logger,
                userJid: authState.creds.me?.id,
                messageId: generateMessageIDV2(authState.creds.me?.id || jid)
            });
            await relayMessage(jid, editMessage.message, {
                ...relayOptions,
                messageId: editMessage.key.id
            });
        }
        return fullMsg;
    };
    const emitOwn = (fullMsg) => {
        if (config.emitOwnEvents) {
            process.nextTick(async () => {
                await messageMutex.mutex(() => upsertMessage(fullMsg, 'append'));
            });
        }
    };
    const relayPreparedRich = async (methodName, jid, wrapped, options = {}) => {
        if (!jid) throw new Boom(`${methodName} requires a target JID`, { statusCode: 400 });
        const fullMsg = await generateWAMessageFromContent(jid, wrapped, {
            logger,
            userJid: authState.creds.me?.id,
            messageId: options.messageId || generateMessageIDV2(authState.creds.me?.id || jid),
            ...options
        });
        await relayRichMessage(jid, fullMsg, options);
        emitOwn(fullMsg);
        return fullMsg;
    };
    const api = {
        ...sock,
        userDevicesCache,
        devicesMutex,
        assertSessions,
        getPrivacyTokens,
        relayMessage,
        sendReceipt,
        sendReceipts,
        readMessages,
        refreshMediaConn,
        
        getMediaHost: () => mediaHost,
        waUploadToServer,
        deleteMedia,
        fetchPrivacySettings,
        sendPeerMessage,
        sendPeerDataOperationMessage,
        createParticipantNodes,
        getUSyncDevices,
        messageRetryManager,
        updateMemberLabel,
        sendGroupStatus: (jid, content, options) => sendGroupStatusHelper(api, jid, content, options),
        sendChannelStatus: (jid, content, options) => sendChannelStatusHelper(api, jid, content, options),
        sendStickerPack: (jid, pack) => sendStickerPackHelper(api, jid, pack),
        sendWhatsAppFlow: (jid, flow, options) => sendWhatsAppFlowHelper(api, jid, flow, options),
        sendRichResponse: (jid, content, options) => sendRichResponseHelper(api, jid, content, options),
        reportSpam: (jid, options) => reportSpamHelper(api, jid, options),
        reportContact: (jid, messageKeys) => reportContactHelper(api, jid, messageKeys),
        reportGroup: (jid, messageKeys) => reportGroupHelper(api, jid, messageKeys),
        reportUser: (jid, reason, waitForAckMs) => reportUserHelper(api, jid, reason, waitForAckMs),
        reportMessage: (jid, messageId, reason, participantJid, waitForAckMs) => reportMessageHelper(api, jid, messageId, reason, participantJid, waitForAckMs),
        reportAndBlockUser: (jid, reason, options) => reportAndBlockUserHelper(api, jid, reason, options),
        reportingInfoStore: getReportingInfoStore(sock),
        sendScheduledMessage: (jid, content, scheduledTimestampS, options) => sendScheduledMessageHelper(api, jid, content, scheduledTimestampS, options),
        unscheduleMessage: (jid, key) => unscheduleMessageHelper(api, jid, key),
        sendPersonalGroupMessage: (jid, content, options) => sendPersonalGroupMessageHelper(api, jid, content, options, { emitOwnEvents: config.emitOwnEvents, mediaCache: config.mediaCache, configOptions: config.options }),
        sendA2UI: (jid, components, opts) => sendA2UIHelper(api, jid, components, opts),
        sendA2UIMessage: (jid, data, opts) => sendA2UIMessageHelper(api, jid, data, opts),
        sendRichLayout: (jid, layout, options) => sendRichLayoutHelper(api, jid, layout, options),
        sendTable: async (jid, title, headers, rows, quoted, options = {}) => {
            const { message, messageId } = generateTableContent(title, headers, rows, quoted, options);
            const fullMsg = generateWAMessageFromContent(jid, message, {
                logger,
                userJid: authState.creds.me?.id,
                messageId: options.messageId || messageId || generateMessageIDV2(jid),
                quoted,
                ...options
            });
            await relayRichMessage(jid, fullMsg, options);
            return fullMsg;
        },
        sendUnifiedTable: async (jid, title, headers, rows, quoted, options = {}) => {
            if (!Array.isArray(headers) || !Array.isArray(rows)) {
                throw new Boom('sendUnifiedTable requires headers and rows arrays', { statusCode: 400 });
            }
            const message = prepareRichResponseMessage({
                headerText: options.headerText,
                title,
                table: [headers, ...rows],
                footerText: options.footerText,
                noHeading: false,
                noDonation: true
            });
            const fullMsg = generateWAMessageFromContent(jid, message, {
                logger,
                userJid: authState.creds.me?.id,
                messageId: options.messageId || generateMessageIDV2(jid),
                quoted,
                ...options
            });
            await relayRichMessage(jid, fullMsg, options);
            return fullMsg;
        },
        sendList: async (jid, title, items, quoted, options = {}) => {
            const { message, messageId } = generateListContent(title, items, quoted, options);
            const fullMsg = generateWAMessageFromContent(jid, message, {
                logger,
                userJid: authState.creds.me?.id,
                messageId: options.messageId || messageId || generateMessageIDV2(jid),
                quoted,
                ...options
            });
            await relayRichMessage(jid, fullMsg, options);
            return fullMsg;
        },
        sendCodeBlock: async (jid, code, quoted, options = {}) => {
            const { message, messageId } = generateCodeBlockContent(code, quoted, options);
            const fullMsg = generateWAMessageFromContent(jid, message, {
                logger,
                userJid: authState.creds.me?.id,
                messageId: options.messageId || messageId || generateMessageIDV2(jid),
                quoted,
                ...options
            });
            await relayRichMessage(jid, fullMsg, options);
            return fullMsg;
        },
        sendLatex: async (jid, quoted, options = {}) => {
            const { message, messageId } = generateLatexContent(quoted, { expressions: [], ...options });
            const fullMsg = generateWAMessageFromContent(jid, message, {
                logger,
                userJid: authState.creds.me?.id,
                messageId: options.messageId || messageId || generateMessageIDV2(jid),
                quoted,
                ...options
            });
            await relayRichMessage(jid, fullMsg, options);
            return fullMsg;
        },
        sendLatexImage: async (jid, options = {}) => {
            const { text, expressions = [], headerText, footer } = options;
            const renderedExpressions = expressions.map(expr => {
                const latex = expr.latexExpression || expr.expression || expr;
                const encoded = encodeURIComponent(latex).replace(/'/g, '%27');
                const url = `https://latex.codecogs.com/png.latex?${encoded}`;
                return {
                    latexExpression: latex,
                    url,
                    width: expr.width || 400,
                    height: expr.height || 100
                };
            });
            const { message, messageId } = generateLatexContent(null, {
                text,
                expressions: renderedExpressions,
                headerText,
                footer
            });
            const fullMsg = generateWAMessageFromContent(jid, message, {
                logger,
                userJid: authState.creds.me?.id,
                messageId: options.messageId || messageId || generateMessageIDV2(jid),
                ...options
            });
            await relayRichMessage(jid, fullMsg, options);
            return fullMsg;
        },
        sendCarousel: async (jid, cards, quotedOrOptions = {}, maybeOptions = undefined) => {
            if (!Array.isArray(cards) || cards.length === 0) {
                throw new Boom('sendCarousel requires a non-empty card array', { statusCode: 400 });
            }
            const hasQuotedSignature = maybeOptions !== undefined;
            const quoted = hasQuotedSignature ? quotedOrOptions : undefined;
            const options = hasQuotedSignature ? (maybeOptions || {}) : (quotedOrOptions || {});
            const normalizedCards = cards.map(card => ({
                ...card,
                text: card.text ?? card.body?.text,
                caption: card.caption ?? card.body?.text,
                footer: card.footer?.text ?? card.footer,
                nativeFlow: card.nativeFlow ?? card.nativeFlowMessage?.buttons ?? card.buttons ?? [],
                ...(card.header?.imageMessage ? { image: typeof card.header.imageMessage === 'string' ? { url: card.header.imageMessage } : card.header.imageMessage } : {}),
                ...(card.header?.videoMessage ? { video: typeof card.header.videoMessage === 'string' ? { url: card.header.videoMessage } : card.header.videoMessage } : {}),
                ...(card.media?.image ? { image: card.media.image } : {}),
                ...(card.media?.video ? { video: card.media.video } : {}),
                ...(card.media?.document ? { document: card.media.document } : {}),
                ...(card.header?.title ? { title: card.title ?? card.header.title } : {}),
                ...(card.header?.subtitle ? { subtitle: card.subtitle ?? card.header.subtitle } : {})
            }));
            const { text, content, footer, ...messageOptions } = options;
            delete messageOptions.carouselCardType;
            const fullMsg = await generateWAMessage(jid, {
                ...messageOptions,
                cards: normalizedCards,
                ...((text ?? content) !== undefined ? { text: text ?? content } : {}),
                ...(footer !== undefined ? { footer } : {})
            }, {
                logger,
                userJid: authState.creds.me?.id,
                upload: waUploadToServer,
                mediaCache: config.mediaCache,
                options: config.options,
                ...options,
                ...(quoted ? { quoted } : {}),
                messageId: options.messageId || generateMessageIDV2(jid)
            });
            const additionalNodes = [
                ...(options.additionalNodes || []),
                {
                    tag: 'biz',
                    attrs: {},
                    content: [{
                        tag: 'interactive',
                        attrs: { type: 'native_flow', v: '1' },
                        content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }]
                    }]
                }
            ];
            await relayMessage(jid, fullMsg.message, {
                ...options,
                messageId: fullMsg.key.id,
                additionalNodes
            });
            emitOwn(fullMsg);
            return fullMsg;
        },
        sendRichMedia: async (jid, content = {}, quoted, options = {}) => {
            const contentMessage = prepareRichResponseMessage({ ...content, noDonation: options.noDonation ?? true });
            if (hasVerifiableProofs(content)) {
                attachBotVerificationProofs(contentMessage, content);
            }
            const generated = generateWAMessageFromContent(jid, contentMessage, {
                logger,
                userJid: authState.creds.me?.id,
                messageId: options.messageId || generateMessageIDV2(jid),
                quoted,
                ...options
            });
            await relayRichMessage(jid, generated, options);
            return { ...generated, messageId: generated.key.id };
        },
        sendNewRichMedia: async (jid, content = {}, quoted, options = {}) => api.sendRichMedia(jid, { ...content, compatibility: 'both' }, quoted, options),
        sendRichGeneration: async (jid, content = {}, quoted, options = {}) => {
            const generated = prepareRichGenerationMessage({
                ...content,
                responseId: options.responseId,
                forwarded: options.forwarded !== false
            });
            const fullMsg = generateWAMessageFromContent(jid, generated.message, {
                logger,
                userJid: authState.creds.me?.id,
                messageId: options.messageId || generated.messageId || generateMessageIDV2(jid),
                quoted,
                ...options
            });
            await relayRichMessage(jid, fullMsg, options);
            return { ...generated, messageId: fullMsg.key.id };
        },
        updateRichGeneration: async (jid, targetId, content = {}, options = {}) => {
            if (!jid) throw new Boom('updateRichGeneration requires a target JID', { statusCode: 400 });
            if (!targetId) throw new Boom('updateRichGeneration requires the original message ID', { statusCode: 400 });
            const generated = prepareRichGenerationMessage({
                ...content,
                responseId: options.responseId,
                itemId: options.itemId || content.itemId,
                forwarded: options.forwarded !== false
            });
            const editedMessage = generateWAMessageFromContent(jid, {
                botForwardedMessage: {
                    message: {
                        protocolMessage: {
                            key: { remoteJid: jid, fromMe: true, id: targetId },
                            type: proto.Message.ProtocolMessage.Type.MESSAGE_EDIT,
                            editedMessage: generated.message
                        }
                    }
                }
            }, { messageId: generateMessageIDV2(jid) });
            await relayMessage(jid, editedMessage.message, { messageId: editedMessage.key.id });
            return { ...generated, messageId: editedMessage.key.id, targetId };
        },
        sendReels: async (jid, reels, quoted, options = {}) => api.sendRichMedia(jid, { contentText: options.text || '', reels }, quoted, options),
        sendRichSources: async (jid, text, sources, quoted, options = {}) => api.sendRichMedia(jid, { contentText: text, sources }, quoted, options),
        sendLink: async (jid, text, links, quoted, options = {}) => api.sendRichSources(jid, text, links, quoted, options),
        sendLinkV2: async (jid, text, links, quoted, options = {}) => api.sendRichSources(jid, text, links, quoted, options),
        sendRichAIResponse: async (jid, content, quoted, options = {}) => {
            const generated = generateRichAIResponseContent(content, quoted, options);
            const fullMsg = generateWAMessageFromContent(jid, generated.message, {
                logger,
                userJid: authState.creds.me?.id,
                messageId: options.messageId || generated.messageId || generateMessageIDV2(jid),
                quoted,
                ...options
            });
            await relayRichMessage(jid, fullMsg, {
                ...options,
                renderRichResponse: options.renderRichResponse ?? false,
                edited: false
            });
            return fullMsg;
        },
        sendGitplog: async (jid, content = {}, quoted, options = {}) => {
            if (!jid) throw new Boom('sendGitplog requires a target JID', { statusCode: 400 });
            if (!content || typeof content !== 'object' || Array.isArray(content)) {
                throw new Boom('sendGitplog content must be an object', { statusCode: 400 });
            }
            if (Object.hasOwn(content, 'a2ui')) {
                return api.sendGitplogResponse(jid, content, quoted, options);
            }
            const { generateGitplogRichAIResponseContent } = await import('../Utils/rich-message-utils.js');
            const generated = generateGitplogRichAIResponseContent(content, quoted, options);
            const fullMsg = generateWAMessageFromContent(jid, generated.message, {
                logger,
                userJid: authState.creds.me?.id,
                messageId: options.messageId || generated.messageId || generateMessageIDV2(jid),
                quoted,
                ...options
            });
            await relayRichMessage(jid, fullMsg, options);
            emitOwn(fullMsg);
            return fullMsg;
        },
        sendGitplogResponse: async (jid, content = {}, quoted, options = {}) => {
            if (!jid) throw new Boom('sendGitplogResponse requires a target JID', { statusCode: 400 });
            if (!content || typeof content !== 'object' || Array.isArray(content)) {
                throw new Boom('sendGitplogResponse content must be an object', { statusCode: 400 });
            }
            if (Object.hasOwn(content, 'a2ui')) {
                const { a2ui, ...otherContent } = content;
                if (!a2ui || typeof a2ui !== 'object' || Array.isArray(a2ui)) {
                    throw new Boom('sendGitplogResponse a2ui must be an A2UI content object', { statusCode: 400 });
                }
                if (Object.keys(otherContent).length) {
                    throw new Boom('sendGitplogResponse accepts either AIRich sections or an exclusive { a2ui } payload; the two message envelopes cannot be combined', { statusCode: 400 });
                }
                return api.sendA2UIMessageRich(jid, a2ui, {
                    ...options,
                    quoted: options.quoted ?? quoted
                });
            }
            const wrapped = prepareRichResponseMessage({
                ...content,
                noDonation: options.noDonation ?? true
            });
            return relayPreparedRich('sendGitplogResponse', jid, wrapped, { ...options, quoted });
        },
        sendUnifiedThemedMessage: async (jid, content = {}, quoted, options = {}) => {
            if (!jid) throw new Boom('sendUnifiedThemedMessage requires a target JID', { statusCode: 400 });
            const normalized = normalizeUnifiedThemedMessageContent(content);
            return api.sendGitplogResponse(jid, normalized, quoted, options);
        },
        sendRichLabelMessage: async (jid, content = {}, options = {}) => {
            if (!jid) throw new Boom('sendRichLabelMessage requires a target JID', { statusCode: 400 });
            if (!content || typeof content !== 'object' || Array.isArray(content)) {
                throw new Boom('sendRichLabelMessage content must be an object', { statusCode: 400 });
            }
            const message = buildRichLabelMessage(content);
            await relayMessage(jid, message, options);
            return message;
        },
        captureAndResendUnifiedResponse: async (jid, metaAiMsg, quoted, options = {}) => {
            const captured = captureUnifiedResponse(metaAiMsg);
            if (!captured) {
                throw new Boom('captureAndResendUnifiedResponse: message contains no unifiedResponse data');
            }
            const generated = generateUnifiedResponseContent(quoted, captured);
            const fullMsg = generateWAMessageFromContent(jid, generated.message, {
                logger,
                userJid: authState.creds.me?.id,
                messageId: generated.messageId || generateMessageIDV2(jid),
                quoted
            });
            await relayRichMessage(jid, fullMsg, options);
            return fullMsg;
        },
        sendMetaAI: async (a, b, c = {}) => {
            const legacySignature = typeof b === 'string';
            const text = legacySignature ? b : a;
            const opts = legacySignature ? c : (b || {});
            const metaBotJid = '867051314767696@bot';
            const metaBotFbid = '867051314767696';
            const jid = opts.jid || metaBotJid;
            const isGroup = jid.endsWith('@g.us');
            const invokerJid = opts.invokerJid || authState.creds.me?.id;
            const messageSecret = opts.messageSecret || randomBytes(32);
            const rendering = { ...BOT_RENDERING_CONFIG_METADATA };
            const botMetadata = isGroup
                ? {
                    botGroupMetadata: {
                        participantsMetadata: [{ botFbid: opts.botFbid || metaBotFbid }]
                    },
                    botRenderingConfigMetadata: rendering
                }
                : {
                    personaId: jid,
                    invokerJid,
                    sessionMetadata: {
                        sessionId: opts.sessionId || randomUUID(),
                        sessionSource: 3
                    },
                    capabilityMetadata: {
                        capabilities: opts.capabilities || Array.from({ length: 72 }, (_, i) => i + 1)
                    },
                    botMetricsMetadata: {
                        destinationId: jid,
                        destinationEntryPoint: 2
                    }
                };
            const content = isGroup
                ? (opts.mention
                    ? { extendedTextMessage: { text, contextInfo: { mentionedJid: [metaBotJid] } } }
                    : { conversation: text })
                : { extendedTextMessage: { text } };
            const message = {
                ...content,
                messageContextInfo: {
                    messageSecret,
                    botMetadata,
                    ...(opts.conversationContext?.length ? { aiConversationContext: opts.conversationContext } : {})
                }
            };
            const msgId = generateMessageIDV2(invokerJid || '');
            const relayOptions = {
                messageId: msgId,
                ...(opts.quoted ? { quoted: opts.quoted } : {}),
                ...(opts.links ? { links: opts.links } : {}),
                additionalNodes: [{
                    tag: 'bot',
                    attrs: {
                        persona_type: opts.personaType || 'default',
                        agent_engagement_type: opts.agentEngagementType || (isGroup ? 'group_chat' : 'direct_chat'),
                        mode_selected: opts.modeSelected || '0'
                    }
                }]
            };
            await relayMessage(jid, message, relayOptions);
            return msgId;
        },
        aiPrompt: async (jid, prompt, options = {}) => {
            const {
                timeout = 60000,
                onPartial,
                botUser = META_AI_BOT_JID,
                mentions = [],
                ...sendOptions
            } = options;
            if (!jid || typeof prompt !== 'string' || !prompt.trim()) {
                throw new Error('aiPrompt requires a chat JID and a non-empty prompt');
            }
            const botJids = await collectMetaAIBotParticipantJids(api, jid, botUser);
            const isGroup = isJidGroup(jid);
            const allMentions = [...new Set([...mentions, ...botJids])];
            return new Promise((resolve, reject) => {
                let promptId;
                let settled = false;
                const cleanup = () => {
                    clearTimeout(timer);
                    ev.off('messages.upsert', onUpsert);
                    if (typeof onPartial === 'function') {
                        ev.off('messages.update', onUpdate);
                    }
                };
                const settle = (fn, value) => {
                    if (settled) return;
                    settled = true;
                    cleanup();
                    fn(value);
                };
                const timer = setTimeout(
                    () => settle(reject, new Error(`aiPrompt timed out after ${timeout}ms waiting for Meta AI in ${jid}`)),
                    timeout
                );
                const onUpsert = ({ messages }) => {
                    for (const msg of messages) {
                        if (isMetaAIBotResponse(msg, jid, promptId, [...botJids])) {
                            settle(resolve, msg);
                            return;
                        }
                    }
                };
                const onUpdate = ({ updates }) => {
                    if (typeof onPartial !== 'function') return;
                    for (const update of updates) {
                        if (!update.key || update.key.fromMe || update.key.remoteJid !== jid) continue;
                        const sender = (update.key.participant || update.key.remoteJid).replace(/:\d+$/, '');
                        const isBot = isJidMetaAI(sender)
                            || [...botJids].some(botJid => jidNormalizedUser(botJid.replace(/:\d+$/, '')) === jidNormalizedUser(sender));
                        if (isBot && update.message) {
                            onPartial(update.message, update.key);
                        }
                    }
                };
                ev.on('messages.upsert', onUpsert);
                if (typeof onPartial === 'function') {
                    ev.on('messages.update', onUpdate);
                }
                const content = { text: prompt };
                if (isGroup) {
                    content.mentions = allMentions;
                }
                Object.assign(content, sendOptions);
                (async () => {
                    try {
                        const fullMsg = await generateWAMessage(jid, content, {
                            logger,
                            userJid: authState.creds.me.id,
                            upload: waUploadToServer,
                            mediaCache: config.mediaCache,
                            options: config.options,
                            ...sendOptions,
                            messageId: sendOptions.messageId || generateMessageIDV2(authState.creds.me.id)
                        });
                        await relayMessage(jid, fullMsg.message, {
                            messageId: fullMsg.key.id,
                            useCachedGroupMetadata: sendOptions.useCachedGroupMetadata,
                            statusJidList: sendOptions.statusJidList
                        });
                        emitOwn(fullMsg);
                        promptId = fullMsg.key.id;
                    }
                    catch (err) {
                        settle(reject, err);
                    }
                })();
            });
        },
        sendCopyButton: async (jid, content = {}, options = {}) => relayPreparedRich('sendCopyButton', jid, prepareCopyToClipboardMessage(content), options),
        sendRichText: async (jid, content = {}, options = {}) => relayPreparedRich('sendRichText', jid, content.copyText ? prepareRichQuoteMessage(content) : prepareRichTextMessage(content), options),
        sendRichTextCopy: async (jid, content = {}, options = {}) => {
            if (!jid) throw new Boom('sendRichTextCopy requires a target JID', { statusCode: 400 });
            if (!content.copyText) throw new Boom('sendRichTextCopy requires copyText content', { statusCode: 400 });
            return relayPreparedRich('sendRichTextCopy', jid, prepareRichQuoteMessage(content), options);
        },
        sendMarkdownQuote: async (jid, content = {}, options = {}) => relayPreparedRich('sendMarkdownQuote', jid, prepareRichQuoteMessage(content), options),
        sendQuoteCopy: async (jid, content = {}, options = {}) => {
            if (!jid) throw new Boom('sendQuoteCopy requires a target JID', { statusCode: 400 });
            if (!content.copyText) throw new Boom('sendQuoteCopy requires copyText content', { statusCode: 400 });
            return relayPreparedRich('sendQuoteCopy', jid, prepareRichQuoteMessage(content), options);
        },
        sendRichImage: async (jid, content = {}, options = {}) => relayPreparedRich('sendRichImage', jid, prepareRichImageMessage(content), options),
        sendRichLink: async (jid, content = {}, options = {}) => relayPreparedRich('sendRichLink', jid, prepareRichLinkMessage(content), options),
        sendSocialProfile: async (jid, content = {}, options = {}) => relayPreparedRich('sendSocialProfile', jid, prepareSocialProfileMessage(content), options),
        sendInstagramProfile: async (jid, content = {}, options = {}) => relayPreparedRich('sendInstagramProfile', jid, prepareInstagramProfileMessage({ ...content, platform: 'instagram', entityType: content.entityType || 'IG_PROFILE', entityUrl: content.entityUrl || `https://www.instagram.com/${content.username || ''}` }), options),
        sendFacebookProfile: async (jid, content = {}, options = {}) => relayPreparedRich('sendFacebookProfile', jid, prepareSocialProfileMessage({ ...content, platform: 'facebook', entityType: content.entityType || 'FB_PROFILE', entityUrl: content.entityUrl || `https://www.facebook.com/${content.username || ''}` }), options),
        sendTikTokProfile: async (jid, content = {}, options = {}) => relayPreparedRich('sendTikTokProfile', jid, prepareSocialProfileMessage({ ...content, platform: 'tiktok', entityType: content.entityType || 'TIKTOK_PROFILE', entityUrl: content.entityUrl || `https://www.tiktok.com/@${content.username || ''}` }), options),
        sendYouTubeProfile: async (jid, content = {}, options = {}) => relayPreparedRich('sendYouTubeProfile', jid, prepareSocialProfileMessage({ ...content, platform: 'youtube', entityType: content.entityType || 'YOUTUBE_PROFILE', entityUrl: content.entityUrl || `https://www.youtube.com/@${content.username || ''}` }), options),
        sendXProfile: async (jid, content = {}, options = {}) => relayPreparedRich('sendXProfile', jid, prepareSocialProfileMessage({ ...content, platform: 'x', entityType: content.entityType || 'X_PROFILE', entityUrl: content.entityUrl || `https://x.com/${content.username || ''}` }), options),
        sendUnifiedResponse: async (jid, content = {}, options = {}) => relayPreparedRich('sendUnifiedResponse', jid, prepareUnifiedResponseMessage(content), options),
        sendRichMap: async (jid, content = {}, options = {}) => relayPreparedRich('sendRichMap', jid, prepareRichMapMessage(content), options),
        sendRichQuiz: async (jid, content = {}, options = {}) => relayPreparedRich('sendRichQuiz', jid, prepareRichQuizMessage(content), options),
        sendBotPromptSuggestions: async (jid, content = {}, options = {}) => relayPreparedRich('sendBotPromptSuggestions', jid, prepareBotPromptSuggestionsMessage(content), options),
        sendBotSources: async (jid, content = {}, options = {}) => relayPreparedRich('sendBotSources', jid, prepareBotSourcesMessage(content), options),
        sendRichDynamicMedia: async (jid, content = {}, options = {}) => relayPreparedRich('sendRichDynamicMedia', jid, prepareRichDynamicMediaMessage(content), options),
        sendBotPttTranscript: async (jid, content = {}, options = {}) => relayPreparedRich('sendBotPttTranscript', jid, prepareBotPttTranscriptMessage(content), options),
        richMenu: async (jid, content = {}, options = {}) => relayPreparedRich('richMenu', jid, prepareRichMenuMessage(content), options),
        sendA2UICommandMenu: async (jid, content = {}, options = {}) => {
            if (!jid) throw new Boom('sendA2UICommandMenu requires a target JID', { statusCode: 400 });
            const { image, ...menuContent } = content || {};
            let imageMessage;
            if (image) {
                const prepared = await prepareWAMessageMedia({ image }, { upload: waUploadToServer });
                imageMessage = prepared.imageMessage;
            }
            const wrapped = prepareA2UICommandMenu({ ...menuContent, imageMessage });
            const fullMsg = generateWAMessageFromContent(jid, wrapped, {
                logger,
                userJid: authState.creds.me?.id,
                messageId: options.messageId || generateMessageIDV2(authState.creds.me?.id || jid),
                ...options
            });
            await relayRichMessage(jid, fullMsg, { ...options, forceRichEdit: true });
            emitOwn(fullMsg);
            return fullMsg;
        },
        sendA2UIMessageRich: async (jid, content = {}, options = {}) => {
            if (!jid) throw new Boom('sendA2UIMessage requires a target JID', { statusCode: 400 });
            const { image, ...payload } = content || {};
            let imageMessage;
            if (image) {
                const prepared = await prepareWAMessageMedia({ image }, { upload: waUploadToServer });
                imageMessage = prepared.imageMessage;
            }
            const wrapped = prepareA2UIMessage({ ...payload, imageMessage });
            const fullMsg = generateWAMessageFromContent(jid, wrapped, {
                logger,
                userJid: authState.creds.me?.id,
                messageId: options.messageId || generateMessageIDV2(authState.creds.me?.id || jid),
                ...options
            });
            await relayRichMessage(jid, fullMsg, { ...options, forceRichEdit: true });
            emitOwn(fullMsg);
            return fullMsg;
        },
        sendMetaA2UI: async (jid, content = {}, options = {}) => relayPreparedRich('sendMetaA2UI', jid, prepareMetaA2UIMessage(content, options), options),
        sendAIRichCommandMenu: async (jid, content = {}, options = {}) => relayPreparedRich('sendAIRichCommandMenu', jid, prepareAIRichCommandMenu(content), options),
        sendSocialEntity: async (jid, content = {}, options = {}) => relayPreparedRich('sendSocialEntity', jid, prepareSocialEntityMessage(content), options),
        sendBotDiagnostics: async (jid, content = {}, options = {}) => {
            if (!jid) throw new Boom('sendBotDiagnostics requires a target JID', { statusCode: 400 });
            const { text = 'Bot diagnostics test', botBackend = 0, toolsUsed = [], isThinking = false, botJid = '867051314767696@bot' } = content;
            const wrapped = {
                messageContextInfo: { botMetadata: {
                        botRenderingConfigMetadata: BOT_RENDERING_CONFIG_METADATA,
                        botInfrastructureDiagnostics: { botBackend, toolsUsed, isThinking }
                    } },
                botForwardedMessage: { message: { richResponseMessage: { messageType: 1, submessages: [{ messageType: 2, messageText: text }], contextInfo: { isForwarded: true, forwardingScore: 1, forwardedAiBotMessageInfo: { botJid }, forwardOrigin: 4 } } } }
            };
            return relayPreparedRich('sendBotDiagnostics', jid, wrapped, options);
        },
        sendBotCommand: async (jid, content = {}, options = {}) => {
            if (!jid) throw new Boom('sendBotCommand requires a target JID', { statusCode: 400 });
            const { text = 'Bot command test', commandName = '', commandDescription = '', commandPrompt = '', botJid = '867051314767696@bot' } = content;
            const wrapped = buildBotRichResponse({ text, botJid, botMetadata: { commandMetadata: { commandName, commandDescription, commandPrompt } } });
            return relayPreparedRich('sendBotCommand', jid, wrapped, options);
        },
        sendBotPlanning: async (jid, content = {}, options = {}) => {
            if (!jid) throw new Boom('sendBotPlanning requires a target JID', { statusCode: 400 });
            const { text = 'Execution plan', steps = [], queryPlan = true, botJid = '867051314767696@bot' } = content;
            const submessages = [
                { messageType: proto.AIRichResponseSubMessageType.AI_RICH_RESPONSE_TEXT, messageText: text },
                ...steps.map(step => ({
                    messageType: proto.AIRichResponseSubMessageType.AI_RICH_RESPONSE_TEXT,
                    messageText: typeof step === 'string' ? step : `${step.title || step.name || 'Step'}${step.body ? `: ${step.body}` : ''}`
                }))
            ];
            const wrapped = buildBotRichResponse({
                botJid,
                submessages,
                capabilities: [
                    BotCapabilityType.AGENTIC_PLANNING,
                    ...(queryPlan ? [BotCapabilityType.QUERY_PLAN] : [])
                ]
            });
            return relayPreparedRich('sendBotPlanning', jid, wrapped, options);
        },
        sendBotToolResult: async (jid, content = {}, options = {}) => {
            if (!jid) throw new Boom('sendBotToolResult requires a target JID', { statusCode: 400 });
            const { text = 'Bot tool result test', toolCallId = `tool-${Date.now()}`, resolutionData, resolutionDataSerialized, botJid = '867051314767696@bot' } = content;
            const wrapped = buildBotRichResponse({
                text,
                botJid,
                capabilities: [BotCapabilityType.AGENTIC_PLANNING, BotCapabilityType.QUERY_PLAN],
                botMetadata: {
                    resolvedToolCallMetadata: {
                        toolCallId,
                        resolutionDataSerialized: resolutionDataSerialized ?? JSON.stringify(resolutionData ?? {})
                    }
                }
            });
            return relayPreparedRich('sendBotToolResult', jid, wrapped, options);
        },
        sendBotPlan: async (jid, content = {}, options = {}) => {
            if (!jid) throw new Boom('sendBotPlan requires a target JID', { statusCode: 400 });
            const { text = 'Execution plan', title = 'Execution plan', steps = [], estimatedCompletionTime, botJid = '867051314767696@bot' } = content;
            if (!Array.isArray(steps) || steps.length === 0) {
                throw new Boom('sendBotPlan requires at least one step', { statusCode: 400 });
            }
            const planningStatus = proto.BotProgressIndicatorMetadata.BotPlanningStepMetadata.PlanningStepStatus;
            const normalizedSteps = steps.map((step, index) => ({
                statusTitle: String(step.title || step.name || `Step ${index + 1}`),
                statusBody: String(step.body || step.description || ''),
                status: step.status === 'executing' ? planningStatus.EXECUTING
                    : step.status === 'finished' || step.status === 'completed' ? planningStatus.FINISHED
                        : planningStatus.PLANNED,
                isReasoning: step.isReasoning === true,
                isEnhancedSearch: step.isEnhancedSearch === true,
                ...(Array.isArray(step.sections) ? { sections: step.sections } : {})
            }));
            const wrapped = {
                messageContextInfo: { botMetadata: {
                        botRenderingConfigMetadata: BOT_RENDERING_CONFIG_METADATA,
                        capabilityMetadata: {
                            capabilities: [
                                proto.BotCapabilityMetadata.BotCapabilityType.AGENTIC_PLANNING,
                                proto.BotCapabilityMetadata.BotCapabilityType.QUERY_PLAN
                            ]
                        },
                        progressIndicatorMetadata: {
                            progressDescription: title,
                            stepsMetadata: normalizedSteps,
                            ...(estimatedCompletionTime ? { estimatedCompletionTime } : {})
                        }
                    } },
                botForwardedMessage: { message: { richResponseMessage: {
                            messageType: 1,
                            submessages: [{ messageType: 2, messageText: text }],
                            contextInfo: { isForwarded: true, forwardingScore: 1, forwardedAiBotMessageInfo: { botJid }, forwardOrigin: 4 }
                        } } }
            };
            return relayPreparedRich('sendBotPlan', jid, wrapped, options);
        },
        sendInteractiveContactCard: async (jid, content = {}, options = {}) => {
            if (!jid) throw new Boom('sendInteractiveContactCard requires a target JID', { statusCode: 400 });
            const prepared = prepareInteractiveContactCardMessage(content);
            return api.sendMessage(jid, prepared, options);
        },
        sendLocationButtonCard: async (jid, content = {}, options = {}) => {
            if (!jid) throw new Boom('sendLocationButtonCard requires a target JID', { statusCode: 400 });
            const prepared = prepareLocationButtonCardMessage(content);
            if (prepared.location?.jpegThumbnail) {
                prepared.location.jpegThumbnail = await normalizeLocationButtonCardThumbnail(prepared.location.jpegThumbnail);
            }
            return api.sendMessage(jid, prepared, options);
        },
        sendMenuButtonCard: async (jid, content = {}, options = {}) => {
            if (!jid) throw new Boom('sendMenuButtonCard requires a target JID', { statusCode: 400 });
            const prepared = prepareMenuButtonCardMessage(content);
            prepared.location.jpegThumbnail = await normalizeLocationButtonCardThumbnail(prepared.location.jpegThumbnail);
            const thumbnail = prepared.location.jpegThumbnail;
            if (!thumbnail || thumbnail[0] !== 0xff || thumbnail[1] !== 0xd8 || thumbnail[2] !== 0xff) {
                throw new Boom('sendMenuButtonCard thumbnail must be JPEG bytes; install sharp or jimp to convert other formats', { statusCode: 400 });
            }
            return api.sendMessage(jid, prepared, options);
        },
        sendRichWebview: async (jid, content = {}, options = {}) => {
            const { text = '', title, footer, image, caption, buttonText = 'Open', url, useWebview = true, toast, ...rest } = content;
            if (!url || typeof url !== 'string') {
                throw new Boom('sendRichWebview requires a URL', { statusCode: 400 });
            }
            const button = { text: buttonText, url, useWebview, ...(toast ? { toast } : {}), ...rest };
            return api.sendMessage(jid, {
                ...(image ? { image, caption: caption || text || title || buttonText } : { text: text || title || buttonText }),
                ...(footer ? { footer } : {}),
                nativeFlow: [button],
                ...(toast ? { toast } : {})
            }, options);
        },
        sendInteractiveTable: async (jid, table, options = {}) => {
            const { title = '', headers = [], rows = [], image, buttons = [], footer } = table || {};
            if (!Array.isArray(headers) || !Array.isArray(rows) || !Array.isArray(buttons)) {
                throw new Boom('sendInteractiveTable expects headers, rows, and buttons arrays', { statusCode: 400 });
            }
            const lines = [];
            if (title) lines.push(String(title));
            if (headers.length) lines.push(`| ${headers.map(String).join(' | ')} |`);
            if (headers.length) lines.push(`| ${headers.map(() => '---').join(' | ')} |`);
            for (const row of rows) {
                lines.push(`| ${(Array.isArray(row) ? row : [row]).map(value => String(value ?? '')).join(' | ') } |`);
            }
            const content = {
                ...(image ? { caption: lines.join('\n'), image } : { text: lines.join('\n') }),
                nativeFlow: buttons.map((button, index) => ({
                    id: button.id || `table_${index + 1}`,
                    text: button.text || button.buttonText || `Option ${index + 1}`
                })),
                ...(footer ? { footer } : {})
            };
            return api.sendMessage(jid, content, options);
        },
        sendAlbumMessage: async (jid, medias = [], options = {}) => {
            if (!jid) throw new Boom('sendAlbumMessage requires a target JID', { statusCode: 400 });
            if (!Array.isArray(medias) || medias.length < 2) {
                throw new Boom('sendAlbumMessage requires at least two media items', { statusCode: 400 });
            }
            const albumItems = medias.map((media) => {
                const raw = media?.type && media?.data ? media.data : (media?.image ?? media);
                if (media?.video || media?.type === 'video') {
                    const video = media?.video || raw;
                    const sourceUrl = typeof video === 'string' ? video : (video?.url || video?.videoUrl || '');
                    if (!sourceUrl) throw new Boom('Each video album item requires a video URL', { statusCode: 400 });
                    return { type: 'video', video: { ...video, url: sourceUrl } };
                }
                return { type: 'image', image: raw };
            });
            const wrapped = prepareVerticalAlbumMessage({
                items: albumItems,
                verificationMetadata: options.verificationMetadata
            });
            return relayPreparedRich('sendAlbumMessage', jid, wrapped, options);
        },
        sendVideoGridMessage: async (jid, videos = [], options = {}) => {
            if (!jid) throw new Boom('sendVideoGridMessage requires a target JID', { statusCode: 400 });
            if (!Array.isArray(videos) || videos.length < 2) {
                throw new Boom('sendVideoGridMessage requires at least two videos', { statusCode: 400 });
            }
            const wrapped = prepareVideoGridMessage({
                videos,
                verificationMetadata: options.verificationMetadata
            });
            return relayPreparedRich('sendVideoGridMessage', jid, wrapped, options);
        },
        sendHtmlMessage: async (jid, content = {}, options = {}) => {
            if (!jid) throw new Boom('sendHtmlMessage requires a target JID', { statusCode: 400 });
            const { html, trustedSources } = content;
            if (!html) throw new Boom('sendHtmlMessage requires html content', { statusCode: 400 });
            const wrapped = prepareHtmlMessage({ html, trustedSources });
            return relayPreparedRich('sendHtmlMessage', jid, wrapped, { ...options, forceRichEdit: true });
        },
        sendRichHtmlMessage: async (jid, content = {}, options = {}) => {
            if (!jid) throw new Boom('sendRichHtmlMessage requires a target JID', { statusCode: 400 });
            if (!content.html && !(Array.isArray(content.tabs) && content.tabs.length)) {
                throw new Boom('sendRichHtmlMessage requires html or tabs content', { statusCode: 400 });
            }
            const wrapped = prepareRichHtmlMessage(content);
            return relayPreparedRich('sendRichHtmlMessage', jid, wrapped, options);
        },
        sendRichMediaMessage: async (jid, content = {}, options = {}) => {
            if (!jid) throw new Boom('sendRichMediaMessage requires a target JID', { statusCode: 400 });
            if (!content || typeof content !== 'object' || Array.isArray(content)) {
                throw new Boom('sendRichMediaMessage content must be an object', { statusCode: 400 });
            }
            if (!content.media && !(Array.isArray(content.tabs) && content.tabs.length)) {
                throw new Boom('sendRichMediaMessage requires media or tabs content', { statusCode: 400 });
            }
            const wrapped = prepareRichMediaMessage(content);
            return relayPreparedRich('sendRichMediaMessage', jid, wrapped, options);
        },
        sendRichButtonGrid: async (jid, grid, options = {}) => {
            const { text, footer, cards = [] } = grid || {};
            if (!Array.isArray(cards) || cards.length === 0) {
                throw new Boom('sendRichButtonGrid expects at least one card', { statusCode: 400 });
            }
            const normalizedCards = cards.map((card, index) => {
                const buttons = card.buttons || card.nativeFlow || [];
                if (!Array.isArray(buttons) || buttons.length === 0) {
                    throw new Boom(`sendRichButtonGrid card ${index + 1} needs buttons`, { statusCode: 400 });
                }
                return {
                    ...card,
                    nativeFlow: buttons,
                    caption: card.caption || card.title || `Menu ${index + 1}`
                };
            });
            return api.sendMessage(jid, {
                ...(text ? { text } : {}),
                ...(footer ? { footer } : {}),
                cards: normalizedCards
            }, options);
        },
        sendGridImageRich: async (jid, images, opts) => relayPreparedRich('sendGridImageRich', jid, prepareGridImageMessage(images, opts), opts || {}),
        sendStatus: (content, jidList, options) => sendStatusHelper(api, content, jidList, options),
        sendVerticalAlbum: (jid, items, opts) => sendVerticalAlbumHelper(api, jid, items, opts),
        sendGridImage: (jid, images, opts) => sendGridImageHelper(api, jid, images, opts),
        sendVideoGrid: (jid, videos, opts) => sendVideoGridHelper(api, jid, videos, opts),
        updateMediaMessage: async (message) => {
            const content = assertMediaContent(message.message);
            const mediaKey = content.mediaKey;
            const meId = authState.creds.me.id;
            
            
            const node = encryptMediaRetryRequest(message.key, mediaKey, meId);
            const msgId = message.key.id;
            let request = mediaReuploadRequests.get(msgId);
            if (!request) {
                request = requestMediaReupload(node, msgId, mediaKey).finally(() => mediaReuploadRequests.delete(msgId));
                mediaReuploadRequests.set(msgId, request);
            }
            
            const media = await request;
            content.directPath = media.directPath;
            content.url = getUrlFromDirectPath(content.directPath, mediaHost);
            logger.debug({ directPath: media.directPath, key: message.key }, 'media update successful');
            ev.emit('messages.update', [{ key: message.key, update: { message: message.message } }]);
            return message;
        },
        setChatTheme: (jid, theme, options = {}) => relayMessage(jid, buildChatThemeProtocolMessage(buildThemeSetting(theme)), {
            ...options,
            additionalAttributes: { type: 'media', ...(options.additionalAttributes || {}) }
        }),
        setChatThemeColor: (jid, colorOptions = {}, options = {}) => relayMessage(jid, buildChatThemeProtocolMessage(buildSolidColorSetting(colorOptions)), {
            ...options,
            additionalAttributes: { type: 'media', ...(options.additionalAttributes || {}) }
        }),
        clearChatTheme: (jid, options = {}) => relayMessage(jid, buildChatThemeProtocolMessage(buildClearThemeSetting()), {
            ...options,
            additionalAttributes: { type: 'media', ...(options.additionalAttributes || {}) }
        }),
        setChatWallpaper: async (jid, image, options = {}) => {
            let customImage;
            if (Buffer.isBuffer(image) || (typeof image === 'object' && image !== null && 'url' in image)) {
                const { mediaKey, encFilePath, fileSha256, fileEncSha256 } = await encryptedStream(image, 'chat-wallpaper-image', { logger });
                let directPath;
                try {
                    const uploaded = await waUploadToServer(encFilePath, {
                        mediaType: 'chat-wallpaper-image',
                        fileEncSha256B64: fileEncSha256.toString('base64'),
                        timeoutMs: options.mediaUploadTimeoutMs
                    });
                    directPath = uploaded.directPath;
                }
                finally {
                    await unlink(encFilePath).catch(() => {});
                }
                if (!directPath) throw new Error('wallpaper upload returned no directPath');
                customImage = { directPath, mediaKey, fileEncSha256, fileSha256, dimLevel: options.dimLevel ?? 0 };
            }
            else {
                customImage = { dimLevel: 0, ...image };
            }
            return relayMessage(jid, buildChatThemeProtocolMessage(buildCustomImageSetting(customImage, options.settingTimestampMs ?? Date.now())), {
                ...options,
                additionalAttributes: { type: 'media', ...(options.additionalAttributes || {}) }
            });
        },
        sendMessage: async (jid, content, options = {}) => {
            const userJid = authState.creds.me.id;
            if (typeof content === 'object' &&
                'disappearingMessagesInChat' in content &&
                typeof content['disappearingMessagesInChat'] !== 'undefined' &&
                isJidGroup(jid)) {
                const { disappearingMessagesInChat } = content;
                const value = typeof disappearingMessagesInChat === 'boolean'
                    ? disappearingMessagesInChat
                        ? WA_DEFAULT_EPHEMERAL
                        : 0
                    : disappearingMessagesInChat;
                await groupToggleEphemeral(jid, value);
            }
            else {
                const isContentObject = typeof content === 'object' && content !== null;
                const isNeedBizAttrs = isContentObject && 'secureMetaServiceLabel' in content && !!content.secureMetaServiceLabel;
                const isAiMsg = isContentObject && 'ai' in content && !!content.ai;
                if (isContentObject) {
                    delete content.secureMetaServiceLabel;
                    delete content.ai;
                }
                const fullMsg = await generateWAMessage(jid, content, {
                    logger,
                    userJid,
                    getUrlInfo: text => getUrlInfo(text, {
                        thumbnailWidth: linkPreviewImageThumbnailWidth,
                        fetchOpts: {
                            timeout: 3000,
                            ...(httpRequestOptions || {})
                        },
                        logger,
                        uploadImage: generateHighQualityLinkPreview ? waUploadToServer : undefined
                    }),
                    
                    getProfilePicUrl: sock.profilePictureUrl,
                    getCallLink: sock.createCallLink,
                    upload: waUploadToServer,
                    mediaCache: config.mediaCache,
                    options: config.options,
                    messageId: generateMessageIDV2(sock.user?.id),
                    ...options
                });
                const isEventMsg = 'event' in content && !!content.event;
                const isDeleteMsg = 'delete' in content && !!content.delete;
                const isEditMsg = 'edit' in content && !!content.edit;
                const isPinMsg = 'pin' in content && !!content.pin;
                const isPollMessage = 'poll' in content && !!content.poll;
                const additionalAttributes = {};
                const additionalNodes = [];
                
                if (isDeleteMsg) {
                    
                    if (isJidGroup(content.delete?.remoteJid) && !content.delete?.fromMe) {
                        additionalAttributes.edit = '8';
                    }
                    else {
                        additionalAttributes.edit = '7';
                    }
                }
                else if (isEditMsg) {
                    additionalAttributes.edit = '1';
                }
                else if (isPinMsg) {
                    additionalAttributes.edit = '2';
                }
                else if (isPollMessage) {
                    additionalNodes.push({
                        tag: 'meta',
                        attrs: {
                            polltype: 'creation'
                        }
                    });
                }
                else if (isEventMsg) {
                    additionalNodes.push({
                        tag: 'meta',
                        attrs: {
                            event_type: 'creation'
                        }
                    });
                }
                else if (isAiMsg) {
                    if (!(isPnUser(jid) || isLidUser(jid))) {
                        throw new Boom('AI icon on message are only allowed in private chat', { statusCode: 400 });
                    }
                    if ('messageContextInfo' in fullMsg.message && !!fullMsg.message.messageContextInfo) {
                        fullMsg.message.messageContextInfo.supportPayload = BIZ_BOT_SUPPORT_PAYLOAD;
                    }
                    additionalNodes.push({
                        tag: 'bot',
                        attrs: {
                            biz_bot: '1'
                        },
                        content: undefined
                    });
                }
                
                
                const addonTarget = 'react' in content ? content.react?.key : 'pin' in content ? content.pin : undefined;
                if (addonTarget?.isGroupStatus) {
                    additionalNodes.push({ tag: 'meta', attrs: { is_group_status: 'true' } });
                }
                if (content?.sticker && content?.isLottie) {
                    if (fullMsg.message?.stickerMessage) {
                        fullMsg.message.stickerMessage.isLottie = true;
                    }
                }
                if (content?.spoiler) {
                    fullMsg.message = {
                        spoilerMessage: {
                            message: fullMsg.message
                        }
                    };
                }
                await relayMessage(jid, fullMsg.message, {
                    messageId: fullMsg.key.id,
                    useCachedGroupMetadata: options.useCachedGroupMetadata,
                    addBizAttributes: isNeedBizAttrs,
                    additionalAttributes,
                    statusJidList: options.statusJidList,
                    statusSetting: options.statusSetting,
                    additionalNodes,
                    useUserDevicesCache: options.useUserDevicesCache
                });
                if (config.emitOwnEvents) {
                    process.nextTick(async () => {
                        await messageMutex.mutex(() => upsertMessage(fullMsg, 'append'));
                    });
                }
                return fullMsg;
            }
        }
    };
    return api;
};

const MAX_ENC_MEDIA_TYPE_DEPTH = 10;
export const getEncMediaType = (message, depth = 0) => {
    if (!message || depth > MAX_ENC_MEDIA_TYPE_DEPTH) {
        return undefined;
    }
    const wrapped = message.deviceSentMessage ||
        message.ephemeralMessage ||
        message.groupMentionedMessage ||
        message.viewOnceMessageV2Extension ||
        message.viewOnceMessage ||
        message.viewOnceMessageV2 ||
        message.documentWithCaptionMessage ||
        message.spoilerMessage ||
        message.botInvokeMessage ||
        message.associatedChildMessage ||
        message.pollCreationOptionImageMessage;
    if (wrapped) {
        return getEncMediaType(wrapped.message, depth + 1);
    }
    if (message.imageMessage) return 'image';
    if (message.instantImageMessage) return 'instant_image';
    if (message.instantVideoMessage) return 'instant_video';
    if (message.stickerMessage) return 'sticker';
    if (message.stickerPackMessage || message.audioStickerPackMessage) return 'sticker_pack';
    if (message.lottieStickerMessage || message.audioStickerMessage) return 'sticker';
    if (message.locationMessage) return message.locationMessage.isLive ? 'livelocation' : 'location';
    if (message.liveLocationMessage) return 'livelocation';
    if (message.contactMessage) return 'vcard';
    if (message.contactsArrayMessage) return 'contact_array';
    if (message.documentMessage) return 'document';
    if (message.audioMessage) return message.audioMessage.ptt ? 'ptt' : 'audio';
    if (message.videoMessage) return message.videoMessage.gifPlayback ? 'gif' : 'video';
    if (message.ptvMessage) return 'ptv';
    if (message.buttonsResponseMessage) return 'buttons_response';
    if (message.listMessage) return 'list';
    if (message.listResponseMessage) return 'list_response';
    if (message.orderMessage) return 'order';
    if (message.productMessage) return 'product';
    if (message.groupInviteMessage || message.eventInviteMessage) return 'url';
    if (message.interactiveResponseMessage) return 'native_flow_response';
    if (message.messageHistoryBundle) return 'group_history';
    if (message.musicMessage) return 'music';
    if (message.albumMessage) return 'collection';
    const container = message.questionMessage || message.questionReplyMessage || message.newsletterAdminProfileMessage;
    return container ? getEncMediaType(container.message, depth + 1) : undefined;
};
const getStanzaClassificationContent = (message) => {
    let content = normalizeMessageContent(message);
    for (let i = 0; i < 5 && content?.spoilerMessage?.message; i++) {
        content = normalizeMessageContent(content.spoilerMessage.message);
    }
    return content;
};
const getMessageType = (message) => {
    const normalizedMessage = getStanzaClassificationContent(message);
    if (!normalizedMessage) {
        return 'text';
    }
    if (normalizedMessage.reactionMessage || normalizedMessage.encReactionMessage) {
        return 'reaction';
    }
    if (normalizedMessage.pollCreationMessage ||
        normalizedMessage.pollCreationMessageV2 ||
        normalizedMessage.pollCreationMessageV3 ||
        normalizedMessage.pollCreationMessageV5 ||
        normalizedMessage.pollCreationMessageV6 ||
        normalizedMessage.pollUpdateMessage) {
        return 'poll';
    }
    if (normalizedMessage.eventMessage) {
        return 'event';
    }
    const mediaType = getMediaType(normalizedMessage);
    const blobTypes = ['image', 'video', 'gif', 'audio', 'ptt', 'sticker', 'document', 'product'];
    if (mediaType && blobTypes.includes(mediaType)) {
        return 'media';
    }
    return 'text';
};
