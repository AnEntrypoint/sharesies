# Pending validation

Pending: the lighter relay reads (`cap-requests`, `cap-reread`, `cap-reconnect`,
`pair-pushed`) and the live check on that tree. The 2.0.3 window on 6535f1c ran npm test 274/274 and the
`guide-tag`, `supply-*` and `cap-live-lookup` red checks, and
`npx github:AnEntrypoint/sharesies#v2.0.3 --version` answered 2.0.3.
`web/zellous-live-check.mjs` passed on 4832c4f against the
deployed Zellous page: pairing, view, ask to type, two removals closing the screen
in under 0.4 s, and a forwarded port. Last full window, on
tree 883e8e2: npm test 272/272, node scripts/red-checks.mjs 204 red,
web/e2e-browser-check.mjs pass, web/forward-browser.mjs 1/1 and its 3 browser red
checks; its stray sweep reported helpers that were still leaving, fixed and
rerun on f67af30 (`stray-*` and the ten checks it named: red, none left over).

Not witnessed: the Zellous page has no controls for a forwarded share, so its read
grant was signed by calling the page library and the guest was Node; no
public TURN server has granted this host a relay, no real TURN server such as
coturn has been used with the own TURN setting (a stand-in relays in the tests), `--sandbox` and `doctor` have not run
against a real sandbox tool, and port takeover detection has run on Linux only.
A HyperDHT guest that stops reading was simulated by stalling the host side
stream, and a stalled WebRTC channel by a stand-in reporting a full buffer.
