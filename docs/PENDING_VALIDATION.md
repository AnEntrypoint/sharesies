# Pending validation

Pending for 2.0.1: the supply chain change (`native-*`, `supply-*`,
`wire-vectors`), a locked install that fetches the real WebRTC binary,
`sharesies doctor` (`doctor-*`), TURN sign in (`turn-credentials`) and the user
guide (`guide-flags`).

Last window, on tree 4b23d50: npm test 222/222,
node scripts/red-checks.mjs 159 red with one stale row (host-keyboard), then
repointed and red in its own window; web/e2e-browser-check.mjs 4/4,
web/forward-browser.mjs 1/1 and its 3 browser red checks. It covers the host
keyboard after pairing (`pair-keyboard*`), the hostile host checks
(`src/hostile-host.test.mjs`), output kept at exit (`pty-drain*`), reserved
places and thread parents.

Not witnessed: no real Zellous page has talked to `--pair` or `--forward`, no
public relay carried a share, `--sandbox` has not run against a real tool, and
port takeover detection has run on Linux only. A HyperDHT guest that stops
reading was simulated by stalling the host side stream, and a stalled WebRTC
channel by a stand-in reporting a full buffer.
