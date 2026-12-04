# Pending validation

Pending: removals heard during a name lookup (`cap-live-lookup`), the stray
sweep (`stray-scan`), shorter terminal test deadlines, then
`web/zellous-live-check.mjs` on the committed tree. The 2.0.2 window on tree 2529310 ran npm test 270/270 and
the lock red checks. Last full window, on tree 55ae427: npm test 270/270,
node scripts/red-checks.mjs 202 red, web/e2e-browser-check.mjs pass,
web/forward-browser.mjs 1/1 and its 3 browser red checks. It covers the sharer's
own TURN server (`turn-*`, `guide-turn`). The 2.0.1 window on 602b64f covered
the locked install and the registry audit.

Not witnessed: no real Zellous page has talked to `--pair` or `--forward`, no
public TURN server has granted this host a relay, no real TURN server such as
coturn has been used with the own TURN setting (a stand-in relays in the tests), `--sandbox` and `doctor` have not run
against a real sandbox tool, and port takeover detection has run on Linux only.
A HyperDHT guest that stops reading was simulated by stalling the host side
stream, and a stalled WebRTC channel by a stand-in reporting a full buffer.
