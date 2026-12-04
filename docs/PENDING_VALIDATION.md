# Pending validation

Pending: audit batches (`cap-audit-batch`, `cap-audit-at-once`, `cap-audit-size`),
the full window and the "after" measurement on relay.nostrcheck.me. Last full window, on tree 0226619: npm test 278/278, node
scripts/red-checks.mjs 211 red, web/e2e-browser-check.mjs pass,
web/forward-browser.mjs 1/1 and its 3 browser red checks, no stray process;
`web/zellous-live-check.mjs` passed on it (removals closed the screen in 353 and
196 ms). relay.nostrcheck.me still answered the terminal host "rate-limited" 19
times in 46 s of that run, the forwarding host never. The 2.0.3 window on 6535f1c ran npm test 274/274 and the
`guide-tag`, `supply-*` and `cap-live-lookup` red checks, and
`npx github:AnEntrypoint/sharesies#v2.0.3 --version` answered 2.0.3.

Not witnessed: the Zellous page has no controls for a forwarded share, so its read
grant was signed by calling the page library and the guest was Node; no
public TURN server has granted this host a relay, no real TURN server such as
coturn has been used with the own TURN setting (a stand-in relays in the tests), `--sandbox` and `doctor` have not run
against a real sandbox tool, and port takeover detection has run on Linux only.
A HyperDHT guest that stops reading was simulated by stalling the host side
stream, and a stalled WebRTC channel by a stand-in reporting a full buffer.
