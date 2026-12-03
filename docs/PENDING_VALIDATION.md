# Pending validation

| Row | Files | Witness | Red check |
| --- | --- | --- | --- |
| sandbox | src/contain.js, src/server.js, sharesies.mjs | node --test src/contain.test.mjs src/host-console.test.mjs src/cli-e2e.test.mjs | shell-confirm, sandbox-missing, sandbox-probe, host-keyboard |
| supervisor | src/supervisor.js, src/guard.js, src/session.js | node --test src/supervisor.test.mjs | killed-host |
| rtc-slots | src/rtc-server.js, src/rtc-peers.js, src/limits.js | node --test src/rtc-server.test.mjs src/e2e.test.mjs | rtc-slots |
| escape-filter | src/terminal-filter.js, src/client.js, web/src/host-link.js | node --test src/terminal-filter.test.mjs web/src/host-link.test.mjs src/e2e.test.mjs | escape-filter |
| guest-timeout | src/client.js | node --test src/client-lost.test.mjs | guest-timeout |
| late-screen | src/screen.js, src/session.js | node --test src/session.test.mjs src/e2e.test.mjs; browser window | late-screen |
| browser | web/e2e-browser-check.mjs | gate window sharesies-browser: build:web, then the check | none |
| version | package.json, CHANGELOG.md, src/version.js | node --test src/cli.test.mjs | none |
