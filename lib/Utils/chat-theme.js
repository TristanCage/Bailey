import { proto } from '../../WAProto/index.js';
export const toArgb = (value) => {
    if (value === undefined || value === null) {
        return undefined;
    }
    if (typeof value === 'number') {
        return value >>> 0;
    }
    const cleaned = String(value).trim().replace(/^#/, '');
    const parsed = parseInt(cleaned, 16);
    if (Number.isNaN(parsed)) {
        return undefined;
    }
    return (cleaned.length <= 6 ? 0xff000000 | parsed : parsed) >>> 0;
};
export const buildChatThemeProtocolMessage = (chatThemeSetting) => ({
    protocolMessage: {
        type: proto.Message.ProtocolMessage.Type.CHAT_THEME_SETTING,
        chatThemeSetting
    }
});
export const buildThemeSetting = (theme, timestampMs = Date.now()) => typeof theme === 'string'
    ? { settingTimestampMs: timestampMs, colorSchemeId: theme }
    : { settingTimestampMs: timestampMs, ...theme };
export const buildSolidColorSetting = (colorOptions = {}, timestampMs = Date.now()) => {
    const backgroundLightArgb = toArgb(colorOptions.backgroundLightArgb ?? colorOptions.colorLight) ?? 0xffff0000;
    const backgroundDarkArgb = toArgb(colorOptions.backgroundDarkArgb ?? colorOptions.colorDark) ?? backgroundLightArgb;
    return {
        settingTimestampMs: timestampMs,
        solidColor: {
            backgroundLightArgb,
            backgroundDarkArgb,
            isDoodleEnabled: colorOptions.isDoodleEnabled ?? false
        }
    };
};
export const buildClearThemeSetting = (timestampMs = Date.now()) => ({
    settingTimestampMs: timestampMs,
    clearTheme: true
});
export const buildCustomImageSetting = (customImage, timestampMs = Date.now()) => ({
    settingTimestampMs: timestampMs,
    customImage
});
