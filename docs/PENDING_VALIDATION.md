# Pending validation

2.0.16 (tag on 41a9978, release file SHA-256
e9f187988044af40cb363c8a04f3e6ed5d2cef9d8813063e407fab83c7d643f8): `window.sh checks` on 0b889f8:
459/459 with and without forced exit, browser checks, forwarding, 3 browser red,
install from the commit, audit 0, no stray. The window before it, on f39abcc beside a
soak, ran out of the 300 s then given to the plain `node --test`; one test there,
`proxy-ignored`, also passed its own 30 s once. Red windows 1/3, 2/3 and 3/3 on
41a9978: 147, 146 and 146 rows red, no stray. Soak of 60 minutes on the program
installed from f39abcc (terminal code as tagged) against the deployed page: 47 ok,
0 failed, a relay connection dropped by hand and back in 1.2 s, the host dropping a
removed viewer in 175 to 303 ms, resident 200 MB first and 179 last. Install run
47495996872 and sharing run 47496000433 passed on all four systems, the guide's
service commands from the file on both Ubuntu versions (47496003748). The file is
printed.

2.0.17 (tag on 67d1e14, release file SHA-256
7b0fc47a04a79b7bd972b1cd45340d2eb1dc84223cf021c441b021b39c849a43): `window.sh checks` on 67d1e14:
462/462 with and without forced exit, browser checks, forwarding, 3 browser red,
install from the commit, audit 0, no stray. Red windows 1/3, 2/3 and 3/3: 149 rows
red each, no stray. Soak of 60 minutes on the program installed from that commit
against the deployed page: 47 ok, 0 failed, a relay connection dropped by hand and back in
1.1 s, the host dropping a removed viewer in 119 to 346 ms, resident 163 MB first
and 143 last. Install run 47513305518 and sharing run 47513308899 passed on all
four systems, the guide's service commands from the file on both Ubuntu versions
(47513312245). The file is printed.

2.0.18 (tag on e2e2bd0, release file SHA-256
6d2648527638fdb91d9ed3a4426b60b0ec477b3971d74cac38867a9b4244615c): `window.sh checks` on e2e2bd0:
466/466 with and without forced exit, browser checks, forwarding, 3 browser red,
install from the commit, audit 0, no stray. Red checks, all 454 that are not browser
rows, in pieces on the code of the tag: the `pin` set on 8400b06 (154 rows), the
other rows of the files changed (`pres-held` was not red there; its witness now
uses two invites, red since 417b1c3), the rest on e2e2bd0 in two parts (127 and 126
rows) and the second row named `host-key`, which the selection by name had left
out, alone. Soak of 60 minutes on the program installed from e2e2bd0 against the
deployed page: 47 ok, 0 failed, a relay connection dropped by hand and back in
1.3 s, three relay connections closed in all, the host dropping a removed viewer in
108 to 357 ms, resident 164 MB first and 145 last. Install run 47528795916 and
sharing run 47528799427 passed on all four systems, the guide's service commands
from the file on both Ubuntu versions (47528802811). The file is printed.

Since 2.0.18: the hour under a standing flood (`scripts/maturity/flood-hour.mjs`, the
released file, alone, 2026-12-05) passed; its table is in
`docs/notes/invite-proof-presence.md`.

A host kept entries for every key that ever announced (heap 31 to 40 MB over 19,000
strangers). With `wireweave` 0d1d97c, pinned on dd3f29e: heap 31 to 33 MB over 18,380
strangers (same note); `checks` on dd3f29e 474/474 both ways. The red checks that
edit the library and its callers (`window.sh red pin`) have not run on the new pin.

Since 2.0.18, the guide's first page (2026-12-05): walked on the build host (Linux) with
the 2.0.18 release file, no `git` on `PATH`, the deployed browser page and public
relays: the browser guest in after 1.8 s, saw what was typed, could not type, was cut
off by `Ctrl+]` `x`; the same link then said `invite not accepted`, and `Finding host…`
after the share ended. The `npx github:` command without `git` stops with
`spawn git ENOENT`. Nobody who is not a developer has read the page, and it was not
walked on Windows or macOS.

2.0.19 (tag on da5e3f1, release file SHA-256
46701bc2d33c8ebf53b7d38bf6a4a4a1f53794f8a9ee63395042e43b144b7999): `window.sh checks` on da5e3f1: 474/474 with forced exit, browser, forwarding,
3 browser red, install from the commit, audit 0. **The first window's plain
`node --test` run ended with `src/attack.test.mjs` never exiting after its 8 tests
passed (450 s limit); eight solo runs of that file ended in 41 to 43 s each; the whole
window run again passed.** One hang in two windows' plain runs; the cause is not
established (AGENTS.md: the `node-datachannel` close problem). Red checks `red 1/3`,
`2/3`, `3/3` (155, 155, 154 rows) and `red pin` (154 rows): 0 not as they should be.
Soak of 60 minutes on the program installed from da5e3f1 against the deployed page,
beside the red windows: 47 ok, 0 failed, a relay connection dropped by hand back in
1.1 s, the host dropping a removed viewer in 124 to 344 ms, resident 163 MB first and
143 last. Install run 47662101210 and sharing run 47662104841 passed on all four
systems, the guide's service commands on both Ubuntu versions (47662107761). The file
is printed. `check`: `sharesies check <invite>` (`check-watch`, `check-typing`, `check-gone`,
`check-link`, `check-log`, `check-words`, `check-command`). The release adds
`web/src/host-link.js` to the file, and the guide's check section needs the printed
command then. Not tried: Windows, macOS, a share on another computer.

Also on 2.0.19: the heap under the 18,380 stranger flood with `wireweave` 0d1d97c
stayed at 31 to 33 MB (`docs/notes/invite-proof-presence.md`); a day was not run.
The new first page of the guide has not been read by anyone who is not a developer.

Passed for 2.0.18:

- The sealed claim of Zellous guests and the `wireweave` pin of 0d1ad80: witnesses
  `pres-claim`, `pres-claim-held`, `priv-relay-pass`, `pres-claim-store`; red checks
  `claim-signer`, `claim-budget`, `claim-lazy`, `claim-access`, `claim-blocked`,
  `claim-read`, `claim-store`. The flood run alone on 8400b06: pass at 10 a second.

Passed for 2.0.17:

- Places for guests that prove an invite in their presence: witnesses `pres-proof`,
  `pres-held`, `priv-relay-claim`, the browser check, and the flood table of
  `scripts/maturity/flood.mjs`; red checks `pres-lane`, `pres-held`,
  `pres-revoked`, `pres-label`, `pres-read`, `pres-backlog`. On 3e0f391:
  `window.sh checks` (462/462 with and without forced exit, browser checks,
  forwarding, 3 browser red, install from the commit, audit 0, no stray), the 21 red
  checks of the files changed, all red, and the flood table, alone: pass.
- The push deployed the `--web` page: with its proof, over public relays, it
  connected to and typed into an installed 2.0.16 host and a main host. Run by
  hand with throwaway identities, once.
- Idle memory of 2.0.15 against 2.0.16 (`maturity-2026-12.md`): measured, not a check.
- A forwarding share and a store leave no signal in clear: `fwd-webrtc`,
  `store-live`; red checks `sig-forward`, `sig-store`, red, with `store-link`,
  `store-blob-lost` and `store-blob-damaged` run again.
- A guest on another network (`guest-network.md`): runs 47497308535 and
  47497312401 passed.
- Floods against a joining guest (`encrypted-signalling-host.md`): measured, not a
  check. A flood of presence announcements keeps browser guests out; open.

Passed for 2.0.16:

- A deposit of a file whose blob is gone or changed stores the bytes: witnesses
  `store-blob-lost`, `store-blob-damaged`, red checks of the same names.
- On c9c36da: `window.sh checks` (457/457 with and without forced exit, browser
  checks, forwarding, 3 browser red, install from the commit, audit 0, no stray),
  `window.sh red pin` for the pin of 46b53fb (150 rows red) and 13 further red
  checks of the files changed with sealing, all red.
- Encrypted signalling (`encrypted-signalling-host.md`): witnesses `sig-*` in
  `src/pairing/sealed.test.mjs` and `priv-relay-*`; the live check against the
  deployed page passed with both new seal checks. Forwarding and store shares
  signal through the same code (tried apart since, above).
- A push deploys the `--web` page, so it seals before any release does: the page
  deployed from a3a82f2 watched and typed into an installed 2.0.15 host over
  public relays.
- The release file without source maps: witness `pin-maps`, red checks `pin-maps` and
  `pin-maps-refused`; the packed file is tried at the next release.
- Refusals a guest or a bot's owner sees (`refusals.md`): witnesses `refused-notice`,
  `refused-webhook`, `store-fault-said`; red checks `refused-notice`,
  `refused-notice-sent`, `refused-webhook`, `refused-webhook-once`,
  `store-fault-said`.

2.0.15 (tag on 062656b, release file SHA-256
adbd3eaecc383a28aa2c1c19ca018e8d8788f1efc5c9ae12303277fc1819a4e1): `window.sh checks` on 062656b: 444/444 with and without forced exit, browser
checks, forwarding, 3 browser red, install from the commit, audit 0, no stray. The
first run of that window, on f0525eb, found two new test files that passed and never
ended. Install run 47477744558 and sharing run
47477748434 passed on all four systems, the guide's service commands from the file on
both Ubuntu versions (47477752091), the first-share timing and the install-once path
on all four (47477760041). The file is printed. The live page with a real bubblewrap
failed once (47477755777): the page's share dialog did not appear within 30 s at the
second pairing, before sharesies was started. The same check from this host against
the page deployed at 04:22Z, with the program installed from the release file: 89
ok, pass. Run again on a hosted runner (47478893390): pass, the typist did not find a file
outside the working directory. Zellous established why the first run failed: its page
called a function its pinned library did not yet have, from 03:44Z to 04:22Z.

Passed for 2.0.15:

- Soak on ce54d04, 180 minutes, and the live check on ace6edf against the deployed
  page over public relays: both pass (`maturity-2026-12.md`).
- Installing the release file once (guide): measured on the build host with the
  2.0.14 file and on four hosted systems with 2.0.15.
- On 487fe32: `npm test` 444/444 through the gate, and the 173 red rows of the files
  changed since ce54d04, all red, no stray.
- `refusals.md`: witness `refused-next-step`, red check of the same name.
- Time to the first share (`maturity-2026-12.md`): measured on the build host;
  `release-first-run.yml` against 2.0.14 passed on four hosted systems (run
  47467704395).
- `doctor` names the failure: witnesses `doctor-relays`, `doctor-relay-refuses`,
  `doctor-sandbox-why`, `doctor-direct`; red checks `doctor-relay-why`,
  `doctor-relay-refuses`, `doctor-relay-refuses-text`, `doctor-sandbox-why`,
  `doctor-udp-blocked`.
- Refusals say what happened and what to do: witnesses `pair-unreachable` and the
  `refused-` names of `src/refusals.test.mjs`; red checks of the same names,
  `pair-unreachable-said` and `refused-folder`.
- A paired terminal share sends the `dht` field empty: witness `priv-dht-empty`,
  red check of the same name; `wireweave` reads an empty field (a forwarding share
  has sent one all along). The live page read it in the live check on ace6edf.
- Switching between joined sessions in a real terminal: witness `switch-keys`
  (`src/switch.test.mjs`), red checks `switch-keys`, `switch-keys-literal`,
  `switch-keys-leave`.
- `--rtc-proxy` refused, port range and mux witnessed: `flag-proxy`, `proxy-ignored`,
  `flag-port-range`, `flag-udp-mux`, red checks of the same names. The red check
  `proxy-ignored` shows only that the listener hears what is sent to it.
- `idle-reads.md`, what is left of the paged read (a note, with measurements on
  public relays); witness `one-line-deflate`, red checks `one-line-deflate` and
  `one-line-deflate-policy`.
- Privacy inventory (`docs/notes/privacy.md`): witnesses `src/privacy.test.mjs` and
  the readable assertion of `turn-relayed`; red checks of the `priv-` names.
- Flags from the command line to the share: witnesses `flag-identity`, `flag-app`,
  `flag-web-base`, `fwd-flag-sensitive`, `fwd-flags`; red checks `flag-identity`,
  `flag-app`, `flag-web-base`, `fwd-flag-sensitive`, `fwd-flags-ipv6`,
  `fwd-flags-header`, `fwd-flags-socket`, `fwd-flags-origin`.
- Release red windows on ce54d04: `red 1/2` 193 and `red 2/2` 192 rows red.
- Gate windows on 1dfd8b7: `window.sh checks` (416/416 twice, browser checks,
  forwarding, 3 browser red, install from the commit, audit 0, no stray) and the 20
  red checks whose witness files changed, all red.
- On d73cb88: `scripts/maturity/window.sh` (counts in `maturity-2026-12.md`), the
  live check against the deployed page over public relays (pass, with the stand-in
  for bubblewrap), and removal times against the released 2.0.14, eight each (same
  note).
- On 029c456 against the 2.0.14 release file, a hosted runner with bubblewrap 0.11.1:
  the live check passed and the typist did not find a file outside the working
  directory (run 47448882041).
- One connection to each relay: witnesses `one-line*` in
  `src/pairing/shared-sockets.test.mjs`, `pair-one-line`, `fwd-webrtc`, `store-live`;
  red checks `one-line`, `one-line-ids`, `one-line-large`, `one-line-leave`,
  `one-line-lost`, `pair-one-line`, `pair-one-line-rtc`, `fwd-one-line`,
  `store-one-line`. Public relays' limits on one connection follow from a live check.
- The pairing question says what typing without a sandbox means: witnesses and red
  checks `term-pair-danger`, `term-pair-danger-asked`.
- Two STUN servers: witnesses `stun-host`, `stun-web`, `turn-servers`, red checks
  `stun-host`, `stun-web`, `turn-servers`, `turn-granted`; a connection through public
  STUN follows from a live check.
- The open policy subscription (`idle-reads.md`): witnesses `idle-*` in
  `src/pairing/relays.test.mjs`, red checks of the same names; the counts follow
  from a `scripts/maturity/window.sh` window.

2.0.14 (tag on c0011fc, release file SHA-256
13dbc1831722fee822face0e492ffdd964a02e7d3e7558dabd73b91c572c7f79): `window.sh
checks` 399/399 twice, `red 1/2` 183 and `red 2/2` 182 rows red; install run
47447502439 and sharing run 47447507597 passed on all four systems, the guide's
service commands from the file on both Ubuntu versions (47447519865). The file is
printed. The live page with a real bubblewrap (47447513833): every step passed but
one whose wording Zellous had changed that hour; run again after the fix.

- `release-live-sandbox.yml` (by hand): the deployed Zellous page against the
  released file with the real bubblewrap of a hosted runner, throwaway
  identities, no secrets. The typist must not find a file outside the working
  directory.
- A paired terminal share starts no HyperDHT node: witness `pair-no-dht`, red check
  of the same name.
- The banner names the sandbox tool's version and warns about an untried one
  (d7f7ac8): `window.sh checks` passed (395/395 twice, browser checks, install,
  audit) and sandbox run 47428242889 held on all four systems.
- Feature manifest and outside hosts (`docs/notes/maturity-2026-12.md`): witness
  `src/inventory.test.mjs`, red checks `inventory-flag`, `inventory-witness` and
  `inventory-destination`, all red on 89d0818. Baseline numbers taken on 89d0818
  (window `sharesies-baseline`, passed).
- `window.sh checks` on b9ed815: 397/397 twice, browser checks, install, audit.
- web/zellous-live-check.mjs against the deployed page on b9ed815, running the
  program installed from the 2.0.13 release file: 83 ok, pass. The page refuses
  typing without a sandbox and says why; typing was walked with a stand-in for
  bubblewrap that contains nothing, so no real sandbox has run under the live page.

2.0.13 (tag on 71aa67b, release file SHA-256 227cea8ab111bca507c3db8eb085102c59b24b937afd0961d62d4e3e8d0f9639):
install run 47425771439 and sharing run 47425777908 passed on all four systems; the
file is printed, Zellous prints it and the live check passed (above).

Passed for 2.0.13:

- `--sandbox` with bubblewrap and docker on Ubuntu 22.04 and current, every attempt
  failed, on f1ce72a: run 47419951326 (`sandbox-witness.md`).
- The guide's administrator service commands from the release file: run 47425782938.
- Gate windows on f1ce72a: `window.sh checks` (390/390 twice, browser checks, install,
  audit), `red 1/2` 178 rows red, `red 2/2` 176 of 177 red. The one left,
  `store-view-private`, had stopped meaning anything because `wireweave` now refuses
  private channels itself; its new test is red (71aa67b, with `store.test.mjs` 43/43).

- The store by clicks was run by Zellous (their `scripts/ship/store-live.mjs`).

Not witnessed: no page opens a forwarded app yet, so its guest was Node; a GitHub
event, a signature and the proxy header were sent to the bot by tests only, with no
real proxy in front of it; no public TURN server has granted this host a relay, no
real TURN server such as coturn has been used with the own TURN setting (a stand-in
relays in the tests), `--sandbox` and `doctor` have not run against a real sandbox
tool, and port takeover detection has run on Linux only. A HyperDHT guest that stops
reading was simulated by stalling the host side stream, and a stalled WebRTC channel
by a stand-in reporting a full buffer.

WebRTC shutdown (item A of 2026-12-08): `src/rtc-close.test.mjs` 4/4 alone;
red `rtc-never-cleanup` and `rtc-close-order`. `rtc-turn-exit` has no red row: it
watches the library, not a safeguard of ours. For the next release window.

2.0.20 (tag on 9db4135, release file SHA-256
a98b30641adede1cd71c096dda1033c1f23415d9abdd2c5471795a665e636224): `window.sh checks` on 9db4135:
478/478 with and without forced exit, install from the commit, audit 0, no stray; its
browser steps failed there because the scratch path was too long for Chromium's socket
and passed run again from a short one (3 browser red). Red windows 1/3, 2/3 and 3/3:
156, 155 and 155 rows red, no stray. Soak of 60 minutes on the installed commit against
the deployed page: passed, a relay connection dropped by hand and back in 0.8 s, the
host dropping a removed viewer in 284 to 306 ms, resident 164 MB first and 144 last.
Published with notes and file in one step (immutable); the downloaded file's sum is the
packed one. Install run 48074283900 passed on all four systems, the guide's service
commands on both Ubuntu versions (48074334572), sharing run 48074310537 on Ubuntu,
Windows and macOS x64; its macOS arm64 job got no runner and passed when started again. The
file is printed.

`wireweave` 00f13e1 (not released): `npm test` 478/478, red `rtc-drop-restart`,
`supply-wireweave`, `pin-presence-order`, `priv-relay-addresses-plain`. One run before
that failed `priv-relay-claim` once (cause not established; 24 repeats of its file
passed). `window.sh red pin` on aeb9cf7: 156 rows, 0 not as they should be. A killed
guest on that pin: 6 of 6 hosts closed the peer and stayed up. Sharing run
48074310537 run again: passed on all four systems.

2.0.21 (tag on 23735fa, release file SHA-256
477c1ad6867a05d5860eb168a9b5ac199ac1e560b527b6a91cc921f519734ec8): `window.sh checks` on 23735fa:
478/478 with and without forced exit, browser checks, forwarding, 3 browser red,
install from the commit, audit 0, no stray. Red windows 1/3, 2/3 and 3/3: 156, 155 and
155 rows red, no stray. Soak of 60 minutes on the installed commit: passed, a relay
connection dropped by hand and back, one relay once answered rate-limited; resident
163 MB first and 143 last. Install run 48140723870, sharing run 48140751064 and the
guide's service commands (48140781331) passed. The file is printed.

Advisory GHSA-hjjv-p6qh-x665 (published 2026-12-08): 2.0.19 release file, `--web`,
guest with an invite killed: host stopped in 3 of 31 runs; no invite: none stopped.

2.0.22 (tag on d3aa1ad, release file SHA-256
086121411b8d26e9c9f7928c0c484650e9c2743e6e5a863fcf86fb907ab32885): `window.sh checks` on d3aa1ad:
481/481 with and without forced exit, browser checks, forwarding, 3 browser red,
install from the commit, audit 0, no stray. Red windows 1/3, 2/3 and 3/3: 157, 157 and
156 rows red; `red pin` on dbb2d71 before it: 158. Soak of 60 minutes on the installed
commit: passed, host dropping a removed viewer in 280 to 320 ms, resident 162 MB first
and 143 last. Install run 48177125942, sharing run 48177154290 and the guide's service
commands (48177180641) passed; the browser guest connected directly on all four
systems (counts printed by the sharing run). The file is printed.

2.0.23 (tag on 9002dd2, release file SHA-256
cb66585d67c5cfe94944321c7e083a8131feed819714df90400dfb467ce2eabd): `window.sh checks` on 7092ab9: 492/492 with
and without forced exit, browser checks (with two pages that cannot reach the share
directly, one passed on by the other, and the page saying why when nobody passes),
forwarding, 3 browser red, install from the commit, audit 0, no stray. Red windows 1/3,
2/3, 3/3 and `red pin` (159 to 161 rows): two rows were wrong and were fixed and rerun
alone (a second command in the guide hid `guide-quickstart`; `carry-linger` is a
test of its own, since the end of a share is a race). Soak of 60 minutes on the installed
commit: passed, host dropping a removed viewer in 284 to 301 ms, one relay cut and back,
resident 163 MB first and 144 last. Install run 48857668833, sharing run 48857695046,
the guide's service commands (48857720145) and the guide's first page on four systems
(48857746190, `guide-start-check.mjs`) passed. A packed checkout failed that walk on
Windows before the keys fix and passed on all four after. The file is printed.
Not shown: two real networks that block each other; every test blocks the path by taking
candidates out of the signals.

2.0.24 (tag on bfa5c93, release file SHA-256 3843d23c84da8d1b7983de947c183c31d66bfdb879f511f61bab6ad2653bdf97): `window.sh checks`
on bfa5c93: 495 of 495 in `npm test` and in the plain `node --test`, browser checks PASS, forwarding,
3 browser red rows, install from the commit, audit 0, no stray. Red windows 1/3, 2/3,
3/3 and `red pin`: 161, 161, 160 and 159 rows, 0 not as they should be. Soak of 60
minutes on the installed commit (through the live check, a throwaway key on the deployed
page): PASS; removals closed the screen in 284 to 290 ms; two relay connections cut
and back; resident 163 MB first, 145 last. Hosted runs: install 49136908597, share
49136923828, guide service 49136939155, guide first page on four systems 49136954317, all
pass. Advisory GHSA-hv2h-7qr2-q797 (Windows sharer keys, 2.0.0 to 2.0.22) published.
Measured carrying costs in `docs/notes/carrier.md`. Two faults found on the way and fixed: a frame
queued for a carried guest whose channel had closed vanished without a word (now the
link ends at once), and the paced test was flaky under the full suite (its offered rate
was too close to the carrier's rate, and it did not wait for the channel to settle). Not settled: IPv6 ICE over
`::1` (`scripts/maturity/ipv6-probe.mjs`).

wireweave 6790443 (direct first, TURN last): `npm test` on hosted runners (`ci.yml`); the
red checks of the library and its callers with `red.yml` (`pin`). Not run: the browser
checks of `window.sh checks`, a relay through a TURN server on a real network, the
deployed page against this pin.
