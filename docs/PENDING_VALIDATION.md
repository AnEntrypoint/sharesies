# Pending validation

Pending: the hosted sharing witness on Windows and macOS arm64 (Actions run
47380844687). 2.0.10 is tagged on 7e2043b and carries the release file. After it, not
tagged: `bot service`, `store service` and the exit statuses (8481dd2).

- Release window on 7e2043b: npm test 348/348, `node --test` 348/348, 301 red and 3
  browser red, browser check pass, forward 1/1, installed from the commit, `npm audit`
  clean, no stray process.
- The file (SHA-256 53a82b258ba9c75c…), packed from the tag: installed from the release
  into an empty cache on Linux x64, macOS arm64, macOS x64 and Windows x64 (Actions
  run 47374575660).
- On 8481dd2: npm test 369/369; the 111 red checks that touch `bot`, `store`, the
  entry point or the new files (114 rows) red; no stray process. The unit was read by
  `systemd-analyze verify` and rated 2.1 by `security --offline`. It has never been
  started: no user service manager runs on the build host.
- Sharing from the release file (`scripts/release/share-check.mjs`: the installed
  command in a terminal, a guest in a second terminal, a guest in Chrome on the
  deployed web page, public network): 10 of 10 steps on the build host; hosted Linux
  x64 and macOS x64 passed.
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

