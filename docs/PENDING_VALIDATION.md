# Pending validation

- Host keyboard after pairing (`src/zellous/keyboard.test.mjs`,
  `pair-keyboard*`).
- Shared filter and thread parents (`cap-thread-read`, `escape-filter`).
- Reserved places (`atk-places*`, `atk-view-sockets`).
- Hostile host (`src/hostile-host.test.mjs`: `atk-background-screen`,
  `atk-terminal-*`, `atk-detach*`, `atk-host-*`, `atk-fragments-*`).
- Output kept from an app that exits at once (`pty-drain*`).

Before these: Last green window, on tree ffc629ac3b: npm test 208/208,
node scripts/red-checks.mjs 137 red, web/e2e-browser-check.mjs 4/4,
web/forward-browser.mjs 1/1 and its 3 browser red checks. It covers the attack
pass: `src/attack.test.mjs`, `src/forward/attack.test.mjs` and
`src/zellous/attack.test.mjs`.

Not witnessed: no real Zellous page has talked to `--pair` or `--forward`, no
public relay carried a share, `--sandbox` has not run against a real tool, and
port takeover detection has run on Linux only. A HyperDHT guest that stops
reading was simulated by stalling the host side stream, and a stalled WebRTC
channel by a stand-in reporting a full buffer.
