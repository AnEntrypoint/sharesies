# Pending validation

Pending, 2.0.11 (tag on a1bf794, release file SHA-256 2d789b7f31ca73d925fb644d3c62d061c2d7076b9aac1a91b9ba732b3e086285):
install check run 47393804385 and sharing check run 47393810936. At the one read on
2026-12-04 Linux x64, macOS x64 and Windows x64 had passed in both and macOS arm64 was
still queued. Only after it passes: print the 2.0.11 file address and sum in the guide
and README, add the sum to the changelog, and have Zellous move `SHARESIES_TAG` and
`SHARESIES_SHA256`. Until then both name 2.0.10.

Not released: no goodbye from a stopping host, `system-service`, `webrtc-binary`. The
guide's installation commands for the system service have not been run as written.

- Gate windows on 74b6401: `window.sh checks` (npm test 384/384, `node --test` 384/384,
  browser check pass, forward 1/1, 3 browser red, installed from the commit, `npm audit`
  clean), `red 1/2` 173 and `red 2/2` 172 rows red, no stray process in any.
- Service units on real user and system managers: run 47399023648, four jobs passed.
- A guest of a stopped and restarted host: wireweave's data session still acts on an
  older `leave` after a newer `join`; other wireweave hosts are exposed until it orders
  them.

- web/zellous-live-check.mjs against the deployed page on aa2dfd6, running the program
  installed from the 2.0.10 release file: 78 ok, pass (terminal, forwarded share, bot);
  the page prints the release file command.
- The store by clicks was run by Zellous (their `scripts/ship/store-live.mjs`).

Not witnessed: no page opens a forwarded app yet, so its guest was Node; a GitHub
event, a signature and the proxy header were sent to the bot by tests only, with no
real proxy in front of it; no public TURN server has granted this host a relay, no
real TURN server such as coturn has been used with the own TURN setting (a stand-in
relays in the tests), `--sandbox` and `doctor` have not run against a real sandbox
tool, and port takeover detection has run on Linux only. A HyperDHT guest that stops
reading was simulated by stalling the host side stream, and a stalled WebRTC channel
by a stand-in reporting a full buffer.

