# Pending validation

Pending: the data channel close order (`rtc-close-order`, `rtc-close-exit`).

2.0.5 is tagged on e13d9f0; 2.0.4 is withdrawn. On that tree: npm
test 274/274, node scripts/red-checks.mjs 207 red, web/e2e-browser-check.mjs
pass, web/forward-browser.mjs 1/1 and its 3 browser red checks, no stray process,
and `npx github:AnEntrypoint/sharesies#v2.0.5 --version` answered 2.0.5.

Not witnessed: the Zellous page has no controls for a forwarded share, so its read
grant was signed by calling the page library and the guest was Node; no
public TURN server has granted this host a relay, no real TURN server such as
coturn has been used with the own TURN setting (a stand-in relays in the tests), `--sandbox` and `doctor` have not run
against a real sandbox tool, and port takeover detection has run on Linux only.
A HyperDHT guest that stops reading was simulated by stalling the host side
stream, and a stalled WebRTC channel by a stand-in reporting a full buffer.
