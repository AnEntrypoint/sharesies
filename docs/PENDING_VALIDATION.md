# Pending validation

Pending, 2.0.11 (tag on a1bf794, release file SHA-256 2d789b7f31ca73d925fb644d3c62d061c2d7076b9aac1a91b9ba732b3e086285):
the hosted install check (Actions run 47393804385; Linux x64 had passed) and sharing
check (47393810936) of that file, and the service witness (47393678285) with room for
every retry and each failed attempt printed. Only after the first two pass: print the
2.0.11 file address and sum in the guide and README, add the sum to the changelog, and
have Zellous move `SHARESIES_TAG` and `SHARESIES_SHA256`. Until then both name 2.0.10.

- Release window on a1bf794: npm test 373/373, `node --test` 373/373, 331 red and 3
  browser red, browser check pass, forward 1/1, installed from the commit, `npm audit`
  clean, no stray process. The file, downloaded again from the release, has the packed sum.
- Sharing from the 2.0.10 file passed on hosted Linux x64, macOS arm64 and x64 and
  Windows x64 (run 47384048877); on Windows the checker then had to be stopped while
  removing its folder, changed since.
- The service files on real user managers: see `docs/notes/service-hardening.md`. A store
  round trip on systemd 249 failed intermittently; open.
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

