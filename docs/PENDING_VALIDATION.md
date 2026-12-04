# Pending validation

Nothing is pending. 2.0.10 is tagged on 7e2043b and carries the release file.

- Release window on 7e2043b: npm test 348/348, `node --test` 348/348, 301 red and 3
  browser red, browser check pass, forward 1/1, installed from the commit, `npm audit`
  clean, no stray process.
- The file (SHA-256 53a82b258ba9c75c…), packed from the tag: installed from the release
  into an empty cache on Linux x64, macOS arm64, macOS x64 and Windows x64 (Actions
  run 47374575660); a downloaded copy passed the printed check line on the build host.
- On ee61ed9, after the documents print it: npm test 355/355, the pin red checks red.
- Not tried: `--web` or a shared terminal from the release file on a hosted system.
- `docs/notes/service-hardening.md` is a note, no code.
- The store by clicks was run by Zellous (their `scripts/ship/store-live.mjs`, 9
  checks, against ae94d74, their 09f1e25): pair, deposit, fetch from a second browser,
  removal, audit. Not seen by clicks: a held deposit and sending a file again after the
  store lost it.
- web/zellous-live-check.mjs was last run on the code of 2.0.9 but for its version
  (terminal, forwarded share, bot).

Not witnessed: no page opens a forwarded app yet, so its guest was Node; a GitHub
event, a signature and the proxy header were sent to the bot by tests only, with no
real proxy in front of it; no public TURN server has granted this host a relay, no
real TURN server such as coturn has been used with the own TURN setting (a stand-in
relays in the tests), `--sandbox` and `doctor` have not run against a real sandbox
tool, and port takeover detection has run on Linux only. A HyperDHT guest that stops
reading was simulated by stalling the host side stream, and a stalled WebRTC channel
by a stand-in reporting a full buffer.

