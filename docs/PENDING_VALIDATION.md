# Pending validation

Pending: `web/zellous-live-check.mjs` on the committed tree. Last full window, on
tree 883e8e2: npm test 272/272, node scripts/red-checks.mjs 204 red,
web/e2e-browser-check.mjs pass, web/forward-browser.mjs 1/1 and its 3 browser red
checks; its stray sweep reported helpers that were still leaving, fixed and
rerun on f67af30 (`stray-*` and the ten checks it named: red, none left over).

Not witnessed: no real Zellous page has talked to `--pair` or `--forward`, no
public TURN server has granted this host a relay, no real TURN server such as
coturn has been used with the own TURN setting (a stand-in relays in the tests), `--sandbox` and `doctor` have not run
against a real sandbox tool, and port takeover detection has run on Linux only.
A HyperDHT guest that stops reading was simulated by stalling the host side
stream, and a stalled WebRTC channel by a stand-in reporting a full buffer.
