import { randomBytes } from 'crypto';

const BUTTON_NAME_TO_NATIVE_FLOW = {
    offer_payment_account: 'offer_payment_account',
    review_and_pay: 'order_details',
    payment_info: 'payment_info',
    br_payment_state: 'br_payment_state',
    review_order: 'order_status',
    order_status: 'order_status',
    payment_status: 'payment_status',
    payment_method: 'payment_method',
    open_webview: 'message_with_link',
    message_with_link_status: 'message_with_link_status',
    cta_url: 'cta_url',
    cta_call: 'cta_call',
    quick_reply: 'quick_reply',
    catalog_message: 'catalog_message',
    cta_catalog: 'cta_catalog',
    cta_copy: 'cta_copy',
    galaxy_message: 'galaxy_message',
    payment_reminder: 'payment_reminder',
    booking_confirmation: 'booking_confirmation',
    booking_status: 'booking_confirmation',
    call_permission_request: 'call_permission_request',
    payment_request: 'payment_request',
    api_signup: 'api_signup',
    inapp_signup: 'inapp_signup',
    cta_app: 'cta_app',
    form_message: 'form_message'
};
const MIXED_NATIVE_FLOW = 'mixed';
const nativeFlowByButtonName = (name) => name && Object.prototype.hasOwnProperty.call(BUTTON_NAME_TO_NATIVE_FLOW, name)
    ? BUTTON_NAME_TO_NATIVE_FLOW[name]
    : MIXED_NATIVE_FLOW;
export const getNativeFlowName = (content) => {
    const interactive = content?.interactiveMessage;
    const buttons = interactive?.nativeFlowMessage?.buttons;
    if (buttons?.length) {
        return nativeFlowByButtonName(buttons[0]?.name);
    }
    const legacyButtons = content?.buttonsMessage?.buttons;
    if (legacyButtons?.length === 1 && legacyButtons[0]?.nativeFlowInfo?.name) {
        return nativeFlowByButtonName(legacyButtons[0].nativeFlowInfo.name);
    }
    if (interactive && !interactive.shopStorefrontMessage) {
        return MIXED_NATIVE_FLOW;
    }
    return undefined;
};
const unwrap = (content) => {
    for (let i = 0; i < 5 && content; i++) {
        const inner = content.ephemeralMessage ||
            content.viewOnceMessage ||
            content.viewOnceMessageV2 ||
            content.viewOnceMessageV2Extension ||
            content.documentWithCaptionMessage ||
            content.deviceSentMessage;
        if (!inner?.message) {
            break;
        }
        content = inner.message;
    }
    return content;
};
export const hostedBizNode = (child) => ({
    tag: 'biz',
    attrs: { actual_actors: '2', host_storage: '2', privacy_mode_ts: String(Math.floor(Date.now() / 1000)) },
    content: [child, { tag: 'quality_control', attrs: { source_type: 'third_party' } }]
});
export const getBizNodeForMessage = (message) => {
    const content = unwrap(message);
    if (!content) {
        return undefined;
    }
    if (content.listMessage) {
        return { tag: 'biz', attrs: {}, content: [{ tag: 'list', attrs: { type: 'product_list', v: '2' } }] };
    }
    const nativeButtons = content.interactiveMessage?.nativeFlowMessage?.buttons;
    if (Array.isArray(nativeButtons) && nativeButtons.some(b => b?.name === 'cta_copy')) {
        return hostedBizNode({
            tag: 'interactive',
            attrs: { type: 'native_flow', v: '1' },
            content: [{ tag: 'native_flow', attrs: { name: 'mixed', v: '9' } }]
        });
    }
    const nativeFlowName = getNativeFlowName(content);
    if (nativeFlowName) {
        return {
            tag: 'biz',
            attrs: {},
            content: [
                {
                    tag: 'interactive',
                    attrs: { type: 'native_flow', v: '1' },
                    content: [{ tag: 'native_flow', attrs: { v: '9', name: nativeFlowName } }]
                }
            ]
        };
    }
    if (content.buttonsMessage) {
        return hostedBizNode({
            tag: 'interactive',
            attrs: { type: 'native_flow', v: '1' },
            content: [{ tag: 'native_flow', attrs: { v: '9', name: MIXED_NATIVE_FLOW } }]
        });
    }
    return undefined;
};
const bizQualityContent = () => ({
    tag: 'quality_control',
    attrs: {
        decision_id: randomBytes(20).toString('hex'),
        source_type: 'third_party'
    },
    content: [{ tag: 'decision_source', attrs: { value: 'df' } }]
});
export const getBizBinaryNode = (message, addBizAttributes) => {
    const bizNode = getBizNodeForMessage(message);
    if (!addBizAttributes) {
        return bizNode;
    }
    const bizAttributes = {
        actual_actors: '2',
        host_storage: '2',
        privacy_mode_ts: `${Date.now() / 1000 | 0}`
    };
    const content = unwrap(message);
    const firstButtonName = content?.interactiveMessage?.nativeFlowMessage?.buttons?.[0]?.name;
    if (firstButtonName === 'review_and_pay' || firstButtonName === 'payment_info') {
        return {
            tag: 'biz',
            attrs: {
                ...bizAttributes,
                native_flow_name: firstButtonName === 'review_and_pay' ? 'order_details' : firstButtonName
            },
            content: [bizQualityContent()]
        };
    }
    if (bizNode) {
        return {
            ...bizNode,
            attrs: { ...(bizNode.attrs || {}), ...bizAttributes }
        };
    }
    return {
        tag: 'biz',
        attrs: bizAttributes,
        content: [bizQualityContent()]
    };
};
