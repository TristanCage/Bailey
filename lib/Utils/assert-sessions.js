import { Boom } from '@hapi/boom';
const DEVICE_REFUSAL_CODES = new Set([404, 406]);
const REFUSALS_ISOLATED = 4;
const MIN_PROBE_BUDGET = 8;
export const isRefusedPrekeyFetch = (err) => err instanceof Boom && typeof err.data === 'number' && DEVICE_REFUSAL_CODES.has(err.data);
export const assertSessionsSkippingRefused = async (assertSessions, jids, logger) => {
    const refused = [];
    const unique = [...new Set(jids)];
    let budget = Math.max(MIN_PROBE_BUDGET, REFUSALS_ISOLATED * 2 * Math.ceil(Math.log2(unique.length || 1)));
    let exhausted = false;
    const attempt = async (batch) => {
        if (budget-- <= 0) {
            exhausted = true;
            return;
        }
        try {
            await assertSessions(batch);
        }
        catch (err) {
            if (!isRefusedPrekeyFetch(err)) {
                throw err;
            }
            if (batch.length === 1) {
                refused.push(batch[0]);
                logger.warn({ jid: batch[0], err }, 'prekey fetch refused for device, sending to the others');
                return;
            }
            const mid = Math.ceil(batch.length / 2);
            await attempt(batch.slice(0, mid));
            await attempt(batch.slice(mid));
        }
    };
    if (unique.length) {
        await attempt(unique);
    }
    if (exhausted) {
        logger.warn({ devices: unique.length, refused: refused.length }, 'prekey refusal bisection stopped at its budget; unresolved devices are left without a session');
    }
    return refused;
};
export const removeRefusedRecipients = (recipients, refused) => {
    if (!refused?.length) {
        return;
    }
    const refusedSet = new Set(refused);
    for (let i = recipients.length - 1; i >= 0; i--) {
        if (refusedSet.has(recipients[i])) {
            recipients.splice(i, 1);
        }
    }
};
