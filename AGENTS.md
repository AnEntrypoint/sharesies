# sharesies

- `npm test` forces each test file to exit, as a backstop, so only the plain
  `node --test` of the release window shows a file that never ends. A test that
  connects through `node-datachannel` itself calls `cleanup()` (no TURN) once the
  closes are reported, or the process stays (16 of 16 without, 0 of 12 with); a
  test that connects a wireweave session disconnects the session, not only the
  relays.
- In `node-datachannel` 0.32.3, closing a connection and then one of its channels
  in the same turn loses the channel's closed report; the native callback waiting
  for it keeps the process alive (2 of 80 bare tries). Its polyfill delays a
  channel close by a turn and wireweave closes channels, then the connection.
  Delaying the connection by a turn too was not enough (a plain `node --test` of
  `src/attack.test.mjs` stayed alive about 1 run in 120, a made channel never
  reporting closed), so `src/rtc-node.js` closes a connection after its channels
  reported, or after 1 s (`rtc-close-order`, `rtc-close-limit`).
- `npm test` runs every `*.test.mjs`; `src/e2e.test.mjs` uses a real PTY, a local
  HyperDHT testnet and a local nostr relay, and needs the node-datachannel
  binary (fetched on first use).
- `node scripts/red-checks.mjs [id ...]` removes one safeguard at a time and
  requires its test to pass first and fail without it. It edits source files in
  place and restores them.
- The build host has no working sandbox: `bwrap` lacks user namespaces and no
  docker daemon runs. `src/contain.test.mjs` uses stand-ins; the real tools are
  tried by `release-sandbox.yml` (`docs/notes/sandbox-witness.md`). Do not run its
  probe on a real machine: it writes into every terminal it can open.
- A change to a `--sandbox` command line needs that workflow again before
  `WITNESSED_SANDBOXES` may keep naming the tool.
- firejail's `--read-only=/` leaves every unix socket usable.
- Separate processes on a local HyperDHT testnet often fail to connect on the
  build host (plain hyperdht shows it too). Tests keep guests in the process
  that owns the testnet.
- Bare `tt-native` loses the output of a command that exits at once (about 1 in
  50 under load): it closes the terminal right after its exit callback.
  `src/pty-drain.js` reads what is left inside that callback (Linux only), through
  a killed `cat` because the descriptor blocks.
- A synchronous child inside `tt-native`'s exit callback, then a new terminal in the
  same turn or from `setImmediate`, aborts Node (`uv__io_poll` assertion, 15 of 15
  runs with a terminal opened synchronously; through the session's own factory and
  supervisor it is rare, one failed run of a test, none in 3200 terminals; the
  cause inside libuv is not established). `src/session.js` announces the exit from
  a timer after draining.
- Tried 2026-12-04 and not taken: `node-datachannel` 0.33.7 aborts or segfaults
  in `cleanup()` after a TURN gather (6 of 6, 0.32.3 none in the same probe) and
  moves its binaries to npm platform packages, which `src/native.js` would have
  to pin instead; `tt-native` 1.3.1 loses instant output as often as 1.1.1 (11 and
  14 of 1600) and still passes terminal masters to other apps.
- `tt-native` does not close PTY masters on exec, so an app gets no hangup when
  its host dies (`src/supervisor.js` kills it instead) and a host spawned under
  `tt-native` never sees its terminal hang up.
- `web/e2e-browser-check.mjs` drives `/usr/bin/chromium` through `playwright`
  against a local relay; run it through the gate. `playwriter` is not installed
  on the build host.
- CI builds the web client and runs `npm test` on hosted runners; `red.yml`, started
  by hand with row names, `pin` or `1/3`, runs red checks there. Nothing is built or
  tested on the build host.
- wireweave uses TURN only after three failed direct rounds. node-datachannel cannot
  restart ICE, so each round of the CLI closes the peer and dials again: the share
  keeps a peer's first deadline across that (`rtc-turn-wait`) and waits
  `LIMITS.rtcTurnWaitMs`. The answering side counts one round about every 45 s, so
  TURN can take two minutes. A test sets `rtcTurnWaitMs: 0` to get the old deadline.
- Signals are sealed as `nip44` (the session seal sharesies passes) or `nip44-stay`
  (wireweave's own, for a peer without one). There is no plain signalling;
  `sealing: false` only drops the session seal, so a test reads candidates at the
  receiving session, not off a relay.
- `node-datachannel` cannot apply a second connection's offer to the first one
  ("Invalid ICE settings"), and wireweave does not rebuild, so a guest whose host
  dialled again never got in, TURN included. `redialOnNewConnection` closes the
  old peer first (`offer-redial`). A browser keeps it for a plain ICE restart.
- On one machine, stripping candidates does not block the direct path: the host
  learns the guest's address from what the relay forwards and connects straight to
  it. A test that needs the relay hides it (`startTurn({ hidesPeers: true })`).
- The carrier's linger is 3 s: with 1 s a hosted runner twice lost the last frames
  of a share that ended (`carry-exit`), after the carrier had received them all;
  taken to be a lost packet still being sent again when the connection closed.
- A red check witness gets 60 s; a safeguard reached only after a TURN fallback
  (about 2 minutes) needs its own quick witness (`turn-banner-wired`).
- `pty-drain-next` has a witness with a stand-in terminal because the libuv abort
  does not show on every system (not red on a hosted runner with the real one).
- wireweave announces a path only when it changes, and keeps the last one of a closed
  peer, so the page hides its relay warning on `direct`, not on a lost connection.
- `rtcUdpMux` is off by default: two peer connections of one process that share the
  muxed port mix up their STUN checks. Separate processes connect fine with it.
- wireweave wires handlers onto `createPeerConnection`'s result at once, so the factory
  in `src/rtc-node.js` is synchronous.
- The page sets `window.__sharesiesTerm` for the browser checks: xterm draws on a
  canvas, so the page text cannot show what the terminal holds.
- `npx github:` ignores a lockfile and an `npm-shrinkwrap.json` in the package
  (npm 11.19.0), so exact direct versions do not pin indirect ones.
- A new `node-datachannel` version needs new hashes in `src/native.js`, a new
  `wireweave` commit a new digest in `src/wireweave-pin.js`. npm skips the
  integrity check of git dependencies.
- `node-datachannel` 0.32.3 accepts a proxy setting and sends the proxy nothing,
  so `--rtc-proxy` is refused; `proxy-ignored` fails if an upgrade starts using it.
- wireweave bundles no TURN server (the public ones granted nothing), so a host
  has one only if its owner sets it.
- The CLI host's WebRTC library reaches TURN over UDP only: `turns:` and
  `transport=tcp` send nothing, so `src/turn.js` refuses them.
- `node-datachannel`'s `cleanup()` after TURN use can hang the process inside the
  call, crash it or corrupt its heap (4 of 16 runs of one test, six at a time, on
  0.32.3). Nothing calls it (`rtc-never-cleanup`; a program that closed its
  channels, then its connections, ends without it: `rtc-turn-exit`). A test that makes the library talk to a TURN server
  does so in a child that exits or is killed (`src/turn-doctor.mjs`,
  `src/turn-relay.mjs`, `src/turn-sign-in.mjs`): without `cleanup()` the process
  does not end by itself, and `--test-timeout` cannot stop a file stuck in one
  call, while a killed `node --test` leaves that file's process running. A
  `src/turn.test.mjs` process once sat for 11 hours calling it.
- After a new `wireweave` pin run `window.sh red pin` too: the red checks that edit
  the library and those of every file that calls it. A pin once left a safeguard of
  ours testing nothing.
- The repository has immutable releases on: notes and file are published in one
  `gh release create`, and neither can be changed afterwards. File nothing in
  other projects' repositories; fix on our side.
- A release is checked in separate gate tickets, one after the other because the red
  checks edit sources in place: `scripts/release/window.sh checks`, then `red 1/3`,
  `red 2/3` and `red 3/3` (two parts outgrew their time limit), each with `WINDOW_DIR` set. None may run beside another.
- A release file is made after its tag (`scripts/release/pack.mjs`) and printed only
  after `release-install.yml` passes (`docs/notes/supply-chain.md`). `npx` runs a
  tarball path as a command and resolves a relative one against a parent project:
  use `-p`.
- `npm install` in a folder without a `package.json` installs into the nearest parent
  that has a `node_modules` and prunes what it did not list there. Always pass
  `--prefix`, in scratch and in anything printed for users.
- A systemd user unit ignores mount sandboxing without a word unless it sets
  `PrivateUsers=yes`, and some systems ignore it even then: the program checks
  `/proc/self` itself (`src/confined.js`). Only a real user manager shows this
  (`release-unit.yml`).
- `release-unit.yml` starts the user and the system units on Ubuntu 22.04 and the
  current Ubuntu. Its system jobs install under `/srv`;
  `release-guide-service.yml` runs the guide's own commands under `/opt`.
- GitHub's Ubuntu runners have a default access list on `/opt`.
- A `bot` or `store` failure that a restart cannot repair carries exit status 78
  (`src/exit-status.js`); a supervisor restarts every other status.
- The threat model is `docs/notes/host-security.md`, what others learn from a share
  `docs/notes/privacy.md`. A change to what a relay, a guest or a log is given
  changes that note and its `priv-` test.
- `src/pairing/` is sharesies's host side of the Zellous pairing contract. The Zellous
  page (`docs/js/…` and the share dialog) lives in AnEntrypoint/zellous and is not here.
  It follows zellous `docs/notes`; choices the notes leave open and disagreements are in
  `docs/notes/zellous-p3-differences.md`.
- Host sockets to one relay are shared (`src/pairing/shared-sockets.js`). A message
  limit there must never end the shared connection: strangers can write to a room's
  signalling.
- `SOAK_MINUTES=180 node web/zellous-live-check.mjs` leaves a share up under the
  deployed page, removes access at the start, middle and end and cuts one of the
  host's relay connections (`web/soak-tap.mjs`). Give it an installed copy as
  `SHARESIES_ENTRY`, so that work in the checkout goes on beside it.
- A relay set's `probe` owns the live subscription; any other read of the same
  set uses `lookup`, or removals wait for the next probe.
- `src/bot/` follows zellous `docs/notes/bots-and-webhooks.md`; choices it leaves
  open are in `docs/notes/bot-program.md`. A webhook token must never reach a log,
  an error message or a relay (`bot-token-never`).
- `web/zellous-live-check.mjs` runs `--pair`, `--pair --forward` and `bot` against the
  deployed Zellous page over public relays with throwaway identities. Run it
  through the gate, by hand; it is not part of `npm test`.
- The build host sets `NPM_CONFIG_CACHE` and `NPM_CONFIG_PREFIX` in upper case,
  which beat the lower case ones: an install meant to be isolated unsets both.
- `scripts/strays.mjs` finds processes carrying a run's `RUN_MARK` wherever they
  work. A window script exports one and calls it last; `red-checks` does so for
  every witness.
- `scripts/red-checks.mjs` kills a witness after 60 s. A test that spawns a
  terminal host must give up sooner, or its cleanup never runs and the host stays.
- Closing a `readline` pauses stdin, and a later `data` listener does not wake
  it. A check of a terminal program types into it after every prompt it shows
  (`src/pairing/keyboard.test.mjs`).
- `wireweave` is distributed from GitHub, not npm; sharesies pins a commit.
  Grant resolution is `wireweave/capabilities`; its vectors are
  `src/capabilities/capabilities.test.mjs` in that repository, and some red checks
  here edit the installed copy under `node_modules`.
- Test only helpers are `*.mjs`; `package.json` `files` lists each `src` folder.
- `src/store/` follows `docs/notes/file-store-capability.md`. A record that names a
  hash never opens it by itself: its author must have sent the bytes under it
  (`store-view-brought`). Deletion needs a removal, a replacement or a ban, never a
  record the store merely cannot see.
- The store's grant and pairing rules are `wireweave`'s. Private channel ids are 32
  hex; keep the host's own refusal of that shape. Zellous
  `scripts/ship/store-vectors.mjs` imports `storeAnswer` and `readStoreGrant`.
- `src/forward/` follows `docs/notes/web-forwarding-host.md`. The isolated share
  domain is the owner's to choose; nothing public ships before that.
- Browser red checks are rows marked `browser`: they run only when named
  (`node scripts/red-checks.mjs browser`). `web/forward-browser.mjs` is their
  test, kept out of `npm test`.
- `restrictPeers` also decides whose sealed signals are opened (it sets the
  `admits` of the session's `seal`): a new session goes through it before
  `connect`.
- wireweave emits `peer-open` once per data channel, twice per peer. sharesies
  uses only the reliable one.
- `--web` keeps places for guests whose presence name proves an invite
  (`docs/notes/invite-proof-presence.md`); `readNames` wraps wireweave's
  `_onPresence` before `connect`. `scripts/maturity/flood.mjs` is the flood
  table: run it alone (`GATE_EXCLUSIVE=1`), its relay and sender are processes
  of their own.
- `scripts/maturity/flood-hour.mjs` is the hour under a standing flood (a claimed
  join and a removal every ten minutes); `SHARESIES_DIR` names an installed copy
  to share from. Run it alone through the gate.
- The host offers a connection only to peers whose key sorts below its own, so a test
  that waits for the host to try strangers draws stranger keys below the host's
  (`crowd`): with random keys it failed about 1 run in 41 (`priv-relay-claim`).
- A browser guest that cannot connect directly is passed on by another browser guest
  after 15 s (`src/carry.js`, `docs/notes/carrier.md`). Only invite-proven guests are
  introduced to a carrier, and the carrier dials a guest only after the guest has
  admitted it, or the first offer is dropped and waits 4 s. A carried guest's last
  frames need the sender to flush before the share closes and the carrier to wait
  before closing the guest (`carry-exit`). Tests and the browser check block the
  direct path by taking candidates out of the signals; no real blocking network was
  tried. A `node-datachannel` host gathers one reflexive candidate whatever the number
  of STUN servers, so a guest cannot predict the host's ports.
- A carried guest's output over the carrier's rate waits in a queue (`queueBytes`,
  `web/src/carry-guest.js`); only a backlog past the queue, or a frame larger than the
  burst, ends the link (`carry-pace`). A normal stop sends the queue first, so the end of
  the share still reaches the carried guest (`carry-exit`).
- node-datachannel 0.32.3 gathers an IPv6 host candidate only when bound to an IPv6
  address, and with `::1` bound the ICE check does not complete although UDP over `::1`
  works (`scripts/maturity/ipv6-probe.mjs`). The peers gather IPv4 only; not settled.
- `ESC[?9001h` (Windows key mode, written by ConPTY to every program under it) must
  never reach a local terminal: the terminal then sends Ctrl+] and Ctrl+C as
  `ESC[…_` sequences and the host console never sees them (`plain-keys`;
  `scripts/release/guide-start-check.mjs` walks the guide's first page on four
  systems, with `checkout -` in place of a release file).
- A paired, forwarding or store host reads `claim` in presence only when its open
  places are used (`wired.announced`); a test of it fills them first (`crowd` in
  `src/pairing/fixtures.mjs`).
- A `--web` guest asks relays for the host's presence only (`connectToHostOnly`
  adds `authors` to wireweave's `data-presence-` subscription); a guest that
  reads the whole room pays for every announcement a stranger left there. Test
  guests of a `--web` share go through it.
- `node-datachannel`'s `restartIce()` throws `Not implemented`; wireweave calls it
  when a connection its side offered fails or is lost, from a callback, which ended
  the whole host when a guest vanished (up to 2.0.19). `wireweave` 00f13e1 catches it
  and dials again (`rtc-drop-failed`; 2.0.20 replaces the method itself).
- Refusing and dropping WebRTC peers relies on the wireweave methods
  `_maybeConnect` and `_closePeer`; a test fails if an upgrade removes them.
- Hosts publish no goodbye (`leaveUnannounced`): guests on a `wireweave` before
  a391f7b act on an older `leave` after a newer `join`. The `startRelays` relays keep
  every version of a replaceable event, which a real relay does not.
- A terminal guest with an input invite resizes the shared terminal with the size
  in its opening message; `check` sends 0 by 0.
- WebRTC room ids are public on relays. Never treat knowing one as authority.
- The PTY command is wrapped in `sh -c` that reopens the terminal, otherwise
  Ctrl+C never becomes SIGINT in shared shells.
- `sharesies.mjs` compares `import.meta.url` with the realpath of `argv[1]`: npx/bunx
  launch it through a symlink in `node_modules/.bin`, so a direct compare silently
  does nothing (`src/cli.test.mjs`).
