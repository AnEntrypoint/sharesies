# Pending validation

Pending: the sharer's own TURN server (`turn-*`, `guide-turn`).

Nothing else is pending. Last window, on tree 602b64f (2.0.1): a locked install with
fresh caches that fetched, verified and loaded the real WebRTC binary,
npm test 256/256, node scripts/red-checks.mjs 188 red, web/e2e-browser-check.mjs
4/4, web/forward-browser.mjs 1/1 and its 3 browser red checks, npm audit with no
finding and 126 verified registry signatures.

Not witnessed: no real Zellous page has talked to `--pair` or `--forward`, no
public TURN server has granted this host a relay, no real TURN server such as
coturn has been used with the own TURN setting (a stand-in relays in the tests), `--sandbox` and `doctor` have not run
against a real sandbox tool, and port takeover detection has run on Linux only.
A HyperDHT guest that stops reading was simulated by stalling the host side
stream, and a stalled WebRTC channel by a stand-in reporting a full buffer.
