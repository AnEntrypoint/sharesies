# Pending validation

Nothing is pending. 2.0.7 is tagged on 7afad59. After it, on c6ce63b (not tagged:
`sharesies bot --trust-proxy-header`, live check and notes): npm test 304/304,
`node --test` without a forced exit 304/304, web/e2e-browser-check.mjs pass,
web/forward-browser.mjs 1/1, 248 red and 3 browser red of 251 rows, no stray
process. web/zellous-live-check.mjs against the deployed page passed by clicks:
terminal share, forwarded share with its sharer's and a second admin's controls,
and bot.

Open: "End share" by an admin who is not the sharer cuts every guest off and leaves
the share listed and the sharer's program running
(`docs/notes/zellous-p3-differences.md`).

Not witnessed: no page opens a forwarded app yet, so its guest was Node; a GitHub
event, a signature and the proxy header were sent to the bot by tests only, with no
real proxy in front of it; no public TURN server has granted this host a relay, no
real TURN server such as coturn has been used with the own TURN setting (a stand-in
relays in the tests), `--sandbox` and `doctor` have not run against a real sandbox
tool, and port takeover detection has run on Linux only. A HyperDHT guest that stops
reading was simulated by stalling the host side stream, and a stalled WebRTC channel
by a stand-in reporting a full buffer.
