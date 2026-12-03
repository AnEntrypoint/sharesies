# Pending validation

| Row | Files | Witness | Red check |
| --- | --- | --- | --- |
| frames | src/rtc-protocol.js | node --test src/frames.test.mjs | short-frame |
| audit | src/audit.js, src/limits.js | node --test src/audit.test.mjs | audit |
| roles | src/session.js | node --test src/roles.test.mjs | viewer-input, viewer-resize, resize-clamp, input-size, input-rate, client-cap, kick, revoke, expiry, audit-content |
