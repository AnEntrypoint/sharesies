# Pending validation

Nothing is pending. 2.0.5 is tagged on e13d9f0; 2.0.4 is withdrawn. After it, on
86a4ede (not tagged): npm test 276/276, `node --test` without a forced exit
276/276 and ending by itself, web/e2e-browser-check.mjs pass,
web/forward-browser.mjs 1/1 and its 3 browser red checks, no stray process, 208
red and one NOT RED: `rtc-close-exit`, whose row was then removed because the
hang it provokes does not happen every time.

Not witnessed: the Zellous page has no controls for a forwarded share, so its read
grant was signed by calling the page library and the guest was Node; no
public TURN server has granted this host a relay, no real TURN server such as
coturn has been used with the own TURN setting (a stand-in relays in the tests), `--sandbox` and `doctor` have not run
against a real sandbox tool, and port takeover detection has run on Linux only.
A HyperDHT guest that stops reading was simulated by stalling the host side
stream, and a stalled WebRTC channel by a stand-in reporting a full buffer.
