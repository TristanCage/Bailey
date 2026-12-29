import { jidDecode } from '../WABinary/index.js';

const COPY_NATIVE_FLOW = 'cta_copy';
const MAX_CTA_BUTTONS = 3;

const hasCopyButton = (message) => !!message?.nativeFlowMessage?.buttons?.some(button => button.name === COPY_NATIVE_FLOW);

const hasHeaderMedia = (header) => !!(header?.imageMessage || header?.videoMessage || header?.documentMessage || header?.locationMessage);

const parseCopyButtonParams = (paramsJson) => {
    try {
        const parsed = JSON.parse(paramsJson ?? '');
        if (typeof parsed?.copy_code !== 'string' || !parsed.copy_code) {
            return undefined;
        }
        return {
            displayText: typeof parsed.display_text === 'string' ? parsed.display_text : undefined,
            copyCode: parsed.copy_code
        };
    }
    catch {
        return undefined;
    }
};

const toCopyOfferMessage = (message) => {
    const { header, nativeFlowMessage } = message;
    const buttons = nativeFlowMessage?.buttons ?? [];
    if (hasHeaderMedia(header) || nativeFlowMessage?.messageParamsJson) {
        return undefined;
    }
    const copyIndex = buttons.findIndex(b => b.name === COPY_NATIVE_FLOW);
    if (copyIndex === -1) {
        return undefined;
    }
    const parsed = parseCopyButtonParams(buttons[copyIndex]?.buttonParamsJson);
    if (!parsed) {
        return undefined;
    }
    const title = header?.title || parsed.displayText || 'Copy code';
    const remainingButtons = buttons.filter((_, idx) => idx !== copyIndex);
    return {
        ...message,
        ...(header ? { header: { ...header, title: undefined } } : {}),
        nativeFlowMessage: {
            ...nativeFlowMessage,
            buttons: remainingButtons,
            messageParamsJson: JSON.stringify({
                limited_time_offer: {
                    text: title,
                    url: '',
                    copy_code: parsed.copyCode
                }
            })
        }
    };
};

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const containsWholeCode = (text, code) => new RegExp(`(?<![A-Za-z0-9_-])${escapeRegExp(code)}(?![A-Za-z0-9_-])`).test(text);
const containsWholeUrl = (text, url) => new RegExp(`(?<![A-Za-z0-9_/:.?#&=%~+-])${escapeRegExp(url)}(?![A-Za-z0-9_/:.?#&=%~+-])`).test(text);

const stripLimitedTimeOfferParams = (paramsJson) => {
    try {
        const parsed = JSON.parse(paramsJson);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return undefined;
        }
        const rest = {};
        for (const [key, value] of Object.entries(parsed)) {
            if (key !== 'limited_time_offer') {
                rest[key] = value;
            }
        }
        return Object.keys(rest).length > 0 ? JSON.stringify(rest) : undefined;
    }
    catch {
        return undefined;
    }
};

const buildWithoutOfferCard = (message, buttons, paramsJson, bodyText) => {
    const remainingParams = stripLimitedTimeOfferParams(paramsJson);
    const nativeFlowMessage = {
        ...message.nativeFlowMessage,
        buttons
    };
    if (remainingParams !== undefined) {
        nativeFlowMessage.messageParamsJson = remainingParams;
    }
    else {
        delete nativeFlowMessage.messageParamsJson;
    }
    return {
        ...message,
        ...(bodyText !== undefined ? { body: { ...message.body, text: bodyText } } : {}),
        nativeFlowMessage
    };
};

const toLinkedDeviceOfferMessage = (message) => {
    const paramsJson = message.nativeFlowMessage?.messageParamsJson;
    if (!paramsJson) {
        return undefined;
    }
    let offer;
    try {
        const parsed = JSON.parse(paramsJson);
        if (parsed?.limited_time_offer && typeof parsed.limited_time_offer === 'object') {
            offer = parsed.limited_time_offer;
        }
    }
    catch {
        return undefined;
    }
    if (!offer) {
        return undefined;
    }
    const buttons = message.nativeFlowMessage?.buttons ?? [];
    const hasQuickReply = buttons.some(b => b.name === 'quick_reply');
    const hasAnyCopyButton = buttons.some(b => b.name === COPY_NATIVE_FLOW);
    const canAddCtaButton = buttons.length < MAX_CTA_BUTTONS && !hasQuickReply;
    const displayText = typeof offer.text === 'string' && offer.text ? offer.text : 'Copy code';
    const copyCode = typeof offer.copy_code === 'string' && offer.copy_code ? offer.copy_code : undefined;
    const offerUrl = typeof offer.url === 'string' && offer.url ? offer.url : undefined;
    if (copyCode) {
        const hasSameCopyCode = buttons.some(b => {
            if (b.name !== COPY_NATIVE_FLOW || !b.buttonParamsJson) {
                return false;
            }
            try {
                const parsed = JSON.parse(b.buttonParamsJson);
                return parsed?.copy_code === copyCode;
            }
            catch {
                return false;
            }
        });
        if (hasSameCopyCode) {
            return buildWithoutOfferCard(message, buttons, paramsJson);
        }
        const buttonLabel = displayText.includes(copyCode) ? displayText : `${displayText}: ${copyCode}`;
        if (canAddCtaButton) {
            return buildWithoutOfferCard(message, [
                ...buttons,
                {
                    name: COPY_NATIVE_FLOW,
                    buttonParamsJson: JSON.stringify({ display_text: buttonLabel, copy_code: copyCode })
                }
            ], paramsJson);
        }
        const existingBody = message.body?.text ?? '';
        const nextBody = containsWholeCode(existingBody, copyCode)
            ? undefined
            : existingBody
                ? `${existingBody}\n\n${buttonLabel}`
                : buttonLabel;
        if (hasAnyCopyButton) {
            return buildWithoutOfferCard(message, buttons, paramsJson, nextBody);
        }
        if (nextBody === undefined) {
            return undefined;
        }
        return {
            ...message,
            body: {
                ...message.body,
                text: nextBody
            }
        };
    }
    if (offerUrl) {
        const hasSameUrl = buttons.some(b => {
            if (b.name !== 'cta_url' || !b.buttonParamsJson) {
                return false;
            }
            try {
                const parsed = JSON.parse(b.buttonParamsJson);
                return parsed?.url === offerUrl;
            }
            catch {
                return false;
            }
        });
        if (hasSameUrl) {
            return undefined;
        }
        if (canAddCtaButton) {
            return {
                ...message,
                nativeFlowMessage: {
                    ...message.nativeFlowMessage,
                    buttons: [
                        ...buttons,
                        {
                            name: 'cta_url',
                            buttonParamsJson: JSON.stringify({ display_text: displayText, url: offerUrl, merchant_url: offerUrl })
                        }
                    ]
                }
            };
        }
        const existingBody = message.body?.text ?? '';
        if (containsWholeUrl(existingBody, offerUrl)) {
            return undefined;
        }
        const line = `${displayText}: ${offerUrl}`;
        return {
            ...message,
            body: {
                ...message.body,
                text: existingBody ? `${existingBody}\n\n${line}` : line
            }
        };
    }
    return undefined;
};

export const patchInteractiveMessageForDevice = (message, recipientJid) => {
    if (!message || typeof message !== 'object') {
        return message;
    }
    if (message.deviceSentMessage?.message) {
        const patchedInner = patchInteractiveMessageForDevice(message.deviceSentMessage.message, recipientJid);
        if (patchedInner === message.deviceSentMessage.message) {
            return message;
        }
        return {
            ...message,
            deviceSentMessage: {
                ...message.deviceSentMessage,
                message: patchedInner
            }
        };
    }
    const interactive = message.interactiveMessage;
    if (!interactive) {
        return message;
    }
    if ((jidDecode(recipientJid)?.device ?? 0) > 0) {
        const forLinked = toLinkedDeviceOfferMessage(interactive);
        return forLinked ? { ...message, interactiveMessage: forLinked } : message;
    }
    if (!hasCopyButton(interactive)) {
        return message;
    }
    const asOffer = toCopyOfferMessage(interactive);
    if (asOffer) {
        return {
            ...message,
            interactiveMessage: asOffer
        };
    }
    const { messageContextInfo, ...inner } = message;
    return {
        documentWithCaptionMessage: { message: inner },
        ...(messageContextInfo ? { messageContextInfo } : {})
    };
};
