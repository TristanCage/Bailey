













import { proto } from '../../WAProto/index.js';
import { BOT_RENDERING_CONFIG_METADATA } from '../Defaults/index.js';







export const BotCapabilityType = proto.BotCapabilityMetadata.BotCapabilityType;


const capabilityNames = new Set(
    Object.keys(BotCapabilityType).filter(name => Number.isNaN(Number(name)))
);

 

export const normalizeBotCapabilities = (capabilities = []) => {
    if (!Array.isArray(capabilities)) {
        throw new TypeError('capabilities must be an array');
    }
    const values = capabilities.map(capability => {
        if (typeof capability === 'string') {
            if (!capabilityNames.has(capability)) {
                throw new TypeError(`Unknown bot capability: ${capability}`);
            }
            return BotCapabilityType[capability];
        }
        if (Number.isInteger(capability) && BotCapabilityType[capability] !== undefined) {
            return capability;
        }
        throw new TypeError(`Invalid bot capability: ${String(capability)}`);
    });
    return [...new Set(values)];
};


export const buildBotCapabilityMetadata = (capabilities = []) => ({
    capabilities: normalizeBotCapabilities(capabilities)
});







export const buildBotRichResponse = ({
    text,
    submessages,
    capabilities = [],
    botMetadata = {},
    botJid = '867051314767696@bot',
    richResponse = {}
} = {}) => {
    const resolvedSubmessages = submessages || (text == null ? [] : [{
        messageType: proto.AIRichResponseSubMessageType.AI_RICH_RESPONSE_TEXT,
        messageText: String(text)
    }]);
    return {
        messageContextInfo: {
            botMetadata: {
                
                botRenderingConfigMetadata: BOT_RENDERING_CONFIG_METADATA,
                ...botMetadata,
                capabilityMetadata: buildBotCapabilityMetadata(capabilities)
            }
        },
        botForwardedMessage: {
            message: {
                richResponseMessage: {
                    messageType: proto.AIRichResponseMessageType.AI_RICH_RESPONSE_TYPE_STANDARD,
                    submessages: resolvedSubmessages,
                    ...richResponse,
                    contextInfo: {
                        isForwarded: true,
                        forwardingScore: 1,
                        forwardedAiBotMessageInfo: { botJid },
                        forwardOrigin: 4,
                        ...(richResponse.contextInfo || {})
                    }
                }
            }
        }
    };
};


export const capability = (name) => {
    if (!capabilityNames.has(name)) throw new TypeError(`Unknown bot capability: ${name}`);
    return BotCapabilityType[name];
};
