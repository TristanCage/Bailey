import { Boom } from '@hapi/boom';
import { proto } from '../../WAProto/index.js';
import {
	encodeSignedDeviceIdentity,
	generateMessageIDV2,
	generateWAMessage,
	getContentType,
	getMediaType,
	normalizeMessageContent,
	unixTimestampSeconds
} from '../Utils/index.js';
import { areJidsSameUser, isJidGroup, isLidUser, isPnUser, jidDecode, jidNormalizedUser } from '../WABinary/index.js';

const PERSONAL_GROUP_VERSION_TTL_MS = 24 * 60 * 60 * 1000;
const PERSONAL_GROUP_ALLOW_TTL_S = 30 * 24 * 60 * 60;
const PERSONAL_GROUP_MAX = 100;
const personalGroupMessages = new Map();

const recordIdOf = (jid, id) => `${jid}/${id}`;
const userOf = (jid) => (typeof jid === 'string' ? jidDecode(jid)?.user : undefined);
const isLidJid = (jid) => !!jid && (isLidUser(jid) || jid.endsWith('@hosted.lid'));
const isPnJid = (jid) => !!jid && (isPnUser(jid) || jid.endsWith('@hosted'));
const participantUserIds = (participant) =>
	[...new Set([userOf(participant.id), userOf(participant.lid), userOf(participant.phoneNumber)].filter(Boolean))];

const prunePersonalGroupMessages = () => {
	const now = Date.now();
	for (const [key, entry] of personalGroupMessages) {
		if (entry.expiresAtMs <= now) {
			personalGroupMessages.delete(key);
		}
	}
	while (personalGroupMessages.size > PERSONAL_GROUP_MAX) {
		personalGroupMessages.delete(personalGroupMessages.keys().next().value);
	}
};

export const rememberPersonalGroupMessage = async (sock, jid, id, { versions, base, allow }) => {
	const key = recordIdOf(jid, id);
	prunePersonalGroupMessages();
	const entry = {
		versions: versions || new Map(),
		base,
		allow: new Set(allow || []),
		expiresAtMs: Date.now() + PERSONAL_GROUP_VERSION_TTL_MS
	};
	personalGroupMessages.delete(key);
	personalGroupMessages.set(key, entry);
	try {
		await sock.authState.keys.set({
			'personal-group': {
				[key]: { allow: [...entry.allow], expiresAtS: unixTimestampSeconds() + PERSONAL_GROUP_ALLOW_TTL_S }
			}
		});
	} catch (err) {
		sock.logger?.warn?.({ err, jid, id }, 'failed to persist personal group message record');
	}
};

const loadPersonalGroupMessage = async (sock, jid, id) => {
	const key = recordIdOf(jid, id);
	let entry = personalGroupMessages.get(key);
	if (entry) {
		if (entry.expiresAtMs <= Date.now()) {
			personalGroupMessages.delete(key);
			entry = undefined;
		} else {
			return { found: true, versions: entry.versions, base: entry.base, allow: entry.allow };
		}
	}
	try {
		const { [key]: record } = await sock.authState.keys.get('personal-group', [key]);
		if (record) {
			if (record.expiresAtS <= unixTimestampSeconds()) {
				await sock.authState.keys.set({ 'personal-group': { [key]: null } });
				return undefined;
			}
			return { found: true, versions: new Map(), base: undefined, allow: new Set(record.allow || []) };
		}
	} catch (err) {
		sock.logger?.warn?.({ err, jid, id }, 'failed to read personal group message record');
	}
	return undefined;
};

export const resolvePersonalGroupRetry = async (sock, jid, id, requester) => {
	if (!isJidGroup(jid)) return undefined;
	const entry = await loadPersonalGroupMessage(sock, jid, id);
	if (!entry) return undefined;

	const me = sock.authState.creds.me || {};
	const ownUsers = new Set([userOf(me.id), userOf(me.lid)].filter(Boolean));
	const candidates = [];
	const requesterUser = userOf(requester);
	if (requesterUser) candidates.push(requesterUser);
	try {
		const normalized = jidNormalizedUser(requester);
		const alternate = isLidJid(normalized)
			? await sock.signalRepository.lidMapping.getPNForLID(normalized)
			: isPnJid(normalized)
				? await sock.signalRepository.lidMapping.getLIDForPN(normalized)
				: undefined;
		if (alternate) candidates.push(userOf(alternate));
	} catch (err) {
		sock.logger?.debug?.({ err, requester, jid }, 'failed to resolve alternate address for personal group retry');
	}

	const isOwn = candidates.some((candidate) => ownUsers.has(candidate));
	const allowed = isOwn || candidates.some((candidate) => entry.allow.has(candidate));
	if (!allowed) {
		return { found: true, allowed: false };
	}

	if (isOwn) {
		return { found: true, allowed: true, message: entry.base };
	}

	let message;
	for (const candidate of candidates) {
		message = entry.versions.get(candidate);
		if (message) break;
	}
	return { found: true, allowed: true, message };
};

const stanzaTypeOf = (message) => {
	const normalized = normalizeMessageContent(message);
	if (!normalized) return 'text';
	if (normalized.reactionMessage || normalized.encReactionMessage) return 'reaction';
	if (
		normalized.pollCreationMessage ||
		normalized.pollCreationMessageV2 ||
		normalized.pollCreationMessageV3 ||
		normalized.pollCreationMessageV5 ||
		normalized.pollCreationMessageV6 ||
		normalized.pollUpdateMessage
	) {
		return 'poll';
	}
	if (normalized.eventMessage) return 'event';
	const mediaType = getMediaType(normalized);
	if (mediaType && ['image', 'video', 'gif', 'audio', 'ptt', 'sticker', 'document', 'product'].includes(mediaType)) {
		return 'media';
	}
	return 'text';
};

const describeMember = (participant) => {
	const id = participant.id;
	const lid = participant.lid || (isLidJid(id) ? id : undefined);
	const phoneNumber = participant.phoneNumber || (isPnJid(id) ? id : undefined);
	const number = userOf(id) || userOf(lid) || userOf(phoneNumber);
	return {
		id,
		jid: id,
		lid,
		phoneNumber,
		pn: phoneNumber,
		username: participant.username,
		admin: participant.admin ?? null,
		isAdmin: !!participant.admin,
		number,
		tag: number ? `@${number}` : undefined
	};
};

const normalizeVersionContent = (member, version) => {
	if (typeof version === 'string') {
		return {
			text: version,
			...(member.tag && version.includes(member.tag) ? { mentions: [member.id] } : {})
		};
	}
	if (version && typeof version === 'object' && !Array.isArray(version)) {
		const copy = { ...version };
		if (typeof copy.text === 'string' && member.tag && copy.text.includes(member.tag)) {
			const mentions = Array.isArray(copy.mentions) ? [...copy.mentions] : [];
			if (!mentions.some((jid) => areJidsSameUser(jid, member.id))) {
				mentions.push(member.id);
			}
			copy.mentions = mentions;
		}
		return copy;
	}
	throw new Boom('perMember versions must be a string or a message content object', { statusCode: 400 });
};

const resolveMemberTargets = async (sock, groupData, members, targets, optionName) => {
	const rawList = Array.isArray(targets) ? targets : [targets];
	const list = rawList.flatMap((target) =>
		typeof target === 'string' ? target.split(/[,\s]+/).map((value) => value.trim()).filter(Boolean) : [target]
	);
	const selected = new Set();
	const ownerUsers = new Set([userOf(groupData?.owner), userOf(groupData?.ownerPn)].filter(Boolean));

	for (const target of list) {
		if (typeof target === 'function') {
			for (const member of members) {
				if (await target(member)) selected.add(member.id);
			}
			continue;
		}
		if (typeof target !== 'string' || !target.trim()) {
			throw new Boom(`${optionName}: target must be a JID, phone number, 'admin', 'owner' or a function`, { statusCode: 400 });
		}
		const raw = target.trim();
		if (raw === 'all') {
			members.forEach((member) => selected.add(member.id));
			continue;
		}
		if (raw === 'admin') {
			members.filter((member) => !!member.admin).forEach((member) => selected.add(member.id));
			continue;
		}
		if (raw === 'owner') {
			members.filter((member) => participantUserIds(member).some((user) => ownerUsers.has(user))).forEach((member) => selected.add(member.id));
			continue;
		}

		let jid = raw.includes('@') ? raw : undefined;
		if (!jid) {
			const digits = raw.replace(/\D/g, '');
			if (!digits) {
				throw new Boom(`${optionName}: invalid target ${raw}`, { statusCode: 400 });
			}
			jid = `${digits}@s.whatsapp.net`;
		}
		const users = new Set([userOf(jid)].filter(Boolean));
		try {
			const alternate = isLidJid(jid)
				? await sock.signalRepository.lidMapping.getPNForLID(jid)
				: isPnJid(jid)
					? await sock.signalRepository.lidMapping.getLIDForPN(jid)
					: undefined;
			if (alternate) users.add(userOf(alternate));
		} catch (err) {
			sock.logger?.debug?.({ err, target: raw }, 'failed to resolve alternate address for member target');
		}

		const found = members.filter((member) => participantUserIds(member).some((user) => users.has(user)));
		if (!found.length) {
			throw new Boom(`${optionName}: ${raw} is not a member of the group`, { statusCode: 400, data: { target: raw } });
		}
		found.forEach((member) => selected.add(member.id));
	}
	return selected;
};

const sameDevice = (a, b) => {
	const decodedA = jidDecode(a);
	const decodedB = jidDecode(b);
	if (!decodedA || !decodedB) return false;
	return decodedA.user === decodedB.user && (decodedA.device ?? 0) === (decodedB.device ?? 0);
};

const buildAutoMentionContent = (baseContent, member) => {
	const copy = { ...baseContent };
	let changed = false;
	if (typeof copy.text === 'string') {
		copy.text = `${member.tag} ${copy.text}`;
		changed = true;
	}
	else if (typeof copy.caption === 'string') {
		copy.caption = `${member.tag} ${copy.caption}`;
		changed = true;
	}
	if (!changed) return copy;
	const mentions = Array.isArray(copy.mentions) ? [...copy.mentions] : [];
	if (!mentions.some((jid) => areJidsSameUser(jid, member.id))) {
		mentions.push(member.id);
	}
	copy.mentions = mentions;
	return copy;
};

const pickVersion = async (sock, options, members, groupData, candidateIds, baseContent) => {
	const memberById = new Map(members.map((member) => [member.id, member]));
	const planned = [];
	const excluded = [];

	if (options.perMember === undefined) {
		for (const id of candidateIds) {
			const member = memberById.get(id);
			const content = options.autoMention === true ? buildAutoMentionContent(baseContent, member) : null;
			planned.push({ member, content, autoMention: options.autoMention === true });
		}
		return { planned, excluded };
	}

	if (typeof options.perMember === 'function') {
		for (const id of candidateIds) {
			const member = memberById.get(id);
			const version = await options.perMember(member);
			if (version === false || version === null || version === undefined) {
				excluded.push(member.id);
				continue;
			}
			planned.push({ member, content: normalizeVersionContent(member, version) });
		}
		return { planned, excluded };
	}

	if (options.perMember && typeof options.perMember === 'object' && !Array.isArray(options.perMember)) {
		const versionsByMember = new Map();
		for (const [target, version] of Object.entries(options.perMember)) {
			if (version === false || version === null || version === undefined) continue;
			const ids = await resolveMemberTargets(sock, groupData, members, target, 'perMember');
			for (const id of ids) {
				if (candidateIds.has(id)) versionsByMember.set(id, version);
			}
		}
		for (const id of candidateIds) {
			const member = memberById.get(id);
			if (versionsByMember.has(id)) {
				planned.push({ member, content: normalizeVersionContent(member, versionsByMember.get(id)) });
			} else {
				excluded.push(member.id);
			}
		}
		return { planned, excluded };
	}

	throw new Boom('perMember must be a function or an object', { statusCode: 400 });
};

export const sendPersonalGroupMessage = async (sock, jid, content, options = {}, runtime = {}) => {
	if (!isJidGroup(jid)) {
		throw new Boom('sendPersonalGroupMessage can only be used with a group JID', { statusCode: 400 });
	}
	if (!content || typeof content !== 'object' || Array.isArray(content)) {
		throw new Boom('sendPersonalGroupMessage requires a base message content object', { statusCode: 400 });
	}
	const authState = sock.authState;
	const logger = sock.logger;
	const me = authState?.creds?.me;
	if (!me?.id) {
		throw new Boom('Not authenticated', { statusCode: 401 });
	}
	const meId = me.id;
	const meLid = me.lid;
	const ownUsers = new Set([userOf(meId), userOf(meLid)].filter(Boolean));

	const groupData = await sock.groupMetadata(jid);
	if (!groupData || !Array.isArray(groupData.participants)) {
		throw new Boom('Invalid group metadata', { statusCode: 400 });
	}

	const members = groupData.participants.map(describeMember);
	const isOwnMember = (member) => participantUserIds(member).some((user) => ownUsers.has(user));

	let candidateIds = new Set(members.filter((member) => !isOwnMember(member)).map((member) => member.id));
	let only = options.only ?? options.include ?? options.targets ?? options.target;
	let except = options.except ?? options.exclude;

	if (only === undefined && options.ghost !== undefined) {
		const ghost = options.ghost;
		const collect = (value) => (value === undefined ? [] : Array.isArray(value) ? value : [value]);
		if (ghost && typeof ghost === 'object' && !Array.isArray(ghost)) {
			only = ghost.to;
		} else if (ghost === true || ghost === 'all') {
			only = undefined;
		} else if (Array.isArray(ghost)) {
			const all = collect(ghost);
			const excludedTargets = all.filter((target) => typeof target === 'string' && target.startsWith('!')).map((target) => target.slice(1));
			const includedTargets = all.filter((target) => !(typeof target === 'string' && target.startsWith('!')));
			if (includedTargets.length) only = includedTargets;
			if (excludedTargets.length) except = [...collect(except), ...excludedTargets];
		} else if (typeof ghost === 'string' && ghost.startsWith('!')) {
			except = [...collect(except), ghost.slice(1)];
		} else {
			only = ghost;
		}
	}

	if (only !== undefined && only !== null) {
		const allowed = await resolveMemberTargets(sock, groupData, members, only, 'only');
		candidateIds = new Set([...candidateIds].filter((id) => allowed.has(id)));
	}
	if (except !== undefined && except !== null) {
		const denied = await resolveMemberTargets(sock, groupData, members, except, 'except');
		for (const id of denied) candidateIds.delete(id);
	}
	const adminIds = new Set(members.filter((member) => !!member.admin).map((member) => member.id));
	if (options.adminOnly === true) {
		for (const id of [...candidateIds]) {
			if (!adminIds.has(id)) candidateIds.delete(id);
		}
	} else {
		const includeAdmins = options.includeAdmins === true || options.excludeAdmins === false;
		if (!includeAdmins) {
			for (const id of adminIds) candidateIds.delete(id);
		}
	}

	const { planned, excluded: versionExcluded } = await pickVersion(sock, options, members, groupData, candidateIds, content);
	const excluded = [...new Set([
		...members.filter((member) => !isOwnMember(member) && !candidateIds.has(member.id)).map((member) => member.id),
		...versionExcluded
	])];
	if (!planned.length) {
		throw new Boom('No group members selected for the personal group message', {
			statusCode: 400,
			data: { excluded }
		});
	}

	const msgId = options.messageId || generateMessageIDV2(meId);
	const timestamp = options.timestamp || new Date();
	const genOptions = {
		logger,
		userJid: meId,
		upload: sock.waUploadToServer,
		...(runtime.mediaCache ? { mediaCache: runtime.mediaCache } : {}),
		...(runtime.configOptions ? { options: runtime.configOptions } : {}),
		messageId: msgId,
		timestamp,
		...(options.quoted ? { quoted: options.quoted } : {})
	};

	const baseFull = await generateWAMessage(jid, content, { ...genOptions });
	const baseMessage = baseFull.message;
	const baseKind = getContentType(normalizeMessageContent(baseMessage));
	const baseMediaKey = ['imageMessage', 'videoMessage', 'documentMessage', 'audioMessage', 'stickerMessage'].includes(baseKind)
		? baseKind
		: undefined;

	for (const item of planned) {
		if (!item.content) {
			item.message = baseMessage;
			continue;
		}
		if (item.autoMention && baseMediaKey) {
			const baseMedia = baseMessage[baseMediaKey];
			const mediaCopy = { ...baseMedia };
			if (item.content.caption !== undefined) mediaCopy.caption = item.content.caption;
			if (Array.isArray(item.content.mentions) && item.content.mentions.length) {
				mediaCopy.contextInfo = { ...(mediaCopy.contextInfo || {}), mentionedJid: item.content.mentions };
			}
			item.message = proto.Message.create({ ...baseMessage, [baseMediaKey]: mediaCopy });
			if (baseMessage.messageContextInfo) item.message.messageContextInfo = baseMessage.messageContextInfo;
			continue;
		}
		const versionFull = await generateWAMessage(jid, item.content, { ...genOptions });
		const versionMessage = versionFull.message;
		const versionKind = getContentType(normalizeMessageContent(versionMessage));
		if (baseKind && versionKind && baseKind !== versionKind) {
			throw new Boom('perMember: every version must be the same kind of message as the base content', {
				statusCode: 400,
				data: { member: item.member.id, expected: baseKind, got: versionKind }
			});
		}
		if (baseMessage.messageContextInfo) {
			versionMessage.messageContextInfo = baseMessage.messageContextInfo;
		}
		item.message = versionMessage;
	}

	const groupAddressingMode = groupData.addressingMode === 'lid' ? 'lid' : (groupData.addressingMode || (meLid ? 'lid' : 'pn'));
	const senderIdentity = groupAddressingMode === 'lid' && meLid ? meLid : meId;
	const ownLookupJid = jidNormalizedUser(senderIdentity);
	const lookupJids = [...new Set([...planned.map((item) => item.member.id), ownLookupJid].filter(Boolean))];
	const groupDevices = await sock.getUSyncDevices(lookupJids, options.useUserDevicesCache !== false, false);

	const userToPlanned = new Map();
	for (const item of planned) {
		for (const user of participantUserIds(item.member)) userToPlanned.set(user, item);
	}
	const memberDevices = new Map(planned.map((item) => [item.member.id, []]));
	const meRecipients = [];
	const seenDeviceJids = new Set();

	for (const device of groupDevices || []) {
		const deviceJid = device?.jid;
		if (!deviceJid || seenDeviceJids.has(deviceJid)) continue;
		if (sameDevice(deviceJid, meId) || (meLid && sameDevice(deviceJid, meLid))) continue;
		const decoded = jidDecode(deviceJid);
		if (!decoded) continue;
		const deviceUsers = new Set([device.user, decoded.user].filter(Boolean));
		const isOwn = [...deviceUsers].some((user) => ownUsers.has(user));
		if (isOwn) {
			seenDeviceJids.add(deviceJid);
			meRecipients.push(deviceJid);
			continue;
		}
		let matched;
		for (const user of deviceUsers) {
			matched = userToPlanned.get(user);
			if (matched) break;
		}
		if (!matched) continue;
		seenDeviceJids.add(deviceJid);
		memberDevices.get(matched.member.id).push(deviceJid);
	}

	const extraAttrs = {};
	const mediaType = getMediaType(normalizeMessageContent(baseMessage));
	if (mediaType && ['image', 'video', 'gif', 'audio', 'ptt', 'document', 'sticker'].includes(mediaType)) {
		extraAttrs.mediatype = mediaType;
	}

	const allDeviceJids = [...new Set([...meRecipients, ...planned.flatMap((item) => memberDevices.get(item.member.id))])];
	if (allDeviceJids.length) {
		try {
			await sock.assertSessions(allDeviceJids, true);
		} catch (err) {
			logger?.warn?.({ err, jid }, 'assertSessions failed for personal group message');
		}
	}

	const participantNodes = [];
	let shouldIncludeDeviceIdentity = false;
	if (meRecipients.length) {
		const meMsg = {
			deviceSentMessage: {
				destinationJid: jid,
				message: baseMessage
			},
			messageContextInfo: baseMessage.messageContextInfo
		};
		try {
			const result = await sock.createParticipantNodes(meRecipients, meMsg, extraAttrs);
			participantNodes.push(...result.nodes);
			shouldIncludeDeviceIdentity = shouldIncludeDeviceIdentity || result.shouldIncludeDeviceIdentity;
		} catch (err) {
			logger?.warn?.({ err, jid }, 'failed to encrypt personal group message for own devices');
		}
	}

	const delivered = [];
	const failed = [];
	for (const item of planned) {
		const devices = memberDevices.get(item.member.id);
		if (!devices.length) {
			failed.push(item.member.id);
			continue;
		}
		try {
			const result = await sock.createParticipantNodes(devices, item.message, extraAttrs);
			if (result.nodes.length) {
				participantNodes.push(...result.nodes);
				shouldIncludeDeviceIdentity = shouldIncludeDeviceIdentity || result.shouldIncludeDeviceIdentity;
				delivered.push(item.member.id);
			} else {
				failed.push(item.member.id);
			}
		} catch (err) {
			logger?.warn?.({ err, jid, member: item.member.id }, 'failed to encrypt personal group message for member');
			failed.push(item.member.id);
		}
	}

	if (!delivered.length) {
		throw new Boom('Could not encrypt the personal group message for any member', {
			statusCode: 500,
			data: { failed }
		});
	}
	if (failed.length) {
		logger?.warn?.({ jid, failed }, 'some members could not be reached for the personal group message');
	}

	const binaryNodeContent = [
		{ tag: 'enc', attrs: { v: '2', type: 'skmsg', ...extraAttrs } },
		{ tag: 'participants', attrs: {}, content: participantNodes }
	];
	if (shouldIncludeDeviceIdentity) {
		binaryNodeContent.push({
			tag: 'device-identity',
			attrs: {},
			content: encodeSignedDeviceIdentity(authState.creds.account, true)
		});
	}
	const stanza = {
		tag: 'message',
		attrs: {
			id: msgId,
			to: jid,
			type: stanzaTypeOf(baseMessage),
			addressing_mode: groupAddressingMode,
			...(groupData.ephemeralDuration ? { expiration: groupData.ephemeralDuration.toString() } : {})
		},
		content: binaryNodeContent
	};

	const versions = new Map();
	const allow = new Set(ownUsers);
	for (const item of planned) {
		if (!delivered.includes(item.member.id)) continue;
		for (const user of participantUserIds(item.member)) {
			versions.set(user, item.message);
			allow.add(user);
		}
	}
	await rememberPersonalGroupMessage(sock, jid, msgId, { versions, base: baseMessage, allow });

	await sock.sendNode(stanza);

	if (runtime.emitOwnEvents) {
		process.nextTick(async () => {
			try {
				await sock.messageMutex.mutex(() => sock.upsertMessage(baseFull, 'append'));
			} catch (err) {
				logger?.warn?.({ err, jid, msgId }, 'failed to emit own personal group message event');
			}
		});
	}

	return { ...baseFull, delivered, failed, excluded, messageId: msgId };
};
