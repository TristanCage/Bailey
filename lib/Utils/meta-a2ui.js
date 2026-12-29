










import { randomUUID } from 'crypto';
import { Boom } from '@hapi/boom';
import { BOT_RENDERING_CONFIG_METADATA } from '../Defaults/index.js';


export const META_A2UI_FORMAT = 'a2ui/1.0';

export const META_A2UI_CATALOG_BASE = 'https://meta.ai/a2ui/catalogs/meta_ai';

export const META_A2UI_DEFAULT_CATALOG = 5;

export const META_A2UI_BOT_NAME = 'Meta AI';

export const META_A2UI_BOT_JID = '13135550002@s.whatsapp.net';

 

export const META_A2UI_COMPONENT_CATALOGS = Object.freeze({
    Card: 1,
    Text: 1,
    Column: 1,
    Row: 1,
    Divider: 1,
    Button: 1,
    ChoicePicker: 1,
    CheckBox: 1,
    TextField: 1,
    Slider: 1,
    Icon: 1,
    ProgressBar: 1,
    Callout: 1,
    Tabs: 1,
    Diagram: 1,
    Image: 1,
    Stepper: 5,
    Header: 5,
    Hero: 5,
    Section: 5,
    Footer: 5,
    List: 5,
    Checklist: 5,
    Flashcard: 4,
    QuizQuestion: 4,
    Drawing: 5,
    Stats: 5,
    Bars: 5,
    Rings: 5,
    Scale: 5,
    Breakdown: 5,
    Chart: 5,
    Radar: 5,
    Table: 5,
    Ranges: 5,
    Ranking: 5,
    Matchup: 5,
    Versus: 5,
    Timeline: 5,
    Journey: 5,
    SleepStages: 5,
    Calendar: 5,
    Map: 5,
    Message: 5,
    Receipt: 5,
    Pick: 5
});


export const META_A2UI_COMPONENTS = Object.freeze(Object.keys(META_A2UI_COMPONENT_CATALOGS));

 

export const A2UI_BASIC_COMPONENTS = Object.freeze([
    'Row', 'Column', 'List', 'Card', 'Tabs', 'Modal', 'Divider',
    'Text', 'Image', 'Icon', 'Video', 'AudioPlayer',
    'Button', 'TextField', 'CheckBox', 'ChoicePicker', 'Slider', 'DateTimeInput'
]);

 

export const A2UI_BASIC_EXTRA_COMPONENTS = Object.freeze(['Modal', 'Video', 'AudioPlayer', 'DateTimeInput']);

 

export const buildMetaA2UICatalogId = (version = META_A2UI_DEFAULT_CATALOG) => {
    const numeric = Number(version);
    if (!Number.isInteger(numeric) || numeric < 1) {
        throw new Boom('meta A2UI catalog version must be a positive integer', { statusCode: 400 });
    }
    return `${META_A2UI_CATALOG_BASE}/v${numeric}/catalog.json`;
};

 

export const metaA2UIPath = (path) => ({ '@path': String(path) });

export const metaA2UICall = (name, args = {}) => ({ '@call': String(name), args });

export const metaA2UIFormatString = (value, args = {}) => metaA2UICall('formatString', { value, ...args });

export const metaA2UIFormatNumber = (value, args = {}) => metaA2UICall('formatNumber', { value, ...args });

export const metaA2UIFormatCurrency = (value, currency, args = {}) => metaA2UICall('formatCurrency', { value, currency, ...args });

export const metaA2UIPluralize = (value, one, other) => metaA2UICall('pluralize', { value, one, other });

export const metaA2UICalc = (expression) => metaA2UICall('calc', { expression: String(expression) });

export const metaA2UIAnd = (...values) => metaA2UICall('and', { values: values.flat() });

export const metaA2UIOr = (...values) => metaA2UICall('or', { values: values.flat() });

export const metaA2UINot = (value) => metaA2UICall('not', { value });

 

export const metaA2UIFormatDate = (value, format, args = {}) => metaA2UICall('formatDate', { value, format, ...args });

export const metaA2UIOpenUrl = (url) => metaA2UICall('openUrl', { url: String(url) });

export const metaA2UIRequired = (value) => metaA2UICall('required', { value });

export const metaA2UIRegex = (value, pattern) => metaA2UICall('regex', { value, pattern });

export const metaA2UILength = (value, constraints = {}) => metaA2UICall('length', { value, ...constraints });

export const metaA2UINumeric = (value, constraints = {}) => metaA2UICall('numeric', { value, ...constraints });

export const metaA2UIEmail = (value) => metaA2UICall('email', { value });

 

export const metaA2UICheck = (condition, message, extra = {}) => ({
    condition,
    ...(message !== undefined && message !== null ? { message: String(message) } : {}),
    ...extra
});

 

export const metaA2UIChecks = (...rules) => rules.flat(Infinity).filter(Boolean);

 

export const metaA2UIComponent = (component, props = {}, options = {}) => {
    if (typeof component !== 'string' || !component.trim()) {
        throw new Boom('metaA2UIComponent requires a component name', { statusCode: 400 });
    }
    const { id, catalogId, checks, accessibility, metadata } = options;
    return {
        ...(id !== undefined ? { id: String(id) } : {}),
        component,
        ...(catalogId !== undefined ? { '@catalogId': String(catalogId) } : {}),
        ...(accessibility !== undefined ? { '@accessibility': accessibility } : {}),
        ...(metadata !== undefined ? { '@metadata': metadata } : {}),
        ...(checks !== undefined ? { '@checks': metaA2UIChecks(checks) } : {}),
        ...props
    };
};

 

export const metaA2UIActionEvent = (name, context = {}, userMessage) => ({
    event: {
        name: String(name),
        context: isPlainObject(context) ? context : {},
        ...(userMessage ? { userMessage: String(userMessage) } : {})
    }
});

 

export const metaA2UIUpdateDataModel = (surfaceId, path, value) => ({
    version: '1.0',
    updateDataModel: {
        surfaceId: String(surfaceId),
        path: String(path ?? '/'),
        value
    }
});

export const metaA2UIUpdateComponents = (surfaceId, components) => ({
    version: '1.0',
    updateComponents: {
        surfaceId: String(surfaceId),
        components: Array.isArray(components) ? components : []
    }
});

export const metaA2UIDeleteSurface = (surfaceId) => ({
    version: '1.0',
    deleteSurface: { surfaceId: String(surfaceId) }
});


const isPlainObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);


const normalizeContentItems = (name, content) => {
    const rawItems = Array.isArray(content)
        ? content
        : [{
            id: isPlainObject(content) && content.id !== undefined ? content.id : 'demo',
            component: name,
            ...(isPlainObject(content) ? content : {})
        }];
    if (!rawItems.length) {
        throw new Boom(`meta A2UI surface "${name}" requires at least one component`, { statusCode: 400 });
    }
    const seen = new Set();
    return rawItems.map((item, index) => {
        if (!isPlainObject(item)) {
            throw new Boom(`meta A2UI surface "${name}" component ${index + 1} must be an object`, { statusCode: 400 });
        }
        const id = item.id !== undefined && String(item.id).length > 0
            ? String(item.id)
            : `${String(name || 'component').toLowerCase()}_${index}`;
        if (seen.has(id)) {
            throw new Boom(`meta A2UI surface "${name}" has duplicate component id "${id}"`, { statusCode: 400 });
        }
        seen.add(id);
        const component = item.component ?? name;
        if (!component || typeof component !== 'string') {
            throw new Boom(`meta A2UI surface "${name}" component ${index + 1} requires a component name`, { statusCode: 400 });
        }
        return { ...item, id, component };
    });
};


const normalizeA2UIOperation = (operation) => {
    if (!isPlainObject(operation)) {
        throw new Boom('meta A2UI operation must be an object', { statusCode: 400 });
    }
    const keys = Object.keys(operation).filter(key => key !== 'version');
    if (keys.length !== 1) {
        throw new Boom('meta A2UI operation must contain exactly one envelope key', { statusCode: 400 });
    }
    return { version: String(operation.version ?? '1.0'), ...operation };
};


const withSurfaceRoot = (name, items) => {
    if (items[0].id === 'root') return items;
    const titleId = items.some(item => item.id === 'title') ? '__surface_title' : 'title';
    return [
        {
            id: 'root',
            component: 'Column',
            children: [titleId, ...items.map(item => item.id)]
        },
        {
            id: titleId,
            component: 'Text',
            text: String(name),
            variant: 'h3'
        },
        ...items
    ];
};







export const normalizeMetaA2UISurface = (input = {}, index = 0) => {
    if (!isPlainObject(input)) {
        throw new Boom('meta A2UI section must be an object', { statusCode: 400 });
    }
    if (isPlainObject(input.view_model)) return input;

    const name = String(input.name ?? input.surfaceName ?? input.component ?? 'Surface');
    const content = input.content !== undefined
        ? input.content
        : (input.components !== undefined
            ? input.components
            : (input.items !== undefined ? input.items : (input.props !== undefined ? input.props : {})));
    let items = normalizeContentItems(name, content);
    
    
    if (name === 'Image' && items.length === 1 && items[0].component === 'Image' && !items[0].url) {
        items = [{ id: items[0].id || 'demo', component: 'Text', text: 'Image skipped · set imageUrl' }];
    }
    const components = input.wrap === false || input.wrapRoot === false
        ? items
        : withSurfaceRoot(name, items);

    const catalogId = input.catalogId
        || buildMetaA2UICatalogId(
            input.catalog
            ?? input.catalogVersion
            ?? META_A2UI_COMPONENT_CATALOGS[name]
            ?? META_A2UI_DEFAULT_CATALOG
        );
    const surfaceId = String(input.surfaceId ?? `s${index + 1}`);
    const palette = input.palette ?? input.paletteName;
    const inputMetadata = isPlainObject(input.metadata) ? input.metadata : {};
    const createSurface = {
        surfaceId,
        catalogId,
        ...(input.sendDataModel === true ? { sendDataModel: true } : {}),
        ...(palette !== undefined || Object.keys(inputMetadata).length
            ? {
                metadata: {
                    ...inputMetadata,
                    ...(palette !== undefined
                        ? {
                            extensions: {
                                ...(isPlainObject(inputMetadata.extensions) ? inputMetadata.extensions : {}),
                                palette
                            }
                        }
                        : {})
                }
            }
            : {})
    };
    const model = input.model !== undefined ? input.model : input.data;
    const hasModel = isPlainObject(model) && Object.keys(model).length > 0;
    const customOperations = input.operations ?? input.messages;
    const uiJson = Array.isArray(customOperations)
        ? customOperations.map(normalizeA2UIOperation)
        : [
            { version: '1.0', createSurface },
            ...(hasModel ? [{ version: '1.0', updateDataModel: { surfaceId, path: '/', value: model } }] : []),
            { version: '1.0', updateComponents: { surfaceId, components } }
        ];
    const streaming = input.isStreaming ?? input.is_streaming ?? 0;
    const primitive = {
        __typename: 'GenAIDeclarativeUIPrimitive',
        format: META_A2UI_FORMAT,
        version: Number(input.formatVersion ?? input.primitiveVersion ?? 2),
        uuid: String(input.uuid ?? randomUUID()),
        is_streaming: typeof streaming === 'boolean' ? (streaming ? 1 : 0) : Number(streaming) || 0,
        fallback_text: String(input.fallbackText ?? input.fallback ?? `Fallback · ${name}`),
        ui_json: JSON.stringify(uiJson)
    };
    return {
        __typename: 'GenAIUnifiedResponseSection',
        view_model: {
            __typename: 'GenAISingleLayoutViewModel',
            primitive
        }
    };
};

 

export const createMetaA2UISections = (input) => {
    if (input === undefined || input === null) {
        throw new Boom('meta A2UI requires at least one section', { statusCode: 400 });
    }
    const list = Array.isArray(input)
        ? input
        : (Array.isArray(input.sections) ? input.sections : [input]);
    if (!list.length) {
        throw new Boom('meta A2UI requires at least one section', { statusCode: 400 });
    }
    return list.map((section, index) => normalizeMetaA2UISurface(section, index));
};






export const prepareMetaA2UIMessage = (content = {}, options = {}) => {
    let rawSections;
    let config = {};
    if (Array.isArray(content)) {
        rawSections = content;
    }
    else if (isPlainObject(content) && Array.isArray(content.sections)) {
        rawSections = content.sections;
        config = content;
    }
    else if (isPlainObject(content) && (
        content.name !== undefined
        || content.component !== undefined
        || content.content !== undefined
        || content.components !== undefined
        || content.view_model !== undefined
    )) {
        rawSections = [content];
    }
    else {
        throw new Boom('sendMetaA2UI requires a section object or a sections array', { statusCode: 400 });
    }

    const settings = { ...config, ...options };
    const {
        responseId = randomUUID(),
        botName = META_A2UI_BOT_NAME,
        botJid = META_A2UI_BOT_JID,
        creatorName = '',
        forwardingScore = 1,
        isForwarded = true,
        forwardOrigin = 4,
        pairedMediaType = 0,
        botEntryPointOrigin = 2,
        forwardScore = 1,
        contextInfo: contextInfoOverride
    } = settings;

    const sections = createMetaA2UISections(rawSections);
    const unified = {
        __typename: 'GenAIUnifiedResponse',
        response_id: responseId,
        sections
    };
    const richResponseMessage = {
        messageType: 1,
        unifiedResponse: {
            data: Buffer.from(JSON.stringify(unified)).toString('base64')
        },
        contextInfo: contextInfoOverride ?? {
            forwardingScore,
            isForwarded,
            forwardedAiBotMessageInfo: {
                botName,
                botJid,
                creatorName
            },
            pairedMediaType,
            forwardOrigin,
            botMessageSharingInfo: {
                botEntryPointOrigin,
                forwardScore
            }
        }
    };
    const verificationMetadata = settings.verificationMetadata;
    return {
        messageContextInfo: {
            botMetadata: {
                pluginMetadata: {},
                botRenderingConfigMetadata: BOT_RENDERING_CONFIG_METADATA,
                botResponseId: responseId,
                ...(Array.isArray(verificationMetadata?.proofs) && verificationMetadata.proofs.length > 0
                    ? { verificationMetadata }
                    : {})
            }
        },
        botForwardedMessage: {
            message: { richResponseMessage }
        }
    };
};


export const buildMetaA2UIMessage = prepareMetaA2UIMessage;
