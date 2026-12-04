# Pending validation

Pending, 2.0.12 (tag on 25c5ae5, release file SHA-256 eb4c3d4c7d77742811aff3028574851ba4b0b7e6116847ba962683c8bb89bfd4):
install check run 47414035370. At the one read on 2026-12-04 Linux x64, macOS arm64 and
Windows x64 had passed and macOS x64 was still queued. Only after it passes: print the
2.0.12 file address and sum in the guide and README (taking out "until the release file
printed above is 2.0.12 or later"), add the sum to the changelog, and have Zellous move
`SHARESIES_TAG` and `SHARESIES_SHA256`. Until then both name 2.0.10. 2.0.11 is
superseded and its file is not printed.

Passed for 2.0.12:

- Release file shared a terminal on all four systems: run 47414041752.
- The guide's administrator service commands from the release file, Ubuntu 22.04 and
  current: run 47414053289. Service units, user and system, on 9b173bc: run 47407147750.
- Gate windows: `window.sh checks` on 9b173bc (385/385 twice), `red 1/2` and `red 2/2`
  on 25c5ae5 (173 rows each, all red).

Not released: the `wireweave` pin a391f7b (7be16f7). `window.sh checks` passed on it
(386/386 twice, browser checks, install, audit) and the 19 red checks that edit
`wireweave`; the other red checks run with the next release.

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

