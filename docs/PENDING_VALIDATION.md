# Pending validation

Nothing is pending. 2.0.8 is tagged on 18168c7. After it, not tagged: `sharesies
store` and the move of the `wireweave` pin that lets an admin's "End share" end a
share.

- Full window on 5420a1c (store): npm test 345/345, `node --test` without a forced
  exit 345/345, web/e2e-browser-check.mjs pass, web/forward-browser.mjs 1/1, 299 red
  and 3 browser red of 302 rows, no stray process.
- Window on 1e026b6 (pin fb3d0d9): npm test 346/346, the 162 rows that depend on the
  pin, the pairing, the store, forwarding or the terminal host; one was not red
  (`fwd-takedown`, its test no longer reached its safeguard), changed and red since.
  303 rows, 0 broken, no stray process.
- web/zellous-live-check.mjs against the deployed page: terminal and forwarded share
  with the second admin's "End share" ending the program passed on the pin tree; the
  bot part passed after the check learned the page's new command field (817d341).

Not witnessed: no page can pair with, deposit at or fetch from a store, so its guests
were Node, over real WebRTC with relays on this machine only; no page opens a forwarded
app yet, so its guest was Node; a GitHub event, a signature and the proxy header were
sent to the bot by tests only, with no real proxy in front of it; no public TURN server
has granted this host a relay, no real TURN server such as coturn has been used with
the own TURN setting (a stand-in relays in the tests), `--sandbox` and `doctor` have
not run against a real sandbox tool, and port takeover detection has run on Linux
only. A HyperDHT guest that stops reading was simulated by stalling the host side
stream, and a stalled WebRTC channel by a stand-in reporting a full buffer.
