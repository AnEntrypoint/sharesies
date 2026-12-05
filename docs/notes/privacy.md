# What others learn from a share

Host side inventory, taken on 070fa46. "Witness" is a test name; each has a red
check of the same name in `scripts/red-checks.mjs` unless the row says otherwise.
"Not tried" marks what follows from a protocol or a library and no test of ours
shows. Nothing in the option column is built. A proxy is not among today's options:
`--rtc-proxy` sent nothing to the proxy up to 2.0.14 and is now refused
(`proxy-ignored`, `flag-proxy`).

## Anyone who reads the relays

Relays are public and keep events. A paired share, `--web`, a forwarding share, a
bot and a store use them. A share over HyperDHT alone uses none.

| Learns | Mode | Witness | An option that could hide it, and its cost |
| --- | --- | --- | --- |
| Not the screen, keystrokes, the app's arguments, its directory or its environment | paired terminal | `priv-relay-private` | |
| The program's file name (`label`), or the forwarded port and its label | paired | `priv-relay-clear` (terminal); the forwarded port: not tried | A host flag giving another label. Cost: the owner's page names the share less well. No format change |
| Whether the program is contained, by what, whether it is a shell name, whether typing there was accepted without a sandbox. This tells a stranger which hosts run an open shell | paired terminal | `priv-relay-clear` | Encrypt the report to the owner. Cost: a change to what Zellous reads and checks |
| Who may watch or type: the server, channel, owner, admins and each grantee's key | paired | `priv-relay-clear` | Zellous's records; nothing the host can hide |
| A DHT public key in the pairing answer and the signed share, which a paired share never uses. Without `--identity` or `--key` it is new each run; with them it is the same every time and ties those shares together, also to invites of a HyperDHT share with that identity | paired terminal | `priv-dht-linkable` | Send the field empty, as a forwarding share already does. Cost: none found. It changes a signed content, so it waits for approval |
| The network addresses of the sharer **and of every browser guest**, local network ones included, in clear WebRTC signals tagged with the room | `--web`, paired, forward, store | `priv-relay-addresses` | (a) Encrypt signals to the peer: no function lost, a change in `wireweave` and every client. (b) Relay only through the sharer's own TURN server: hides both ends from relays and from each other, costs bandwidth and delay, and the TURN server learns the addresses. (c) Leave local addresses out: guests on the same network lose the short path |
| That a host is up, its signalling key, its room, when it joined and left or was last heard | `--web`, paired, forward, store | `rtc-auth` shows the room admits nobody by that knowledge | None while presence is how a browser finds a host |
| When someone joined, left or was refused, from the times of audit records, and that they are for the owner and named admins. Not what they say | paired, bot, store | `priv-relay-audit` (terminal; bot and store records are built the same way, not tried here) | Send records in batches at fixed times. Cost: the owner sees them later |
| Posts of a bot and file records of a store, which are public messages by design | bot, store | `bot-token-never` shows the webhook token is not among them | |
| The relay itself also sees the address, times and sizes of every connection | all of the above | not tried | A proxy for relay connections. Cost: another party learns the same, and WebRTC still goes direct |

## A guest

| Learns | Witness | An option, and its cost |
| --- | --- | --- |
| Everything on the screen from the moment of joining, and the screen kept from before | `late-screen-e2e` | None: that is the share. Clear the screen before inviting |
| The keys and access of everyone else watching, and how the program is contained | `priv-guest-sees` | Give guests a count instead of keys. Cost: nobody but the sharer knows who is there; Zellous shows the list |
| The sharer's network address, once connected directly (WebRTC candidates; the UDP stream of HyperDHT) | `priv-relay-addresses` for WebRTC; HyperDHT not tried | Relay only through the sharer's TURN server, as above |
| Whatever the program prints, which can include what the table below says it was told | `priv-program` | `--sandbox`, or share a program that prints less |
| With only the host key and no invite: that the share is up | `priv-dht-lookup`; whether the lookup or a refused connection also gives the address: not tried | A new key each run (the default without `--identity` and `--key`) |
| A forwarding guest learns the app's answers, with cookies and unlisted headers removed | `fwd-headers`, `fwd-cookies`, `fwd-response-headers` | |

## A STUN or TURN server

| Learns | Witness | An option, and its cost |
| --- | --- | --- |
| STUN (Google and Cloudflare): the address of the sharer and of a browser guest, and when | `stun-host`, `stun-web` name the two asked | No STUN (SDK `iceServers: []`). Cost: most guests behind routers cannot connect |
| TURN, only if the sharer sets one: the user name, both addresses, times and the volume, which follows screen activity and typing | `turn-relayed`, `turn-granted` | Run your own |
| It cannot read what it carries | an assertion in `turn-relayed`; no red check, since the encryption is the library's | |
| The TURN password reaches no log, relay, guest or shared program | `turn-app`, `turn-cli`, `turn-doctor-setting` | |

## Others on the way

| Who | Learns | Witness |
| --- | --- | --- |
| HyperDHT nodes | a share's public key and the address it listens from. A paired share and a forwarding share send them nothing | `pair-no-dht`; what a node stores: not tried |
| GitHub | the address of anyone who installs, or opens the browser client. An invite stays after the `#` and is not sent | not tried |

## The shared program

| Learns | Witness | An option, and its cost |
| --- | --- | --- |
| The sharer's user name, time zone, language, shell and `PATH`, which usually spells out the home directory | `priv-program` (user name and time zone), `env-scrub` | Drop or replace them. Cost: programs that need them misbehave |
| No other variable of the sharer unless named with `--pass-env` | `priv-program`, `env-scrub` | |
| Every keystroke and size of those who may type, not who they are | `viewer-input` | |
| Without `--sandbox` it runs as the sharer: it can read the audit log, the state files and with them who the guests are | not tried; `host-security.md` A11, A13 | `--sandbox` on Linux |

## Left on this machine

| What | Holds | Mode and witness |
| --- | --- | --- |
| Audit log | start and end, program file name, share keys, guest keys and invite names, roles, counts of input. No screen and no network address; keystrokes only with `--audit-content` | owner only; `priv-local-log`, `audit-content` |
| `--identity` file, `identity` beside `--key` | the root of the host keys | owner only; `host-key`, `flag-identity` |
| Bot file | the bot's key, webhook token digests, signature secrets in clear | owner only; `bot-token` |
| Store file and folder | the store's key, every deposited file as it came, its hash, size and depositor | owner only; `store-live`; modes of the folder: not tried here |
| TURN settings | user name and password in clear | refused unless owner only; `turn-file-private` |
| WebRTC library cache | a downloaded program, nothing about shares | `native-fetch` |

A paired share without `--identity` or `--key` writes the audit log and no key.
