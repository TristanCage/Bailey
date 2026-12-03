# Anti-Ban Toolkit

Nothing here runs on its own. Call `wrapSocket()` or instantiate a class to switch it on.

```js
import { wrapSocket } from '@tristancage/baileys';

wrapSocket(sock, {
  rateLimiter: { maxPerMinute: 8, maxPerHour: 200, maxPerDay: 1500, minDelayMs: 1500, maxDelayMs: 5000 },
  warmup: { dayOneLimit: 20, growthPerDay: 20, maxPerDay: 1500 },
  groupGuard: { limits: { add: { max: 3, windowMs: 600000 } } },
  timelockGuard: {},          // handles 463 reach-out restrictions
  reconnectThrottle: {},      // exponential backoff with jitter
  humanEntropy: { jids: ['1234567890@s.whatsapp.net'] },
});

sock.antiban.rateLimiter.stats();
sock.antiban.unwire();
```

Standalone pieces you can import and use on their own:

- `RateLimiter` — per-minute/hour/day caps with Gaussian-jittered delays
- `WarmUp` — ramp new accounts up over days
- `GroupOperationGuard` + `classifyGroupOpError` — throttle risky group ops
- `TimelockGuard` — backs off on 463 restrictions
- `ReconnectThrottle` — backoff with jitter (see also `ReconnectionSupervisor`
  in [connection.md](connection.md))
- `HumanEntropy` — defensible timing jitter

We left these out on purpose — ban-evasion spoofing is out of scope:

## Document history

> *Created 19:39 Thursday Dec 2026 — wiki-style docs folder.*
> *Edited 19:50 Thursday Dec 2026 — retitled the toolkit, rewrote the intro and exclusions.*
