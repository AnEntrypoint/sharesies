# sharesies

Realtime, peer-to-peer **shared terminal**. Run a single TUI app and let friends
watch the **same screen**, and type into it when you give them an invite that
allows it. No ports, no servers, no firewall config, no pop-up windows. Terminal
guests find the host over [HyperDHT](https://github.com/holepunchto/hyperdht) (the
holepunch project); browser guests connect over WebRTC, found through public nostr
relays.

```
# You (the host)
npx github:AnEntrypoint/sharesies#v2.0.24 htop            # guests watch
npx github:AnEntrypoint/sharesies#v2.0.24 --input htop    # also print an invite that can type
npx github:AnEntrypoint/sharesies#v2.0.24 --web htop     # also print a link a browser guest just opens

# Your friend
npx github:AnEntrypoint/sharesies#v2.0.24 --connect <invite>
```

Not a programmer? [Start here](docs/guide.md#start-here-if-you-are-not-a-programmer).
Otherwise the [quickstart](docs/guide.md#quickstart) has the three common cases:
watch, type, and a web app on your computer. The `npx github:` commands need git;
the [release file](docs/guide.md#the-release-file-the-versions-that-were-tested)
needs Node.js alone.

Friends without a terminal can join **from a browser** with `--web`, see
[Browser / GitHub Pages client](#browser--github-pages-client).

**Changed from 1.0:** guests are read-only unless given an input invite, invites
read `<seed>.<host key>` (old bare seeds no longer work), and the app starts in a
new empty directory with a scrubbed environment (`--cwd .` for the old way of
working on your files).

**Security: 2.0.0 to 2.0.12 are affected.** With `--sandbox`, firejail let a guest
who could type get out of the sandbox, and under any sandbox the shared program
could act on your own terminal ([changelog](CHANGELOG.md)). Update by running the
release you name:

```
npx github:AnEntrypoint/sharesies#v2.0.24 doctor
```

---

**New here?** Read the [user guide](docs/guide.md), and run
`npx github:AnEntrypoint/sharesies#v2.0.24 doctor` to check your machine.

To run the dependency versions the release was tested with, use the release file
(its SHA-256 and how to check it are in the [guide](docs/guide.md#the-release-file-the-versions-that-were-tested)):

```bash
npx -y https://github.com/AnEntrypoint/sharesies/releases/download/v2.0.24/sharesies-2.0.24.tgz htop
```

---

## Why sharesies

- **Realtime, not atomic.** Unlike remote-shell tools that ship command output
  after the fact, `sharesies` streams the PTY byte-for-byte in both directions,
  so server and every client see the exact same view and can type live.
- **No popups.** The shared app runs right in your current terminal.
- **One app, one session.** It runs a single named app directly (no shell
  wrapper). When the app exits, `sharesies` closes.
- **Many clients, one session.** Multiple people can connect and interact with
  the same PTY. Session lifecycle is modelled with an
  [xstate](https://stately.ai/docs/xstate) state machine, so teardown happens
  exactly once no matter how clients join/leave or the app exits.
- **Encrypted P2P.** Terminal guests use HyperDHT, which gives peer discovery,
  NAT traversal (UDP holepunching) and end-to-end Noise encryption. Browser guests
  use a WebRTC data channel, encrypted by the browser. Each invite names the host
  key and carries its own secret.

---

## Usage

Install directly from GitHub; sharesies is not published to the npm registry. Run
a release tag, as every command here does: `main` takes each commit as it is made,
before it has been checked.

### Share an app (host)

```bash
npx github:AnEntrypoint/sharesies#v2.0.24 htop                      # guests read-only
npx github:AnEntrypoint/sharesies#v2.0.24 --input --cwd . vim       # one invite can type, work in this directory
npx github:AnEntrypoint/sharesies#v2.0.24 --invite ana --invite bo:input htop   # one invite per person
npx github:AnEntrypoint/sharesies#v2.0.24 --expires 30m htop        # default 4h, at most 7d
npx github:AnEntrypoint/sharesies#v2.0.24 --key <32+ random chars> htop   # same invites every run
npx github:AnEntrypoint/sharesies#v2.0.24 --input --sandbox --shell # a shell, contained
npx github:AnEntrypoint/sharesies#v2.0.24 --input --danger-shell --shell   # a shell as you
```

| Flag | Meaning |
| --- | --- |
| `--input`, `--invite name[:input]` | who may type |
| `--expires 30m\|2h\|1d` | when sharing stops |
| `--cwd dir`, `--pass-env NAME` | what the app can see by default |
| `--audit-log file`, `--audit-content` | log of joins, leaves, input counts and refusals; typed content only on request |
| `--identity file` | keep the host key (automatic with `--key`) |
| `--sandbox`, `--sandbox-kind name`, `--sandbox-image ref` | run the app in bubblewrap or docker |
| `--danger-shell` | share a shell with input without a sandbox |
| `--no-carry` | never pass a browser guest with no direct path through another guest ([guide](docs/guide.md#when-two-computers-cannot-reach-each-other)) |
| `--turn url`, `--turn-config file` | your own TURN server for `--web` and `--pair` ([guide](docs/guide.md#your-own-turn-server)) |
| `--bootstrap host:port` | use a private DHT (host and guests) |

While sharing, press `Ctrl+]` in the host terminal: `l` list guests, `k N` kick,
`x N` revoke that guest's invite, `r N` read-only, `g N` give input, `p` panic
(drop everyone, revoke everything). Type the number and press Enter.

### Join a session (guest)

```bash
npx github:AnEntrypoint/sharesies#v2.0.24 --connect <invite>
```

A guest who joins late is shown the current screen. A read-only guest leaves with Ctrl+C. The command exits 1 with a reason if the
host never answers, the connection drops or the host ends your access.

#### Watch several sessions in one terminal

```bash
npx github:AnEntrypoint/sharesies#v2.0.24 --connect <invite-a> --connect <invite-b>
```

Press `Ctrl+]` and then:

| Key | Action |
| --- | --- |
| `1`–`9` | jump to session N |
| `n` / `p` | next / previous session |
| `q` | detach from all sessions |
| `Ctrl+]` | send a literal `Ctrl+]` to the app |

The window title shows `sharesies <current>/<total>` and flags unseen output in
background sessions. Switching replays the session's recent output (256 KiB).

### Running from a local clone

```bash
git clone --branch v2.0.24 https://github.com/AnEntrypoint/sharesies.git
cd sharesies
npm install
npm start -- htop     # equivalent to `npx github:AnEntrypoint/sharesies#v2.0.24 htop`
```

---

## What you are trusting

`npx github:` runs whatever the tag you name holds (without a tag, the unchecked
newest commit on `main`) and resolves indirect dependencies on the day you
install. For locked, hash-checked versions with no
install scripts, use the pinned install in
[docs/notes/supply-chain.md](docs/notes/supply-chain.md), which also lists every
install script and native binary.

---

## Share through Zellous

`sharesies --pair <code> <app>` takes the `zpair1...` code your own Zellous page
shows, asks you to confirm whose it is, and then lets in only people who hold a
signed grant. Such a share does not use HyperDHT. `--input` offers typing, which Zellous allows together with
`--sandbox` on Linux (bubblewrap or Docker), or with `--danger-shell` and no
sandbox, where whoever types acts as you; you still confirm each person at this
terminal with `Ctrl+]` then `y`. No invites are printed. Zellous's own half is
not released yet. Details: `docs/notes/zellous-p3-differences.md`.

## Forward a local web app

`sharesies --pair <code> --forward <port>` shares one app on `127.0.0.1` with
people your Zellous grants name, read only unless you add `--forward-full`. The
app sees them as this computer. The Zellous page that shows it is not released.
Start the app first: on Linux the share ends if another process takes the port,
which includes restarting the app. Other systems do not detect that.
Limits and threats: `docs/notes/web-forwarding-host.md`.

## Bots with incoming webhooks

```bash
npx github:AnEntrypoint/sharesies#v2.0.24 bot --pair <code> --name "Build robot"
```

A program that posts to Zellous channels when its webhook is called. See
[the guide](docs/guide.md#6-let-programs-post-to-zellous) and
[docs/notes/bot-program.md](docs/notes/bot-program.md).

## Browser / GitHub Pages client

The page is already hosted, so sharing to a browser needs no server setup — one flag on the host command, and the printed link does the rest:

```bash
npx github:AnEntrypoint/sharesies#v2.0.24 --web htop     # also reachable from a browser over WebRTC
npx github:AnEntrypoint/sharesies#v2.0.24 --web --sandbox --input bash   # browser guests, and a typing invite
npx github:AnEntrypoint/sharesies#v2.0.24 doctor         # check this computer before the first browser share
```

The host prints two invites for the same session. Send each guest only their own:

| Guest has | Send them |
| --- | --- |
| a terminal | the `Terminal guest:` command |
| only a browser | the `Browser guest:` link — they open it and install nothing |

The host prints a second invite — a link, not a command:

```
https://anentrypoint.github.io/sharesies/#<seed>.<host key>
```

Anyone who opens that link joins the **same live session** as CLI clients,
straight from the browser: no install, no extension. Under the hood the
browser client uses [wireweave](https://github.com/AnEntrypoint/wireweave)
for a peer-to-peer `RTCDataChannel`, signaled over public nostr relays, and
renders the shared PTY with [xterm.js](https://xterm.js.org). The CLI server
joins the same WebRTC room directly (via
[node-datachannel](https://github.com/murat-dogan/node-datachannel)'s native
WebRTC binding) — there is no separate relay process to keep alive, and one
seed is a single invite for both transports.

`--web` is opt-in: plain `npx github:AnEntrypoint/sharesies#v2.0.24 <app>` stays
HyperDHT-only and never loads the WebRTC binary.

> **`--web` needs a native binary** from the
> [node-datachannel](https://github.com/murat-dogan/node-datachannel) releases.
> sharesies downloads it on first use if it is missing and loads it only if it
> matches a checksum pinned in this repository. If that fails, the startup banner
> says why and the join command still works over HyperDHT.

**Privacy.** The page is public. Joining needs an invite. The WebRTC room id is
visible on public relays, so the host gives a peer nothing until it proves it
holds an invite, and the page talks only to the host key in the invite.

### Run the page yourself

The hosted page above is the default; `--web-base` points printed links at another copy instead. In a clone, one command builds the page and serves it at `http://127.0.0.1:4173/`:

```bash
npm run serve:web
```

Use it from anywhere static files are served, or pass `--host` / `--port` to `web/serve.mjs` for another address. Then share with your page:

```bash
npx github:AnEntrypoint/sharesies#v2.0.24 --web --web-base http://127.0.0.1:4173/ htop
```

On GitHub, pushing changes under `web/` (or the modules it bundles) to `main` redeploys the hosted page by itself; the workflow publishes only the built page, never the repository's check scripts. On a fork, run the **Deploy GH Pages client** workflow once — it turns Pages on for the fork and prints the address to give `--web-base`. The [guide](docs/guide.md#share-to-a-browser-the-hosted-page) walks through the guest side and what to do when a link does not connect.

### Local development

```bash
npm run dev:web    # rebuild web/bundle.js on change
npm run build:web  # one-off production build
```

### NAT traversal tuning

The CLI server is usually the peer most likely sitting behind a restrictive
NAT — a home router, carrier-grade NAT, a corporate firewall — since browser
clients' own OS network stacks tend to be more permissive. `--web` goes
beyond a plain polyfilled `RTCPeerConnection`: it constructs
[node-datachannel](https://github.com/murat-dogan/node-datachannel)'s native
peer directly, unlocking tuning the standard WebRTC API doesn't expose:

```bash
npx github:AnEntrypoint/sharesies#v2.0.24 --web --rtc-port-range 50000-51000 htop
# pin ICE to a fixed UDP range — port-forward that range on a strict NAT

npx github:AnEntrypoint/sharesies#v2.0.24 --web --rtc-udp-mux htop
# share one UDP port across every browser peer — fewer ports to open on a
# firewall when several friends join at once. Verified: this is safe across
# separate processes/machines (the real deployment shape); it specifically
# breaks same-process self-connections, which is why it's opt-in rather than
# the default — don't combine it with running two sharesies --web instances
# on the same host.

```

There is no proxy support. `--rtc-proxy` is refused: the WebRTC library sends
nothing to a proxy, and up to 2.0.14 a share given one connected directly without
saying so.

The server logs how each browser peer actually connected:

```
sharesies: browser peer a1b2c3d4e5f6 connected direct (host/prflx)
sharesies: browser peer f6e5d4c3b2a1 connected via TURN relay
```

`direct` means the punch succeeded. A TURN relay is the last resort: it is used only
after direct connections have failed for about 45 s or longer and no other guest can
pass the connection on, and only if the sharer or the guest has a TURN server. Then the
sharing terminal prints a large warning with the reason, and the browser page shows one.

A browser guest with no direct path at all is passed on, sealed end to end, by
another browser guest who reaches both (`--no-carry` turns this off;
`docs/notes/carrier.md`).

---

## How it works

```
[host keyboard] ------------+
                             +-> [one PTY running the app] --> host terminal
[guest with input] --checks-+                              --> every guest
[read-only guest]  --X
```

1. The host has its own key pair. Each invite seed derives a guest key pair.
2. Over HyperDHT, Noise authenticates both ends and the host accepts only live
   invites. A `protomux` channel carries stdin, stdout, stderr, exit, resize,
   role and notices.
3. With `--web`, the same session is reachable over a WebRTC data channel, with a
   one byte frame type (`src/rtc-protocol.js`) and an HMAC invite proof.
4. The host enforces roles, sizes, rates and expiry in `SharedSession` before
   anything reaches the PTY.

---

## Security

Read [the host threat model](docs/notes/host-security.md). In short: an invite is
a bearer secret, and a read-only guest sees everything on screen.

**Without a sandbox, an input guest acts as you on your machine.** The scrubbed
environment and empty directory are not a sandbox. `--sandbox` uses bubblewrap
or docker if one of them works, says which, and refuses to share if neither does. A shell with an input invite is refused unless `--sandbox` is active or you
type `--danger-shell`.

---

## SDK

```js
import { runServer, connectSession } from 'sharesies'

const host = await runServer({ command: 'htop', invites: ['ana', 'bo:input'] })
host.invites          // [{ name, role, invite, webUrl }]
host.clients()        // who is connected, their role and input counts
host.kick(2)
host.revoke('bo')
host.panic()
```

`runServer` also takes `input`, `key`, `identity`, `expiresMs`, `cwd`, `passEnv`,
`auditLog`, `auditContent`, `sandbox`, `sandboxImage`, `dangerShell` and `web`.

---

## CI

Pushing to `main` builds the browser client (`.github/workflows/ci.yml`); tests
run with `npm test`. Changes under `web/` or the shared `src/` browser modules
redeploy GitHub Pages (`.github/workflows/pages.yml`). Nothing is published to
npm.

---

## License

MIT
