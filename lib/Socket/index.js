import { DEFAULT_CONNECTION_CONFIG } from '../Defaults/index.js';
import { makeAIGroupsSocket } from './aigroups.js';
import { makeCommunitiesSocket } from './communities.js';
import { makeInteropSocket } from './interop.js';
import { makeManagedAccountSocket } from './managed-account.js';
import { makeRegistrationSocket } from './registration.js';

const makeWASocket = (config) => {
    const newConfig = {
        ...DEFAULT_CONNECTION_CONFIG,
        ...config
    };
    
    
    
    if (config.shouldSyncHistoryMessage === undefined) {
        newConfig.shouldSyncHistoryMessage = () => !!newConfig.syncFullHistory;
    }
    const baseSock = makeCommunitiesSocket(newConfig);
    const interopSock = makeInteropSocket(baseSock);
    const registrationSock = makeRegistrationSocket(interopSock);
    const managedSock = makeManagedAccountSocket(registrationSock);
    return makeAIGroupsSocket(managedSock);
};
export default makeWASocket;
