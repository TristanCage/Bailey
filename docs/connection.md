# Connection

## Lifecycle

```js
sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
  if (connection === 'open') console.log('Connected as', sock.user?.id);
  if (connection === 'connecting') console.log('Connecting...');
  if (connection === 'close') {
    const code = lastDisconnect?.error?.output?.statusCode;
    const loggedOut = code === DisconnectReason.loggedOut;
    console.log(loggedOut ? 'Logged out — delete session and re-pair' : 'Dropped — reconnect');
  }
});
```

## Disconnect classification

`evaluateDisconnect(err)` turns any disconnect error into a decision — use it instead
of guessing from status codes:

```js
import { evaluateDisconnect } from '@tristancage/baileys';

const decision = evaluateDisconnect(err);
// { shouldReconnect, isFatal, isLoggedOut, reason, statusCode }
// reason: 'logged_out' | 'forbidden' | 'bad_session' | 'connection_replaced'
//       | 'temporary_disconnect' | 'timeout' | 'unknown'
```

Fatal means never reconnect: logged out, forbidden or banned, bad session, replaced elsewhere.
Retryable: resets, timeouts, closed connections, restart-required, unavailable service.

## Guarded reconnects

`ReconnectionSupervisor` dedupes burst disconnects, so you never get double timers
or phantom attempt counts, with capped exponential backoff and jitter:

```js
import { ReconnectionSupervisor } from '@tristancage/baileys';

const supervisor = new ReconnectionSupervisor({ maxRetries: 10, baseDelayMs: 2000, maxDelayMs: 30000 });
sock.ev.on('connection.update', ({ connection, lastDisconnect }) => {
  if (connection === 'open') supervisor.onConnected();   // reset counters
  if (connection === 'close') supervisor.handleDisconnect(lastDisconnect?.error, () => startSocket());
});
```

## Health reports

`SessionHealthTracker` gives point-in-time health for dashboards and watchdogs:

```js
import { SessionHealthTracker } from '@tristancage/baileys';

const health = new SessionHealthTracker(state, (node, ms) => sock.query(node, ms));
health.updateConnection('open');
health.setQrPending(false);
health.recordMessageReceived();   // also: recordMessageSent(), recordActivity(), recordPing(ms)

const report = await health.checkHealth();
// { status: 'HEALTHY' | 'DEGRADED' | 'UNHEALTHY', score, latencyMs,
//   uptimeSeconds, memoryUsage, stats, diagnosticMessages, timestamp }
```

`checkHealth()` pings the server over `w:p`, checks registration, PreKey buffer depth,
and memory. Subscribe to changes with `health.onStateUpdate(state => …)`.

## Document history

> *Created 19:39 Thursday Dec 2026 — wiki-style docs folder.*
> *Edited 19:50 Thursday Dec 2026 — reworded the fatal-reconnect and supervisor notes.*
