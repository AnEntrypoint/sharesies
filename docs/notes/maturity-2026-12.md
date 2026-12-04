# Maturity pass, the host side

The rules and areas are those of the Zellous maturity pass. This note holds what
sharesies owes it: the features that must not be lost, each with its witness, and
the numbers measured before anything is changed.

## Feature manifest

A row may be added and not removed. `src/inventory.test.mjs` fails when a flag
or command of the help text has no row, a row names one the help text lacks, or a
witness does not exist. A witness is a test name up to its colon, or a file.
"Not witnessed" is what only the option parser, or nothing, covers.

| Feature | Flags and commands | Witnesses | Not witnessed |
| --- | --- | --- | --- |
| Share one app over HyperDHT, read only by default |  | `src/e2e.test.mjs`, `viewer-input`, `wire-vectors` | |
| Input guests and named invites | `--input` `--invite` `--key` `--expires` | `viewer-input`, `revoke`, `expiry`, `weak-key` | |
| A kept host key | `--identity` | `host-key` | the file named by the flag |
| Name the app | `--app` | `unknown-flag` | the flag form of naming an app |
| Share a shell | `--shell` `--danger-shell` | `shell-confirm`, `cli-e2e.test.mjs` | |
| Run the app in a sandbox | `--sandbox` `--sandbox-kind` `--sandbox-image` | `sandbox`, `sandbox-withdrawn`, `sandbox-own-terminal`, `sandbox-version`, `.github/workflows/release-sandbox.yml` | |
| Clean environment and working directory | `--cwd` `--pass-env` | `env-scrub`, `jail` | |
| Host console | | `src/host-console.test.mjs`, `host-ask`, `kick` | |
| Audit log | `--audit-log` `--audit-content` | `audit`, `audit-content` | |
| Join one or several sessions | `--connect` | `cli.test.mjs`, `guest-timeout`, `atk-background-screen`, `atk-terminal-modes` | switching by number in a real terminal |
| Browser guests over WebRTC | `--web` `--web-base` | `rtc-auth`, `rtc-slots`, `late-screen-e2e`, `web/e2e-browser-check.mjs` | a link printed with `--web-base` |
| Network traversal settings | `--rtc-port-range` `--rtc-udp-mux` `--rtc-proxy` | `src/rtc-node.test.mjs` | traffic through a real proxy or a pinned port range |
| Own TURN server | `--turn` `--turn-config` | `turn-sources`, `turn-relayed`, `turn-share`, `turn-cli` | a TURN server on another network |
| Doctor | `doctor` `--offline` `--relay` `--bootstrap` | `doctor-cli`, `doctor-pairing`, `doctor-turn`, `doctor-dht` | |
| Fetch the WebRTC library | `webrtc-binary` | `native-fetch`, `native-binary` | |
| Terminal share through Zellous | `--pair` | `zellous-terminal`, `term-consent`, `term-revoke`, `pair-keyboard`, `web/zellous-live-check.mjs` | |
| Forward one local web app | `--forward` `--forward-label` `--forward-full` | `fwd-webrtc`, `fwd-basic`, `fwd-scope`, `pair-keyboard-forward`, `web/forward-browser.mjs` | |
| Forwarding limits the host may widen | `--forward-sensitive` `--forward-websockets` `--forward-header` `--forward-origin` | `fwd-sensitive`, `fwd-upgrade`, `fwd-extra-header`, `fwd-policy` | each flag from the command line to the share |
| Forwarding to an app on IPv6 | `--forward-ipv6` | `fwd-loopback` | a request to an app listening on `::1` |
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
| `stun.l.google.com` `stun1.l.google.com` `stun.cloudflare.com` `global.stun.twilio.com` | STUN for `--web` and a paired terminal share (a forwarding share uses the first only) |
| `node1.hyperdht.org` `node2.hyperdht.org` `node3.hyperdht.org` | HyperDHT bootstrap |
| `github.com` | fetching the pinned WebRTC library |
| `anentrypoint.github.io` | the browser client the printed link points at; the host does not contact it |
