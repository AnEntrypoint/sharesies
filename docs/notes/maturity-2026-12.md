# Maturity pass, the host side

The rules and areas are those of the Zellous maturity pass. This note holds what
sharesies owes it: the features that must not be lost, each with its witness, and
the numbers measured before anything is changed.

## Baseline

Taken on 89d0818 by `scripts/maturity/window.sh` through the gate, running
alone, on the build host (4 ARM cores, Node 24.20.0). Run the same script for
the numbers after a change. Sizes are those of the 2.0.13 release file.

| Size and start | |
| --- | --- |
| release file | 14,187,063 bytes |
| installed from it | 56,380,185 bytes, 122 packages |
| browser client bundle | 639,399 bytes, 189,358 gzipped |
| `--version` answered (median of 7) | 302 ms |
| invite printed, local testnet (median of 7) | 416 ms |

At rest, measured for 3 minutes after 60 seconds, the host process only (not
the shared app), against local relays that hold only this world's events and
keep one version of a replaceable event, as a relay does:

| Mode | CPU ms a minute | Resident MB | Relay connections | Messages a minute, out / in | kB a minute, out / in | MB a day, both |
| --- | --- | --- | --- | --- | --- | --- |
| terminal share | 50 | 89 | 0 | 0 / 0 | 0.0 / 0.0 | 0 |
| --web, no guest | 74 | 100 | 3 | 6 / 12 | 3.7 / 4.5 | 12 |
| --web, one guest | 149 | 117 | 3 | 6 / 18 | 3.7 / 8.4 | 18 |
| --pair, no guest | 105 | 99 | 6 | 123 / 210 | 39.8 / 97.3 | 197 |
| --pair, one guest | 189 | 119 | 6 | 132 / 252 | 44.6 / 128.8 | 250 |
| bot | 52 | 90 | 4 | 108 / 207 | 25.4 / 85.9 | 160 |
| store | 78 | 101 | 6 | 105 / 165 | 28.3 / 56.2 | 122 |

A paired mode used three relays, a bot four, `--web` three. Not measured: UDP to
HyperDHT and STUN, bytes on a data channel while a guest watches, real relays,
and memory over days.

## Ranked changes, before any is made

By gain over cost, as ranked on the baseline. 1 to 4 are done.

1. Privacy: a paired terminal share listens on HyperDHT, which publishes the
   sharer's address there, although a paired share admits browser guests only
   (`zellous-p3-differences.md`, 8). Not listening takes nothing away; the
   `dht` field of the pairing answer is signed content others read, so it stays
   (sent empty from 2.0.15, which its readers accept).
2. Bandwidth: a paired share, a bot and a store read their whole policy again
   every 20 seconds, which is nearly all of the table above. Less re-reading must
   not make a removal later than it is now, so it needs its own note first, and
   probably a change in `wireweave`.
3. Privacy: a paired terminal share and `--web` ask four STUN servers of three
   companies, a forwarding share asks one.
4. Bandwidth: paired modes hold two connections to each relay, one for policy and
   one for signalling.
5. Maturity: close the "Not witnessed" column below, starting with the
   forwarding flags from the command line.

## After the first changes

Taken on d73cb88 by the same script on the same host, alone. It holds the open
policy subscription (`idle-reads.md`), two STUN servers and one connection to each
relay; a paired terminal share starts no HyperDHT node since 2.0.14. "Before" is
the baseline above. One window each, so small differences in CPU and memory are
noise.

Bytes are message text; on the wire relays that compress take less
(`idle-reads.md`).

| Mode | CPU ms a minute | Resident MB | Relay connections | Messages a minute, out / in | kB a minute, out / in | MB a day |
| --- | --- | --- | --- | --- | --- | --- |
| terminal share | 50 → 48 | 89 → 89 | 0 | 0 | 0 | 0 |
| --web, no guest | 74 → 74 | 100 → 100 | 3 | 6 / 12 | 3.7 / 4.5 | 12 |
| --web, one guest | 149 → 149 | 117 → 118 | 3 | 6 / 18 | 3.7 / 8.4 | 18 |
| --pair, no guest | 105 → 88 | 99 → 100 | 6 → 3 | 123 / 210 → 105 / 183 | 39.8 / 97.3 → 29.8 / 78.9 | 197 → 157 |
| --pair, one guest | 189 → 158 | 119 → 119 | 6 → 3 | 132 / 252 → 114 / 216 | 44.6 / 128.8 → 32.3 / 101.2 | 250 → 192 |
| bot | 52 → 49 | 90 → 91 | 4 | 108 / 207 → 90 / 171 | 25.4 / 85.9 → 18.2 / 65.7 | 160 → 121 |
| store | 78 → 81 | 101 → 101 | 6 → 3 | 105 / 165 → 87 / 138 | 28.3 / 56.2 → 20.2 / 42.0 | 122 → 90 |

In three minutes a paired share with no guest sends 297 requests where it sent 324
and receives 234 events where it received 288. What is left is the paged read: about
three requests a filter on each relay every 20 seconds.

Start and size: `--version` 324 ms and the invite 450 ms (302 and 416 before; both
single windows), release file 2.0.14 14,188,221 bytes, installed 56,383,919 bytes in
122 packages, browser bundle 639,544 bytes.

A removal, by clicks on the deployed page over public relays from this host, eight
times each, the released 2.0.14 and this tree in turns: the host dropped the viewer a
median 290 ms after the click before and 270 ms after (112–399 and 157–372), the
viewer's screen closed a median 356 and 388 ms after (268–429 and 287–533). A removal
no relay pushes is still read within 20 seconds (`idle-paged`).

## The soak before 2.0.15

180 minutes under the deployed page over public relays, with the program installed
from ce54d04: 45 checks, pass. Six removals, at the start, middle and end: on the
relays 95 to 132 ms after the click, the host dropped the viewer after 121 to
371 ms, the screen closed after 352 to 472 ms. New output reached the viewer within
365 ms at every five-minute line, each relay with one connection. Two relay
connections closed by themselves or by hand (one dropped by hand at minute 90, back
in 1.3 s; one at minute 163); no relay refused or warned. Host resident memory 164
MB first, 148 MB last, 164 MB at most.

A shorter live check on ace6edf, with the pairing changes made since: 89 checks,
pass, among them a paired terminal share whose `dht` field is empty.

## Idle memory, 2.0.15 and 2.0.16

Both release files installed on the build host, hosts of both side by side, alone,
local relays, three rounds; resident memory and JavaScript heap in MB after a
forced collection, 210 s after the share was ready (medians).

| Host | Resident, 2.0.15 → 2.0.16 | Heap |
| --- | --- | --- |
| paired, no guest | 100.3 → 100.8 | 19.8 → 19.9 |
| paired, one Zellous guest | 118.5 → 122.7 | 20.2 → 20.4 |
| --web, one guest | 117.5 → 122.1 | 19.6 → 19.8 |

2.0.16 holds about 4 to 5 MB more with a guest connected, outside the JavaScript
heap and the buffers it counts (5.5 MB in both). A cache of sealing keys would be
in the heap, which differs by 0.2 MB. The 36 MB between the two soaks (164 and 200
MB at their start) did not appear here, with or without the soak's tap on a 2.0.16
host. Those were single runs, of 180 and 60 minutes, over public relays; what made
the difference is not established.

## Time to the first share

`scripts/release/first-run.mjs` types the printed install command with an empty
home and npm cache and times the invite, then a guest on a second empty one until
they see the screen, over public HyperDHT. 2.0.14 on the build host, two runs each,
2026-12-05, in seconds (a soak was running beside it):

| From | Sharer to the invite, first run | Guest to the screen, first run | Sharer, later runs | Guest, later runs |
| --- | --- | --- | --- | --- |
| the tag (`github:`) | 26.4, 29.0 | 19.8, 31.6 | 4.2, 3.0 | 3.0, 2.6 |
| the release file | 14.8, 13.7 | 45.4, 29.0 | 8.5, 10.0 | 7.1, 3.7 |

Nearly all of a first run is npm fetching. A later run from the release file takes
longer than from the tag.

On GitHub's machines (run 47467704395, `release-first-run.yml`, one run each,
Node 22), seconds:

| System | Tag: invite, screen, later invite, later screen | Release file: the same |
| --- | --- | --- |
| Ubuntu x64 | 9.8, 7.7, 3.5, 3.0 | 5.7, 4.8, 3.1, 2.3 |
| macOS arm64 | 20.7, 12.0, 4.1, 3.3 | 10.0, 8.3, 4.4, 2.9 |
| macOS x64 | 16.2, 15.1, 4.4, 3.2 | 17.0, 20.6, 9.8, 12.1 |
| Windows x64 | 21.9, 12.5, 3.9, 3.6 | 14.7, 13.7, 6.2, 5.4 |

The same run against 2.0.15 (47477760041), tag then release file, with the file
also installed once:

| System | Tag: invite, screen, later invite, later screen | Release file: the same | Installed once: install, invite, later invite |
| --- | --- | --- | --- |
| Ubuntu x64 | 10.0, 8.3, 3.7, 2.1 | 7.0, 6.5, 3.5, 2.8 | 3.4, 2.0, 2.3 |
| macOS arm64 | 16.3, 11.4, 4.5, 3.7 | 12.4, 14.7, 5.9, 5.4 | 6.1, 2.7, 2.1 |
| macOS x64 | 19.9, 17.9, 4.4, 3.6 | 22.3, 27.6, 9.0, 14.1 | 16.4, 2.7, 2.4 |
| Windows x64 | 20.4, 12.8, 4.0, 3.1 | 11.6, 10.7, 5.3, 4.1 | 7.9, 2.3, 2.0 |

### Without source maps

On hosted runners (47480845542, `release-maps-compare.yml`), the 2.0.15 file packed
again with and without its source maps, eight starts of `--version` each from a local
copy, in turns, medians in seconds:

| System | First start, with and without | Later start, with and without |
| --- | --- | --- |
| Ubuntu x64 | 3.43, 3.07 | 2.57, 2.28 |
| macOS arm64 | 6.53, 5.64 | 5.05, 4.47 |
| macOS x64 | 16.12, 14.47 | 12.21, 10.77 |
| Windows x64 | 11.78, 10.24 | 8.86, 7.83 |

10 to 14% faster everywhere, 1.8 MB less to download (14.5 to 12.7 MB), 7.7 MB less on
disk. `scripts/release/pack.mjs` now leaves the maps of the bundled packages out, from
the next release on; type files and the Android and iOS libraries stay. What goes with
them: an SDK user running Node with `--enable-source-maps` sees built file positions
inside dependencies. The same comparison on the build host was not usable: its load was
about 10 and one file's starts ranged from 9 to 35 s.

### Where npm spends it

From npm 11.19.0's own timers on the build host. Downloading the 14 MB file takes
0.2 s there and unpacking it with `tar` 0.6 s at most.

- First run from the file, 18.9 s: building the dependency tree 10.2 s (it reads
  the file to learn what is bundled, 3.9 s of it loading the bundle), unpacking 3.8 s,
  the rest outside the named timers.
- First run from the tag, 19.9 s: tree 10.6 s, fetching and unpacking 125 packages
  6.1 s.
- Later run from the file, 4.4 to 11 s: nothing is installed, but npm fetches the
  whole file again, because GitHub answers with a new signed address each time and
  the cache is kept by address, then reads it to learn its name.
- Later run from the tag, 2.6 s: npm only resolves the tag.
- Installed once with `--prefix`: 8 to 23 s to install, then `--version` in 0.5 to
  1.0 s and an invite in 1.9 and 2.5 s. The guide now says how.

Making the file smaller is possible and not done. Without source maps, type files
and the Android and iOS prebuilt libraries it is 8.4 MB packed and 31.8 MB unpacked
instead of 14.2 and 53.9, and a first start from a local copy took 5.9 and 6.4 s
against 12.0 and 22.4 s (two runs, noisy). Dropping the Android and iOS libraries
would take sharesies from anyone running it there, and dropping type files from
anyone building on the SDK in TypeScript. Source maps are 7.7 MB of the unpacked
size and nobody's function; their own effect was not measured.

## Feature manifest

A row may be added and not removed. `src/inventory.test.mjs` fails when a flag
or command of the help text has no row, a row names one the help text lacks, or a
witness does not exist. A witness is a test name up to its colon, or a file.
"Not witnessed" is what only the option parser, or nothing, covers.

| Feature | Flags and commands | Witnesses | Not witnessed |
| --- | --- | --- | --- |
| Share one app over HyperDHT, read only by default |  | `src/e2e.test.mjs`, `viewer-input`, `wire-vectors` | |
| Input guests and named invites | `--input` `--invite` `--key` `--expires` | `viewer-input`, `revoke`, `expiry`, `weak-key` | |
| A kept host key | `--identity` | `host-key`, `flag-identity` | |
| Name the app | `--app` | `unknown-flag`, `flag-app` | |
| Share a shell | `--shell` `--danger-shell` | `shell-confirm`, `cli-e2e.test.mjs` | |
| Run the app in a sandbox | `--sandbox` `--sandbox-kind` `--sandbox-image` | `sandbox`, `sandbox-withdrawn`, `sandbox-own-terminal`, `sandbox-version`, `.github/workflows/release-sandbox.yml` | |
| Clean environment and working directory | `--cwd` `--pass-env` | `env-scrub`, `jail` | |
| Host console | | `src/host-console.test.mjs`, `host-ask`, `kick` | |
| Audit log | `--audit-log` `--audit-content` | `audit`, `audit-content` | |
| Join one or several sessions | `--connect` | `cli.test.mjs`, `guest-timeout`, `atk-background-screen`, `atk-terminal-modes`, `switch-keys` | |
| Browser guests over WebRTC | `--web` `--web-base` | `rtc-auth`, `rtc-slots`, `late-screen-e2e`, `web/e2e-browser-check.mjs`, `flag-web-base` | |
| Network traversal settings | `--rtc-port-range` `--rtc-udp-mux` `--rtc-proxy` | `src/rtc-node.test.mjs`, `flag-port-range`, `flag-udp-mux`, `flag-proxy`, `proxy-ignored` | a port range or the mux through a real firewall; `--rtc-proxy` never worked and is refused |
| Passing on a guest with no direct path | `--no-carry` | `priv-carry`, `carry-exit`, `carry-seal`, `carry-lost`, `carry-alone`, `carry-invited`, `carry-off`, `flag-no-carry`, `web/e2e-browser-check.mjs` | two networks that really block each other; only a simulated block |
| Own TURN server | `--turn` `--turn-config` | `turn-sources`, `turn-relayed`, `turn-share`, `turn-cli` | a TURN server on another network |
| Doctor | `doctor` `--offline` `--relay` `--bootstrap` | `doctor-cli`, `doctor-pairing`, `doctor-turn`, `doctor-dht` | |
| Fetch the WebRTC library | `webrtc-binary` | `native-fetch`, `native-binary` | |
| Terminal share through Zellous | `--pair` | `zellous-terminal`, `term-consent`, `term-revoke`, `pair-keyboard`, `web/zellous-live-check.mjs` | |
| Forward one local web app | `--forward` `--forward-label` `--forward-full` | `fwd-webrtc`, `fwd-basic`, `fwd-scope`, `pair-keyboard-forward`, `web/forward-browser.mjs` | |
| Forwarding limits the host may widen | `--forward-sensitive` `--forward-websockets` `--forward-header` `--forward-origin` | `fwd-sensitive`, `fwd-upgrade`, `fwd-extra-header`, `fwd-policy`, `fwd-flag-sensitive`, `fwd-flags` | |
| Forwarding to an app on IPv6 | `--forward-ipv6` | `fwd-loopback`, `fwd-flags` | |
| Bot with webhooks | `bot` `--pair` `--name` `--hook` `--hmac` `--listen` `--bot-file` | `bot-pair`, `bot-token`, `bot-loopback`, `bot-hook-channel` | |
| Bot behind a proxy | `--trust-proxy-header` | `bot-proxy-off`, `bot-proxy-on` | |
| New webhook token | `bot rotate` | `bot-rotate`, `bot-shown-once` | |
| File store | `store` `--store-file` `--store-dir` | `store-live`, `store-restart`, `store-fetch`, `store-revoke` | |
| Store moderation | `store list` `store add` `store remove` `store release` `store approve` `--quarantine` `--approve-depositors` | `store-command`, `store-quarantine`, `store-approve` | |
| Run bot and store as services | `bot service` `bot system-service` `store service` `store system-service` | `service-sandbox`, `system-sandbox`, `.github/workflows/release-unit.yml`, `.github/workflows/release-guide-service.yml` | macOS and Windows have no service command |
| Help and version | `--help` `--version` | `cli.test.mjs` | |
| Install a checked release file | | `pin-contents`, `pin-run`, `.github/workflows/release-install.yml` | |

## Network destinations

Every outside host named by the shipped code or by the two libraries that choose
one. The same test fails when this list and the code differ. Relays chosen by a
Zellous pairing code, a TURN server of the owner and addresses of guests come on
top.

| Host | Used for |
| --- | --- |
| `relay.primal.net` `relay.snort.social` `relay.nostr.net` `nostr.sathoarder.com` `purplerelay.com` `x.kojira.io` | default nostr relays of `--web` and `doctor` |
| `offchain.pub` `nostr-pub.wellorder.net` `relay.nostr.band` `nostr.wine` `relay.current.fyi` `relay.0xchat.com` | relays tried when a default one fails |
| `stun.l.google.com` `stun.cloudflare.com` | STUN for `--web`, a paired terminal share, a store and the browser client (a forwarding share uses the first only) |
| `node1.hyperdht.org` `node2.hyperdht.org` `node3.hyperdht.org` | HyperDHT bootstrap, for invite shares and joining them; a paired share does not use it |
| `github.com` | fetching the pinned WebRTC library |
| `anentrypoint.github.io` | the browser client the printed link points at; the host does not contact it |
