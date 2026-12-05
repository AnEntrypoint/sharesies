# Encrypted signalling: the host side

The format is Zellous's `docs/notes/encrypted-signalling.md` and `wireweave`
(`sessionSeal`, `pairOpensFor`, pinned at 46b53fb). Built here after 2.0.15; no
release has it yet. What relays learn now is in `privacy.md`.

## What the host does

- Every WebRTC session of this program (`--web`, a paired terminal share, a
  forwarding share, a store) and the `--web` browser client seal their signals to a
  peer that says it can, and speak plain to any other, with no cutoff date. Once a
  peer has sealed, nothing plain is sent to it or taken from it.
- A box is opened only for a peer already held or one the share would connect to.
  Of senders not met before, at most 40 at once and 10 a second after that are
  opened: each costs a key agreement (about 16 ms on this build host under load,
  about 5 ms idle), and a thousand opened together held the program for 16 s. While
  strangers flood a room a new guest can be kept waiting, as with a flood of plain
  signals, which take the places for connections.
- A pairing answer is sealed (`label` and `sandbox`, to the user in the code) when
  a record by that user under the pair id says the page opens it, and is in clear
  otherwise. The six words are over the clear values. A relay that withholds the
  record gets what it got up to 2.0.15.
- The signed share and the grants are Zellous's records. The host compares neither
  `label` nor `sandbox` in the signed share, which still carries the name.

## Witnesses

On c9c36da the live check (`web/zellous-live-check.mjs`, terminal part, over
public relays with throwaway identities) passed against the deployed page: through
`web/seal-tap.mjs` the host sent a sealed pairing answer to the page's record, and
every connection signal it sent or was sent was sealed.

| What | Witness |
| --- | --- |
| No relay holds an address, a connection password or the kind of a signal between sealing ends | `priv-relay-addresses` |
| A guest that cannot seal still connects and types; its addresses and the host's lie in clear | `priv-relay-addresses-plain`, `sig-mixed` |
| A host that cannot seal and a guest that can connect | `sig-mixed` |
| Nothing of a peer the share would not connect to is opened | `sig-admitted` |
| A thousand new senders: about forty opened, nothing created, a guest still connects | `sig-strangers` |
| The answer sealed to a page that asks, in clear to one that does not or when another key says so | `sig-pair-sealed`, `sig-pair-clear` |
| A released library against a sealing session, a sealing guest against a released host, and a planted plain signal | `wireweave` `data-seal`; Zellous `seal-page` |
