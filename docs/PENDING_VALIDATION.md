# Pending validation

- Forwarding attack pass: `src/forward/attack.test.mjs`; red checks `atk-*`,
  `fwd-stream`, `fwd-credit`, `fwd-rate`.

- Zellous host attack pass: `src/zellous/attack.test.mjs`; red checks
  `atk-viewer-flood`, `atk-stranger-keys`, `atk-verify-*`, `atk-grant-shape`,
  `atk-relay-*`.

- Terminal host attack pass: `src/attack.test.mjs`; red checks `atk-slow-*`,
  `atk-idle-sockets`, `atk-left-sockets`, `atk-stranger-audit`.

Before this pass: Last green window, on tree 82340bf675: npm test 180/180,
node scripts/red-checks.mjs 115 red, web/e2e-browser-check.mjs 4/4,
web/forward-browser.mjs 1/1 and its 3 browser red checks.

Not witnessed: no real Zellous page has talked to `--pair` or `--forward`, no
public relay carried a share, `--sandbox` has not run against a real tool, and
port takeover detection has run on Linux only.
