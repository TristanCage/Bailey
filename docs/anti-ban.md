# Anti-Ban Toolkit (opt-in)

Nothing runs unless you call `wrapSocket()` or instantiate a class.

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

Standalone pieces (import and use à la carte):

- `RateLimiter` — per-minute/hour/day caps with Gaussian-jittered delays
- `WarmUp` — ramp new accounts up over days
- `GroupOperationGuard` + `classifyGroupOpError` — throttle risky group ops
- `TimelockGuard` — backs off on 463 restrictions
- `ReconnectThrottle` — backoff with jitter (see also `ReconnectionSupervisor`
  in [connection.md](connection.md))
- `HumanEntropy` — defensible timing jitter

Deliberately excluded: stealth connects, device fingerprint spoofing, fake-typo
injectors, content variators — ban-evasion spoofing is out of scope.
