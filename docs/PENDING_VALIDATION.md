# Pending validation

| Row | Files | Witness | Red check |
| --- | --- | --- | --- |
| sandbox | src/contain.js, src/server.js, sharesies.mjs | node --test src/contain.test.mjs src/host-console.test.mjs src/cli-e2e.test.mjs | shell-confirm, sandbox-missing, sandbox-probe, host-keyboard |
| supervisor | src/supervisor.js, src/guard.js, src/session.js | node --test src/supervisor.test.mjs | killed-host |
| version | package.json, CHANGELOG.md, src/version.js | node --test src/cli.test.mjs | none |
