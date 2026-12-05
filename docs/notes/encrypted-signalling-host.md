# Encrypted signalling: what the host side needs

For the design note Zellous writes (`wireweave`). Nothing here is built. What
relays learn today is in `privacy.md`; the records below were read off local
relays on 659294d, a paired terminal share with one guest allowed to type.

## What lies on the relays

| Record | Signed by | Clear fields that matter | Content bytes | Who has to read it |
| --- | --- | --- | --- | --- |
| `zellous-pair` (the answer) | host session key | `label` (program name or forwarded port label), `sandbox`, `cap`, `scopes`, `port` | 389 | the one user in the pairing code |
| `zellous-delegation` | owner | the same, with `label` and `sandbox`, plus server, channel, admins | 681 | members who see the share card; the host reads it back |
| `zellous-grant` | owner or admin | who may watch or type | 321 | the host and that person |
| `wireweave-data` (presence) | host session key, guest session key | tags `room`, `ns`; `name` is `host` or `guest` | 114 | anyone in the room |
| `wireweave-data-rtc` offer, answer | both ends | the SDP; tags `p`, `r`, and a `d` naming both keys and the kind | 576, 577 | the other end only |
| `wireweave-data-rtc` ice | both ends | every candidate address, local ones included | 200 (one candidate; more with public and relay ones) | the other end only |

## Signals

- **Seal `data`, or the whole content, to the other end** with NIP-44 between the two
  signalling keys that already exist: the host's (the session key of the
  delegation; for `--web` the key the invite names) and the guest's key for this
  share. No new key material, nothing about login.
- **The host needs from `wireweave`:** a way to hand `DataSession` a pair of
  functions, seal to a peer and open from a peer, and a way to say in presence
  that it can. The host holds its signalling secret itself. It wraps
  `_maybeConnect`, `_closePeer` and `_publishPresence` (`src/rtc-peers.js`), so
  those names have to stay or be replaced by hooks.
- **Open only what comes from a peer the host would admit.** It refuses peers by key
  before connecting; opening must come after that. Strangers can write to a room, and
  each new sender costs a key agreement: 5 to 7 ms for agreement, seal and open in
  the JavaScript of this build host (4 ARM cores). A signal that does not open must
  create no peer and count against nobody.
- **Older clients.** Accept sealed and plain for the whole window. Seal to a peer
  whose presence says it can, or that has sent a sealed signal; otherwise send plain.
  Either end may signal before it has seen the other's presence, so the second rule
  is needed. Presence is signed, so a relay cannot take the offer to seal away from
  a new session, only delay it; delay must not fall back to plain for a peer already
  seen sealing.
- **Both web clients.** The `--web` page is built from this repository (`web/`) and
  moves with the host; a cached older page must still connect during the window.
  The `--connect` command uses HyperDHT and is not concerned.
- **Size.** NIP-44 turns 600 bytes into 944, 1200 into 1796, 200 into 388: about 1.6
  times, on under 2 kB of signals a connection. A guest in a local test could type
  1.4 s after joining; the sealing cost is not visible beside that.
- **Still seen afterwards:** that two keys exchange signals, when, how many, their
  size, and the kind, unless the `d` tag stops naming it. A relay also keeps the
  address of every connection to it.

## Program name and sandbox report

- The answer has one reader, the user named in the pairing code: the host can seal
  `label` and `sandbox` to that key with its session key. The pairing MAC and the
  six words cover `label`; say whether they cover the clear value or the sealed one.
- **The host cannot learn from the code that the page can open it.** Released hosts
  refuse a code with another version byte or any extra byte, and a page that cannot
  open a sealed report would offer viewing only. Two ways: a record signed by the
  user, published with the code under the pair id, saying the page opens sealed
  answers (a relay that withholds it gets what it gets today); or a new code version
  that older hosts refuse. The first loses nothing and is what I would take.
- The delegation is Zellous's to shape. The host compares neither `label` nor
  `sandbox` in it. Every frame `WATCHERS` already carries the report over the data
  channel, so members need it in the clear only to draw the card and to decide a
  typing grant before joining. Sealing it to the admins named in the delegation, or
  leaving it out and reading it on joining, would both do for the host.
- Grants name keys by necessity of the policy engine; hiding them is a different
  piece of work.

## Checks the host side will want

- A relay that records everything holds no address of either end and no program name
  (`priv-relay-addresses` and `priv-relay-clear` turn around).
- A guest on the `wireweave` of 2.0.14 still connects and types, and so does a new
  guest to a 2.0.14 host.
- A stranger's sealed or broken signals create no peer, and a thousand of them do not
  delay an admitted guest.
- A forwarding share, a store and a bot are unchanged until named: forward and store
  signal the same way and should take the same step.
