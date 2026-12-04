# Pending validation

Pending, 2.0.13 (tag on 71aa67b, release file SHA-256 227cea8ab111bca507c3db8eb085102c59b24b937afd0961d62d4e3e8d0f9639):
install run 47425771439 and sharing run 47425777908. At the one read on 2026-12-04
Linux x64 and Windows x64 had passed in both and both macOS jobs were queued. Only
after all four pass: print the 2.0.13 file address and sum in the guide and README
(taking out "the release file printed above may still be older"), add the sum to the
changelog, and have Zellous move `SHARESIES_TAG` and `SHARESIES_SHA256`. Until then
the guide and README print 2.0.12, whose `--sandbox` has the faults 2.0.13 fixes.

Passed for 2.0.13:

- `--sandbox` with bubblewrap and docker on Ubuntu 22.04 and current, every attempt
  failed, on f1ce72a: run 47419951326 (`sandbox-witness.md`).
- The guide's administrator service commands from the release file: run 47425782938.
- Gate windows on f1ce72a: `window.sh checks` (390/390 twice, browser checks, install,
  audit), `red 1/2` 178 rows red, `red 2/2` 176 of 177 red. The one left,
  `store-view-private`, had stopped meaning anything because `wireweave` now refuses
  private channels itself; its new test is red (71aa67b, with `store.test.mjs` 43/43).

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

