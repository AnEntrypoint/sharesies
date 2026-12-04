# Pending validation

Nothing is pending. 2.0.9 is tagged on d2fc5f9. After it, not tagged: the store on
`wireweave`'s file store rules (pin 5db9d4d, 4f26c56).

- On 4f26c56: npm test 348/348. Window: the 165 rows that depend on the pin, the
  store, forwarding or the terminal host; one was broken (`store-view-private`, its
  safeguard line had moved), pointed at the new line and red since, no stray process.
- zellous `scripts/ship/store-vectors.mjs` run against this tree: all ok but
  `store-peer`, which calls `storeAnswer` without awaiting it.
- Release window on d2fc5f9: npm test 346/346, `node --test` without a forced exit
  346/346, web/e2e-browser-check.mjs pass, web/forward-browser.mjs 1/1, 300 red and 3
  browser red of 303 rows, installed from the commit it answers 2.0.9 and runs
  `store`, no stray process.
- web/zellous-live-check.mjs against the deployed page, on the code that is in 2.0.9
  but for its version: terminal and forwarded share with the second admin's "End
  share" ending the program, and the bot part alone.

Not witnessed: no page can pair with, deposit at or fetch from a store, so its guests
were Node, over real WebRTC with relays on this machine only; no page opens a forwarded
app yet, so its guest was Node; a GitHub event, a signature and the proxy header were
sent to the bot by tests only, with no real proxy in front of it; no public TURN server
has granted this host a relay, no real TURN server such as coturn has been used with
the own TURN setting (a stand-in relays in the tests), `--sandbox` and `doctor` have
not run against a real sandbox tool, and port takeover detection has run on Linux
only. A HyperDHT guest that stops reading was simulated by stalling the host side
stream, and a stalled WebRTC channel by a stand-in reporting a full buffer.
