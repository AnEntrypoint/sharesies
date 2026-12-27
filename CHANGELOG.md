# Changelog

## Unreleased

- New `wireweave`: direct connections first, then another guest passing the connection
  on, and a TURN server of either end only after about 45 s or more of failed direct
  attempts.
- A link that goes through TURN prints a large warning with the reason in the sharing
  terminal, and the browser page shows one.
- A guest that the sharing computer dials a second time answers on a new connection.
  Before, it could not get in after a failed first attempt from the command line, with
  a TURN server or without.
- A share gives a browser guest 150 s to connect before it frees the slot. The page and
  `check` wait that long for the connection.
- WebRTC signals are always sealed. sharesies up to 2.0.15 and pages of that age, which
  send plain ones, no longer connect.
- A computer that shares asks its router to open UDP ports where the router allows it.

## 2.0.24

- A carried guest whose output comes faster than the carrier's rate is no longer
  dropped at once. The output waits in a queue and is sent as the rate allows; only a
  backlog of more than 1 MB ends the link. On this build, a guest carried at 200 kB/s
  kept up with no lag and nothing lost; at about 1 MB/s the link ended after 7 seconds,
  with 5 MB delivered.
- `check` says how this computer's own connection to the share ended: connected, by
  which kind of candidate; no path, with the kinds at each end and no addresses; or
  given up. A report of a pair with no path now says so.
- **Security advisory [GHSA-hv2h-7qr2-q797](https://github.com/AnEntrypoint/sharesies/security/advisories/GHSA-hv2h-7qr2-q797)**
  (medium). On Windows, once the shared program had started, the person sharing could
  not use Ctrl+] (list, kick, revoke, panic) or Ctrl+C to remove a guest or end the share,
  in 2.0.0 to 2.0.22. 2.0.23 fixed it. Its notes cannot be changed, so the link is here.
- A carried guest whose channel closes while its output waits in the queue is dropped at
  once; before, frames were lost without a word.
- Measured costs of a carried guest, in `docs/notes/carrier.md`: about 76 µs to seal and
  87 µs to open a 1 KiB frame, 49 bytes of overhead per frame, 1.5 ms more median latency.

### Not in this release

- IPv6. A machine with a global IPv6 address still gathers IPv4 candidates only.
  `scripts/maturity/ipv6-probe.mjs` shows that ICE over `::1` does not complete with
  node-datachannel 0.32.3 here, though UDP over `::1` works.

### Release file

`sharesies-2.0.24.tgz`, SHA-256 `3843d23c84da8d1b7983de947c183c31d66bfdb879f511f61bab6ad2653bdf97`

## 2.0.23

- A browser guest who cannot connect to the sharing computer directly is now passed
  on, after 15 seconds, by another browser guest who reaches both. That guest cannot
  read or change anything; the two do see each other's network address. It is on by
  default for `--web` shares: untick the switch on the page, or share with
  `--no-carry`.
- With nobody there to pass it on, the page says that the two computers cannot reach
  each other, and why.
- **Windows:** the person sharing can use `Ctrl+]` (list, kick, revoke, panic) and
  `Ctrl+C` again. In every earlier version these keys went into the shared program
  instead, once it had started, so a share could only be ended from the program or by
  closing the window.
- Connections are tried at the ports a router that counts upwards will give next
  (`wireweave` 0df917d).

### Release file

`sharesies-2.0.23.tgz`, SHA-256 `cb66585d67c5cfe94944321c7e083a8131feed819714df90400dfb467ce2eabd`

## 2.0.22

- The list of who is here (`Ctrl+]` then `l`) says when each guest's access ends
  (times are UTC).
- The browser page that has found no host after 30 seconds says what to check,
  and says it differently when the host was heard but no connection came up.
- A program that dropped WebRTC guests no longer now and then stays alive after
  closing: a connection is closed only after its channels have reported closed.
- The `--connect` line a share prints, and the commands sharesies suggests when
  something fails, now name the release file, so they work on a computer without git
  (they stopped with `spawn git ENOENT`).

### Release file

`sharesies-2.0.22.tgz`, SHA-256 `086121411b8d26e9c9f7928c0c484650e9c2743e6e5a863fcf86fb907ab32885`

## 2.0.21

- A direct connection is negotiated more reliably: each signal is matched to the
  attempt it belongs to, so a late one no longer spoils the next, and the side that
  answers waits 30 s for the other to try again before closing.

### Release file

`sharesies-2.0.21.tgz`, SHA-256 `477c1ad6867a05d5860eb168a9b5ac199ac1e560b527b6a91cc921f519734ec8`

## 2.0.20

### A guest whose connection is lost no longer ends the share

Up to 2.0.19, a sharing computer that had made the WebRTC offer to a guest (half of
all browser guests, by their keys) could stop with the error `Not implemented` when
that guest's connection failed: a closed laptop, a lost network, or a guest doing it
on purpose. The shared program ended with it. This concerned `--web`, `--pair`,
`store` and forwarding shares; `--connect` guests over HyperDHT were not affected.
The share now drops the connection and dials again.

Update if you share to browsers. Advisory
[GHSA-hjjv-p6qh-x665](https://github.com/AnEntrypoint/sharesies/security/advisories/GHSA-hjjv-p6qh-x665):
the guest has to hold an invite or have been given access.

### Release file

`sharesies-2.0.20.tgz`, SHA-256 `a98b30641adede1cd71c096dda1033c1f23415d9abdd2c5471795a665e636224`

## 2.0.19

### `check`: try your own share as a guest

`npx github:AnEntrypoint/sharesies#v2.0.19 check "<invite or link>"`, run on the
computer that shares, reads what the audit log says of that share (until when it
runs, whether it has stopped, which invites can type, which sandbox, that nobody is
asked), tries the sandbox again, asks the relays whether a link can be found,
**joins as a guest** for a moment and says what that guest gets, and looks at your
network. Every line is `ok`, `warn` or `fail` with what to do; it prints neither the
invite nor your screen, types nothing and does not change the size of your terminal.
Tried on the build host with public relays and the public DHT: an invite for the
`--connect` line got in after 0.5 to 0.7 s, a browser link after 1.3 to 1.6 s with the
share announced on 6 of 6 relays, and after the share ended the check said so.

What it does not do: it runs on your computer, so it cannot show that a person
elsewhere gets in; a Zellous share has no invite to give it; it takes a place for a
moment and shows in your list of guests and your log. Not tried on Windows or macOS,
nor against a share on another computer.

### A first page of the guide for someone who is not a developer

The guide now opens with what sharing is, one command that shows your terminal to
someone in a browser for watching only, what that person can do, and a table of what
you see when something refuses. **The `npx github:` commands need git**, which the
guide did not say: without it npm stops with `spawn git ENOENT`. The release file
needs only Node.js. The `--connect` line a share prints for a friend still names the
`github:` command, so a friend without git needs the browser link.

### A share that strangers announce at no longer grows without end

A key costs a stranger nothing, and a sharing computer kept something for every key
that had ever announced itself in its room: heap after a collection went from 31 to
40 MB over 19,000 strangers. This release takes the `wireweave` that forgets what it
holds for a key after 5 minutes unheard and holds at most 1,000 keys, and never
forgets a connected peer. The same flood (18,380 strangers at 25 a second, 12 minutes)
left the heap at 31 to 33 MB. A day was not run.

### Release file

`sharesies-2.0.19.tgz`, SHA-256
`46701bc2d33c8ebf53b7d38bf6a4a4a1f53794f8a9ee63395042e43b144b7999`.

## 2.0.18

### Strangers could keep your people out of a Zellous share

Anyone who reads the public relays could announce themselves to a share again and
again with new keys, and each announcement took one of its places for connections.
2.0.17 closed this for `--web` invites only. **A share on 2.0.17 or earlier still
has no places for Zellous guests: it ignores what the current Zellous page sends.
Update the machine that shares.**

With this release, a guest of the current Zellous page puts its pass in its
announcement, sealed so that only your share can read it, and the share keeps 8
places for people who may watch (or deposit), 2 for any one person. Removing
somebody ends it. Measured on the build host with local relays, on a paired
terminal share: with 10 stranger announcements a second, a guest with access was in
after 0.8 to 1.4 seconds, five tries each; guests that did not show a pass were not
in after 30 seconds.

What this does **not** close:

- **A flood of false claims of access.** The share checks at most 20 a second,
  because each costs it computation, and someone who sends more uses them up. At 30
  a second, 3 of 5 guests with access were not in after 30 seconds, and the two
  others took 1.6 and 3.2 seconds. Sending such claims costs the sender little.
- **Someone who has access** can hold their own 2 places.
- **A cached older Zellous page** sends no claim and can still be kept out.
- It does nothing against someone who floods the relays themselves.
- Relays now see that a guest's announcement carries a claim, not whose.

Terminal shares and file stores were tried with the guests Zellous uses. A forwarded
app accepts claims the same way; no page opens a forwarded app yet.

### Release file

`sharesies-2.0.18.tgz`, SHA-256
`6d2648527638fdb91d9ed3a4426b60b0ec477b3971d74cac38867a9b4244615c`.

## 2.0.17

### Strangers could keep browser guests out of a `--web` share

Knowing a share's host key, which the public relays show, was enough to announce
oneself to it again and again with new keys. Each took one of its places for
connections. Measured on 2.0.16: 5 announcements a second kept one of three new
browser guests out for 30 seconds, 10 a second all three. It cost the sender
almost nothing and needed no invite.

With this release and the current `--web` page, a guest's page proves it holds an
invite when it announces itself, and the share keeps 8 more places for guests that
do. The page also asks the relays for the sharer's announcements only, so what
strangers leave there no longer slows its join. Measured on the build host with a
local relay: with 10 and with 30 stranger announcements a second, a guest with an
invite was in after 1.1 to 1.2 seconds, five tries each.

What this does **not** close:

- **Someone who holds a live invite, or got hold of a leaked one, can fill those 8
  places** with a little over one new key every 2 seconds. The audit log names the
  invite whose guests do not connect; revoke it.
- **Guests of Zellous shares** (paired terminal, forwarded app, file store) have no
  such places yet and can still be kept out.
- **A cached older page** connects as before and can still be kept out. A share on
  2.0.16 or earlier ignores the proof.
- It does nothing against someone who floods the relays themselves.
- Relays now see which announcements claim an invite. They cannot check the claim
  or use it to get in.

### Release file

`sharesies-2.0.17.tgz`, SHA-256
`7b0fc47a04a79b7bd972b1cd45340d2eb1dc84223cf021c441b021b39c849a43`.

## 2.0.16

### Your network addresses can now stay off the public relays

To connect a browser, both ends pass each other connection signals through public
nostr relays. Until now they lay there in clear, with your network addresses and
your viewers', local ones included. They are now encrypted between the two ends
whenever both can do it: this version of sharesies, with the current Zellous page
or the current `--web` page. When the Zellous page asks for it, the answer to a
pairing code also no longer shows your program name or whether it is contained.

What this does **not** hide:

- The share you sign in Zellous still shows the program's name (or the forwarded
  port and its label) to anyone who reads the relays.
- With a guest that cannot encrypt, such as sharesies 2.0.15 or earlier or a
  cached older page, the addresses of both ends are on the relays in clear, as
  before.
- Relays still see which keys signal each other, when, how often and how much,
  and the address of every connection to them. Your viewers still learn your
  address when they connect directly, as does a relay you reach them through.

A share now takes on at most 40 senders it has not met at once, and 10 a second
after that, because each costs it computation. Someone who keeps flooding your
share with new keys might keep a new guest waiting while that lasts.

### If you run a file store: a file sent again could be thrown away

When a file's bytes had gone missing from the store's directory, or were damaged
there, a member sending the file again was told it was done, and the store dropped
what they sent. This is so in every released version with a store, up to 2.0.15.
The store now keeps what is sent whenever it does not hold good bytes for that
file. If a file has not come back after being sent again to an older store,
upgrade and send it once more, or use `sharesies store add <file>`.

### Also

- A guest who is turned away or cut off is told what to do next.
- A bot says in its log why it refused a webhook call that had a good token, and a
  store says when it could not carry out a request.
- The release file leaves out the source maps of what it bundles: 1.8 MB less to
  download and a start about a tenth shorter.
- Release file `sharesies-2.0.16.tgz`, SHA-256
  `e9f187988044af40cb363c8a04f3e6ed5d2cef9d8813063e407fab83c7d643f8`.

## 2.0.15

### If you used `--rtc-proxy`: it never worked

`--rtc-proxy` did nothing, in every version up to and including 2.0.14. sharesies
handed the proxy to the WebRTC library, the library sent it nothing and connected
directly, and nothing told you. **If you used it to hide your network address,
your address was shown to your guests and written on the public relays anyway.**
sharesies now stops with an error when given the flag (SDK: `rtcProxy`) instead of
sharing without a proxy. There is no proxy support. If your address must stay
hidden from guests and relays, do not share with `--web`, `--pair` or `--forward`
over a direct connection.

### Also

- Up to 2.0.14, pairing with a code whose relays cannot be reached ended without a
  word and with success. It now says which relays did not answer, what to run, and fails.
- A mistyped program, a `--cwd` that is no folder, a file that cannot be read or
  written, an invite no host answers and a sandbox that does not start now say what
  happened and what to do, and a program or folder is checked before anything is
  shared or paired.
- `doctor` says why a relay does not answer or what it refused, why a sandbox does
  not start, and no longer advises a TURN server when outgoing UDP is blocked,
  where one cannot help.
- A paired terminal share no longer puts a DHT key it never used on the relays.
  With `--identity` it was the same on every run, so anyone reading the relays
  could tell two of your shares were from one machine.
- The guide opens with a quickstart, and says how to install a checked release file
  once so that later starts need no download.
- A paired share and a store hold one connection to each relay instead of two.
- Zellous now also lets people type into a program shared with `--input
  --danger-shell` and no sandbox, and warns them. Guide and help say so, and the
  question asked before pairing now says what typing there means.
- `--web`, a paired terminal share, a store, `doctor` and the browser client ask two
  STUN servers (Google and Cloudflare) in place of four from three companies.
- A paired share, a bot and a store keep their policy subscription open instead of
  asking for everything anew every 20 seconds. They still read it all in pages
  every 20 seconds, so a removal is seen no later than before.
- Release file `sharesies-2.0.15.tgz`, SHA-256
  `adbd3eaecc383a28aa2c1c19ca018e8d8788f1efc5c9ae12303277fc1819a4e1`.

## 2.0.14

- Fixed: a program that opened its next terminal as one ended could abort Node.
  The command opens one terminal, so this concerned SDK programs. The end of an
  app is now announced one turn of the event loop later.
- A paired terminal share no longer starts a HyperDHT node: browser guests are the
  only ones it admits, so it was publishing your address there for nobody. Its
  banner says so and shows no host key. For SDK users, `node` and `server` of such
  a share are `null`.
- Under `--sandbox` the banner names the version of bubblewrap or Docker, and warns
  when it is not one the settings were tried with. The audit log records it.
- Guide and help say that Zellous lets people type only into a program in
  bubblewrap or Docker on Linux.
- Release file `sharesies-2.0.14.tgz`, SHA-256
  `13dbc1831722fee822face0e492ffdd964a02e7d3e7558dabd73b91c572c7f79`.

## 2.0.13

### Security: `--sandbox` in 2.0.0 to 2.0.12

**2.0.0 to 2.0.12 are affected.** Upgrade:

```bash
npx github:AnEntrypoint/sharesies#v2.0.13 <your command>
```

or take the release file below. A `bot` or `store` service is not concerned by
`--sandbox`. Tried against the real tools for the first time:

- **firejail let a guest out.** Inside it a guest could use the docker socket (root
  on the machine if you are in the docker group), sockets in `/tmp` where `tmux` and
  ssh agents keep theirs, and other sockets of yours, and could keep the share open
  after the shell had gone. firejail was also picked by itself where bubblewrap did
  not start. It is not offered any more. If you shared input with someone you do not
  trust under firejail, treat what your account could reach as exposed.
- Under any sandbox, what the contained program printed reached your own terminal
  unfiltered, so a guest could set your clipboard or send your terminal other
  control sequences. It is now filtered as guests' copies are.
- bubblewrap and docker stopped every attempt on GitHub's Ubuntu 22.04 and a newer
  Ubuntu (`docs/notes/sandbox-witness.md`). That does not cover your machine.

### Also

- A newer `wireweave`: presence is read in the order its sender gave it, so a guest
  is no longer cut off by an old goodbye that a slow relay hands over late.
- The commands that write a service file, in the guide and printed by the program,
  write it only when the program agreed to make one.
- `sharesies-2.0.13.tgz` SHA-256
  `227cea8ab111bca507c3db8eb085102c59b24b937afd0961d62d4e3e8d0f9639`.

## 2.0.12

- `sharesies bot system-service` and `store system-service` print a systemd unit for
  the whole machine, run by an account of its own, for systems where a user's service
  cannot confine itself. `sharesies webrtc-binary` puts the pinned WebRTC library into
  a program folder installed by root.
- A shared program or store that is stopped and started again can be reached at once:
  it no longer leaves a goodbye on the relays that closed the connection of a later
  guest.
- `sharesies-2.0.12.tgz` SHA-256
  `eb4c3d4c7d77742811aff3028574851ba4b0b7e6116847ba962683c8bb89bfd4`.

## 2.0.11

- `sharesies bot service` and `sharesies store service` print a systemd user unit that
  keeps the program running with an empty home and a read only system. Started that
  way, the program stops if the system did not apply the confinement; recent Ubuntu
  releases do not by default.
- `bot` and `store` exit with status 78 when starting again cannot help, a revoked
  grant among the reasons, and 75 when the relays or the port may come back.

## 2.0.10

- The release carries `sharesies-2.0.10.tgz`, which installs every dependency at the
  tested version; the guide shows how to check it. SHA-256
  `53a82b258ba9c75cce517f1505542435369354ee77c8baad663f90a59f5bba72`.
  The `npx github:` command works as before.
- A file whose record names a store and no public address can be deposited. 2.0.9
  does not list such a record.
- `sharesies store` reads grants and pairs by `wireweave`'s file store rules: the
  admin who paired needs `cap-host:store`, and a channel is served only while they
  can view and upload there.

## 2.0.9

- Under `--pair`, "End share" by an admin who is not the sharer now ends the share
  and the program. Before, it only cut the guests off.
- `sharesies store`: a program an admin runs that keeps the bytes of files shared in
  the channels its grant names and hands them to members. Zellous cannot pair with it
  yet. See `docs/notes/file-store-capability.md`.

## 2.0.8

- `sharesies bot --trust-proxy-header <name>`: behind your own proxy, tell callers
  apart by the address it writes in that header. Off unless given.

## 2.0.7

- No public TURN server comes with it any more: those that did granted no relay
  when measured. A guest who cannot connect directly needs the host's own
  (`--turn`).
- `sharesies bot`: a program an admin runs that posts to Zellous channels its
  grant names, from incoming webhooks on this machine. See
  `docs/notes/bot-program.md`.
- Under `--pair` the host pages relay reads over one subscription per relay and
  sends about a third fewer messages. When anything is read has not changed.

## 2.0.6

- A program hosting with `--web` or `--pair` through the SDK could stay alive for
  ever after its share stopped, if it had dropped a browser peer: the WebRTC
  library lost the report that a data channel had closed. The `sharesies` command
  ends its process itself and did not hang.

## 2.0.5

2.0.4 is withdrawn. Use 2.0.5, which is 2.0.3 plus a test script change: both
changes 2.0.4 made under `--pair` are taken out again. Each traded safety or
detail for fewer messages to relays, and neither showed any fewer rate limit
notices from the relay that sends them (relay.nostrcheck.me):

- Lighter relay reads let a removal that a relay neither pushes nor lists among
  its newest events go unseen for up to 60 seconds instead of 20.
- Batched audit records could be lost from relays, up to 10 seconds of them, if
  the host was killed, and showed less in a Zellous audit log.

Nothing needs to be done in Zellous for audit batches; hosts no longer write them
once on 2.0.5.

## 2.0.4 (withdrawn)

- `--pair` hosts ask relays for much less: on a share with five filters, 2 messages to a relay per read instead of
  24, with the full history paged once a minute and after a new filter or
  connection. A removal that a relay neither pushes nor lists among its newest
  events is found within a minute instead of 20 seconds. A pairing host asks every
  10 seconds instead of every 2, and takes a pushed answer at once.
- The signed audit log under `--pair` sends records made close together as one
  event, so relays get fewer messages (11 audit events became 4 in a live terminal
  share). Typing being enabled, panic, share end and
  forwarded requests go at once; other records can wait up to 10 seconds, and are
  lost from relays (not from the local log) if the host is killed in that time.
  A Zellous that does not read batches yet shows each as one row naming the kinds
  of record.

## 2.0.3

### Security: removals under `--pair` in 2.0.1 and 2.0.2

Affected: 2.0.1 and 2.0.2. 2.0.0 has no `--pair`. Upgrade to 2.0.3.

After the host asked you about someone's request to type (or for full access to a
forwarded port), it could miss changes to the share for up to 20 seconds: looking
up that person's name replaced the subscription that listens for them. In that
time a viewer you or an admin had removed, kicked or banned could keep watching;
one who could type could keep typing into the program, which in a shell without a
sandbox is running commands as you; a person with full access to a port could
keep sending requests. Making someone read only and ending the share were delayed
the same way. The change now arrives at once.

### Also

- Install from a tag (`npx github:AnEntrypoint/sharesies#v2.0.3`): `main` takes
  every commit as it is made, before it has been checked. The commands sharesies
  prints name its own version's tag.

## 2.0.2

- Your own TURN server for `--web` and `--pair`: `~/.sharesies/turn.json`,
  `--turn-config <file>`, or `--turn <address>` with the user name and password in
  the environment. `doctor` says whether it granted a relay. The user name and
  password are not printed, recorded or given to the shared program.
- An unknown flag and a bad `--rtc-proxy` address no longer repeat what was
  typed, which could hold a password.

## 2.0.1

- npm does not verify git dependencies, so `doctor` and the tests compare the
  installed `wireweave` sources with a hash of the pinned commit.
- A user guide for sharing a terminal or a web app: `docs/guide.md`.
- `sharesies doctor` checks Node, the sandbox tools and whether each really
  isolates, HyperDHT, relays, the pairing path, direct WebRTC and TURN.
- `--web` hosts now sign in to their TURN servers: the user name and password
  were dropped on the way to the WebRTC library, so no host ever used a relay.
- The WebRTC binary `--web` downloads, or finds on disk, is loaded only if it
  matches a SHA-256 pinned in `src/native.js`. `prebuild-install` is no longer
  run by sharesies.
- Dependencies are exact versions. `hypershell` and `hypercore-id-encoding` are
  gone (18 packages fewer); the wire encodings are unchanged. What you trust
  when you run it, and a locked install: `docs/notes/supply-chain.md`.
- After `--pair` the host reads its keyboard again: before this the sharer could
  not type into the app, answer a request to type, manage guests or press
  Ctrl+C. Ctrl+C or Ctrl+D at the pairing question now ends the program.
- On Linux, the last output of an app that prints and exits at once is no longer
  sometimes lost; the host spends 0.2 s collecting it when the app ends.
- A hostile host can no longer loop or crash a guest's terminal with huge
  repeat counts or sizes, draw over the session in front from a background one,
  or leave terminal modes on. Guests and hosts keep no fragments from the
  unused WebRTC channel. Malformed Zellous records no longer throw.
- Detaching with Ctrl+] q, or interrupting the client, no longer crashes it.
- View guests take at most 12 of the 16 places; the rest are kept for input
  guests, and under Zellous also for admins and the owner.
- A Zellous share in a thread obeys what the parent channel denies. The
  terminal output filter is now `wireweave/terminal-filter`.
- Faults found by attacking both hosts are fixed. A guest that stops taking
  output is dropped once 16 MiB wait for it. HyperDHT connections that do not
  join within 10 s, or leave and linger, are closed. Forwarding limits message
  and refusal rates, empty body frames and web socket fragments, keeps one-byte
  body frames from costing memory, and replaces impossible response statuses.
  A Zellous host ignores relay events it did not ask for, survives malformed
  ones and malformed grant targets, checks each signature once, keeps nothing
  for strangers and limits how often it records refusals.
- A forwarding share ends when another process takes its port (Linux); relays
  that silently return short pages are read to the end; grant resolution comes
  from `wireweave/capabilities`.
- `--forward <port>` with `--pair`: forward one loopback web app to granted
  members over WebRTC.
- Forwarded request bodies stream with a 1 MiB window per request, 32 MiB per
  share; relay reads page past 500 events; the sandbox state is reported.
- `--pair <code>`: share a terminal under Zellous grants (pairing, signed
  delegation and grants, relay heartbeat, signed encrypted audit, per person
  input confirmation).

## 2.0.0

### Security: 1.0.6 and earlier with `--web`

With `--web`, anyone watching public Nostr relays could join a session and type
in it without the seed. The room name was published in clear in the presence
events, and the host admitted every peer that opened a data channel. With
`--shell` that is a shell as the host user. Stop every 1.0.6 `--web` host and
treat what it could reach as exposed.

Also fixed from 1.0.6: any seed holder could impersonate the host (host and
guests shared one key pair), a short resize frame could crash the host, and the
browser accepted terminal data from any peer in the room.

### Breaking

- Invites are `<seed>.<host key>`. Bare 1.0.6 seeds no longer work, and a
  1.0.6 host cannot be joined from the current web page.
- Guests are read-only unless the invite allows input (`--input`,
  `--invite name:input`).
- Sessions expire after 4 hours by default, 7 days at most.
- The app starts in a new empty directory with a new empty HOME and only a
  short list of environment variables (`--cwd`, `--pass-env`).
- `--key` needs at least 32 characters.
- Unknown flags are errors.
- A shell with an input invite is refused unless `--sandbox` is active or
  `--danger-shell` is given. There is no confirmation prompt.

### Added

- Roles, kick, revoke and panic (`Ctrl+]` in the host terminal), an audit log,
  resize clamps, rate, size and client limits.
- `--version`.
- `--sandbox` (bubblewrap, firejail or docker).
- A supervisor kills the app when the host is force-killed or crashes.
- Guest clients strip clipboard, link, title and query escape sequences.
- A guest whose connection fails, drops or is ended by the host exits 1 with a
  reason.
- Late guests are shown the current screen.
- Browser peers that do not connect and prove an invite in time lose their slot.
