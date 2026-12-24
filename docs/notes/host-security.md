# Host side threat model

Scope: the machine that runs `sharesies` and shares a program. Guests,
relays, DHT nodes and the shared program itself are treated as able to
misbehave. "v1.0.6" below means commit 2463795, the tree this work started
from.

## Assets

- The host user's files, secrets, shell, network position and SSH agent.
- The running program and everything it can reach.
- What is on screen, and every keystroke typed into it.
- The host's identity: a guest must reach this host and no impostor.

## Who could do what in v1.0.6

| Actor | Could do |
| --- | --- |
| Anyone given the seed | See everything, type anything, resize to any size, for as long as the host ran. |
| Anyone watching public Nostr relays, `--web` only, **without the seed** | Read the room id from the host's presence event, join the room, see everything and type. |
| Any peer in a `--web` room | Crash the host with a two byte resize frame. Send terminal output to other browser guests. Claim to be the host by naming itself `host`. |
| Any seed holder, HyperDHT | Listen on the same key pair as the host and impersonate it, because host and guests derived one key pair from the seed. |
| The shared program | Read the host's whole environment (tokens, `SSH_AUTH_SOCK`), start in the home directory. |
| The host operator | Nothing short of killing the process: no list of guests, no kick, no revoke, no expiry, no log. |

The relay case was the worst one (established from the code, not run against a
stranger's session). Any `--web` host still running 1.0.6 remains open to it
until restarted on this version. wireweave publishes the room name in a clear
`room` tag and in the content of kind 30078 presence events, and the v1.0.6
host added every peer that opened a data channel to the shared session. The
seed was never needed.

## Roles and capabilities now

| Role | See output | Type | Resize the shared terminal |
| --- | --- | --- | --- |
| host (local keyboard) | yes | yes | yes |
| input | yes | yes | yes, clamped |
| view (default) | yes | no, dropped at the host | no |

A role comes from an invite. The host holds a master secret; each invite seed
is a one way hash of it, the role and a name, so a view invite cannot be turned
into an input invite. An invite reads `<seed>.<host public key>`.

- HyperDHT: the host listens on its own identity key pair. A guest connects
  with the key pair derived from its invite seed, Noise authenticates both
  ends, and the firewall refuses any key that is not a live invite.
- WebRTC: the room is derived from the host's public key and is assumed public.
  A peer receives nothing until it sends an HMAC, keyed by an invite seed, over
  the host key and its own signalling key. The browser accepts frames only
  from the host key named in the invite.

## Abuse cases

Each row has a red check in `scripts/red-checks.mjs`: it removes the named
safeguard and requires the named test to fail.

| # | Abuse | What stops it | What is left | Red check |
| --- | --- | --- | --- | --- |
| A1 | A stranger who saw the room on a relay joins and types | No client exists until the HMAC proof matches a live invite; wrong or missing proof drops and bans that peer | Presence metadata (that a host is online, its key, its relays, guest IP addresses in ICE candidates) stays public | `rtc-auth` |
| A2 | A view guest types | `SharedSession.input` drops stdin from any client without the input role; clients also do not send it | A view guest still sees everything on screen | `viewer-input` |
| A3 | A view guest, or a flood of sizes, resizes the terminal | Only input clients may resize; sizes are clamped to 10-500 by 4-200 and rate limited | An input guest can still shrink the view for everyone within the clamp | `viewer-resize`, `resize-clamp` |
| A4 | Input flood or huge message | 8 KiB per message, token buckets for bytes and messages, disconnect after 100 refusals | HyperDHT and the data channel have already buffered a frame before it is measured. Output to a slow guest is buffered without a cap | `input-size`, `input-rate` |
| A5 | Short or malformed frame crashes the host | Frames are length checked before they are read | Parsers inside hyperdht, protomux, wireweave and node-datachannel are trusted | `short-frame` |
| A6 | Too many guests, or strangers holding every browser slot | 16 clients; 32 WebRTC peers; a peer must open its channel within 150 s (the time a late TURN fallback needs; a guest that proves a live invite is offered to another guest to pass on after 15 s) and prove an invite 5 s later, or its slot is freed; a peer that stalls waits 30 s and is banned the third time (unless its announcement proves a live invite and the share passes guests on, so that it can still get in when someone joins who reaches both) | Someone who knows the host key, which the relays show, can hold the slots with fresh keys: measured on 2.0.16, 5 announcements a second kept one of three new browser guests out for 30 s, 10 a second all three (`encrypted-signalling-host.md`). After 2.0.16 a `--web` guest whose announcement proves a live invite has 8 more places (`invite-proof-presence.md`, `pres-proof`, `priv-relay-claim`); measured at 1 to 30 a second, such guests joined in under 1.8 s; a holder of a live invite can still fill the places, and the audit names the invite. Guests of paired, forwarding and store shares, all browsers, have such places from 2.0.18 for a sealed claim of their pass, 2 for one signer (`pres-claim`, `pres-claim-store`); a flood of false claims delays them. HyperDHT guests are unaffected | `client-cap`, `rtc-slots` |
| A7 | A guest keeps access after the host wants them gone | Kick drops one connection; revoking its invite drops everyone on it and refuses it afterwards | A kicked guest who still holds the invite can come back; revoke the invite. Guests sharing one invite cannot be told apart, so give each person their own with `--invite name` | `kick`, `revoke` |
| A8 | A forgotten session stays open for days | Sharing ends after 4 h by default, 7 days at most; input is refused after the deadline even if the timer is late | A host clock that is moved backwards moves the deadline | `expiry` |
| A9 | An impostor serves a fake terminal and collects keystrokes | HyperDHT: Noise checks the host key in the invite. WebRTC: the guest connects only to, and reads only from, that key | An invite altered before it reaches the guest names the attacker's key. Send invites over a channel you trust | `host-key` |
| A10 | Another browser guest writes into my terminal | Frames from peers other than the host key are ignored | none known | `host-key` |
| A11 | The shared program reads host secrets | The child gets an allow list of variables, a fresh empty `HOME` and, unless `--cwd` is given, a fresh empty working directory | **Not a sandbox.** The program runs as the host user: absolute paths, `/proc/<host pid>/environ`, the network and the audit log are all reachable by anyone who can make it run commands | `env-scrub`, `jail` |
| A12 | A shell is shared with input by accident | Sharing a shell with any input invite is refused unless `--sandbox` is active or `--danger-shell` is given | Detection is by program name. Editors, pagers and REPLs can start shells, so an input invite to them is the same as a shell | `shell-confirm` |
| A17 | The host believes the app is contained when it is not | `--sandbox` starts a trial program in bubblewrap or docker before sharing and refuses to share if none runs it; the banner and audit log name the one used | The trial shows the sandbox starts, not that it holds on this machine; `sandbox-witness.md` says where the settings held. Strength is the tool's own | `sandbox-missing`, `sandbox-probe`, `sandbox-withdrawn`, `sandbox-own-terminal` |
| A18 | A hostile host attacks its guests: sequences that loop the terminal for ever, huge sizes, sessions in the background drawing over the one in front, terminal modes left on, fragments that never complete, malformed records | Repeat counts are cut to 500 and other parameters to 65535, the web guest clamps sizes to 500 by 200, background output waits until its session is in front, leaving a session switches terminal modes off, and no guest or host keeps fragments from the channel it never reads | The host chooses what the screen says, and receives whatever is typed into its session. Floods slow the guest that watches them | `atk-background-screen`, `atk-terminal-*`, `atk-host-*`, `atk-fragments-*` |
| A19 | The sharer's TURN password leaks into a log, a report, the screen or the shared program | It is read from a file only the sharer may read, or from the environment; an address carrying it is refused; errors never quote settings; the shared program's environment never gets it; guests are never sent it | An uncontained shared program runs as the sharer and can read the file and the host process environment. The TURN server learns addresses and volume | `turn-*` |
| A20 | A removal reaches the relays but not the host, because another read took over the listening subscription | Only the grants read owns that subscription; one-off reads such as a name lookup close their own | A relay that does not push to open subscriptions is caught only by the next read, up to 20 s later | `cap-live-lookup` |
| A13 | Nobody can say who joined or what was refused | JSON lines audit log, mode 0600: start, invites, joins, leaves with input counts, refusals, role changes, kicks, revokes, end. No terminal content unless `--audit-content` (input only) | The log is not signed, not rotated and can be changed by the host user, so by the shared program too | `audit`, `audit-content` |
| A20 | The guest that passes on another reads, changes or forges what passes, or a stranger gets itself passed on to learn a guest's address | Frames are sealed between the host and the passed guest with throwaway keys and numbered; only a guest whose announcement proves a live invite is passed on, by an admitted guest | The one passing on can stop or delay, and sees sizes and times; the two see each other's address | `priv-carry`, `carry-seal`, `carry-invited`, `carry-off` |
| A14 | A weak `--key` lets a view guest work out the input invite | `--key` must be at least 32 characters | A long but guessable key is still guessable | `weak-key` |
| A15 | A mistyped safety flag is ignored | Unknown flags are an error | none known | `unknown-flag` |
| A16 | Output attacks the terminals that show it: clipboard writes, disguised links, titles, queries whose replies are typed back | Both guest clients remove every OSC, DCS and string sequence and every query before the terminal sees it (`wireweave/terminal-filter`) | The host's own terminal gets the app's output unfiltered, except under `--sandbox`, where it is filtered the same way (`sandbox-own-terminal`). An SDK user who builds another client must filter, unless it uses `connectSession`. Screen drawing can still show misleading text | `escape-filter` |

Resource abuse, tried by `*attack.test.mjs`:

- A guest that stops reading is dropped when 16 MiB wait for it.
- A HyperDHT connection has 10 s to join and is closed after leaving.
- Rejections and Zellous denials are recorded at a bounded rate.
- Of the 16 places, view guests hold at most 12, and view invites at most 24 of
  the 32 HyperDHT connections. The rest are for named input guests, and in a
  Zellous share also for server admins and the owner.
- Not prevented: holders of a view invite can fill the 12 viewer places.

## What an input grant means

Without `--sandbox`, **an input guest acts as you, the host user, on this
machine.** Roles, limits, expiry and the audit log decide who gets input, for how
long and how it is traced. They do not limit what the shared program can do.

With `--sandbox` the program runs with no network and with only its working
directory and fresh HOME writable:

| Tool | Reads it can still make |
| --- | --- |
| bubblewrap | `/usr`, `/etc` and the system library directories, read only |
| docker | only the image and the working directory, mounted at `/work` |

A sandbox is not a guarantee against a kernel or sandbox escape. `--cwd` makes
that directory writable inside it. The build host has no working sandbox, so its
tests use stand-ins; both command lines were tried against the real tools on hosted
Ubuntu runners (`sandbox-witness.md`). firejail was withdrawn after that trial.

## Revocation timing

| Event | Effect |
| --- | --- |
| Kick, revoke, panic, role change | Immediate in the host process: the next input from that client is refused before it reaches the PTY. The transport is closed within a second. |
| Expiry | At the deadline; input is also checked against the clock on every message. |
| Host terminal closed | The host gets SIGHUP, ends sharing, stops the app and exits. |
| Host process force-killed or crashed | Every connection dies with it; guests notice by keepalive, about 5 to 15 s. A supervisor process sees the host's pipe close and kills the app's whole process session within a second, and removes a docker container. |

All revocation is local to the host process. It needs no relay. With `--key`,
invites are the same after a restart, so a revoked invite works again then;
change the key to retire it for good.

## Relay and DHT failure

- Relays down: new browser guests cannot find the host; connected data channels
  keep working; kick, revoke and expiry keep working.
- A hostile relay can withhold or replay signalling. It cannot forge it
  (signatures are checked) or pass the invite proof.
- DHT down: new CLI guests cannot connect.
- TURN relays are third party (public demo credentials from wireweave, or the
  server the sharer sets). They see
  encrypted traffic, addresses and volume.

## Host controls

In the host terminal, `Ctrl+]` then:

| Keys | Action |
| --- | --- |
| `l` | list guests |
| `k` number Enter | kick that guest |
| `x` number Enter | revoke that guest's invite |
| `r` number Enter | make that guest read-only |
| `g` number Enter | give that guest input (only if the session was started with an input invite) |
| `p` | panic: drop everyone, revoke everything, stop sharing |

Only the local keyboard reaches this menu; guest bytes go straight to the PTY.
The SDK exposes the same actions on the object `runServer` returns.

## Not covered

- Identity of people. An invite is a bearer secret. Binding a grant to a
  person's key is the Zellous work in `zellous-host-contract.md`.
- Per person consent prompts before first input.
- Output recording (there is none). The host keeps only the current screen, in
  memory, to show it to a guest who joins late: a new guest therefore sees what
  was on screen before they joined.
- A program that leaves the app's process session and loses its parent (a
  deliberate daemon) outlives the session. So does everything if the supervisor
  itself is killed along with the host. On Windows there is no supervisor.
- A compromised host machine.
