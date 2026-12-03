# Pending validation

| Row | Files | Witness | Red check |
| --- | --- | --- | --- |
| frames | src/rtc-protocol.js | node --test src/frames.test.mjs | short-frame |
| audit | src/audit.js, src/limits.js | node --test src/audit.test.mjs | audit |
| sandbox | src/sandbox.js | node --test src/sandbox.test.mjs | env-scrub, jail, shell-confirm |
| invites | src/invite.js, identity.js, access.js, server.js, client.js, rtc-server.js, rtc-node.js, rtc-peers.js, host-console.js, sharesies.mjs, web/src | node --test src/rtc-server.test.mjs src/host-console.test.mjs src/e2e.test.mjs web/src/*.test.mjs; npm run build:web; browser join of a live --web host by link | rtc-auth, host-key, shell-confirm, unknown-flag, weak-key |
| cli | sharesies.mjs, src/server.js | node --test src/cli-e2e.test.mjs | host-keyboard |
| web-notice | web/src/host-link.js, client.js | node --test web/src/host-link.test.mjs; browser revoke of a live guest | end-notice |
| roles | src/session.js | node --test src/roles.test.mjs | viewer-input, viewer-resize, resize-clamp, input-size, input-rate, client-cap, kick, revoke, expiry, audit-content |
