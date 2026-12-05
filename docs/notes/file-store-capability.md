# `sharesies store`: a file store the admin runs

Status: approved 2026-12-04 with all five decisions below as recommended and three
additions: the admin is told plainly what they take on, an optional quarantine and an
optional approval of each new depositor. The host side is in `src/store/`, in 2.0.9.
Zellous has written its contract (zellous `docs/notes/file-store.md`) and `wireweave`
has its rules and guest; no page of Zellous can pair with a store yet.

The admin who runs a store keeps what members deposit on their own computer and
answers for it. A member who connects over WebRTC shows that computer their network
address, and the admin can see who deposited what.

Matches zellous `docs/notes/shared-files.md`, which keeps bytes on public file
servers, says nobody promises to keep them, and leaves storage the admin runs to a
later capability type.

## Recommendation

`sharesies store`: a program an admin runs that keeps the bytes of files shared in
the channels its grant names, and hands them to members over the same peer
connections terminals use. It adds the one thing the shared files design cannot
give: a copy someone has promised to keep, that the admin can delete for real.

Weighed against a read only folder share, which is not written up:

| | File store | Read only folder share |
| --- | --- | --- |
| New for a server | files stay available; removal really deletes the kept copy | browsing a directory, much of which forwarding a static server already does |
| Worst mistake | others fill the disk or leave unlawful bytes on it | the sharer's own secrets are read (a link, a dot file, a wrong folder) |
| What the host reads from its own machine | only what it was given, under names it chose | whatever is, or later appears, in the folder |
| Fits shared files | same record, same hash, same reading rule | a second kind of file list |

## What it does

- Pairing as for the bot: its own key made on the host, a question at the host, six
  words, then a grant the admin signs. No listening port, no outbound request except
  to relays and WebRTC peers.
- The grant names channels, a total budget, a largest file, a budget per person, who
  may deposit, and an end (default 30 days, at most 180, no automatic renewal).
- **Deposit:** a member sends bytes for a file record **they** published in a granted
  channel. The store takes them only if the record passes the shared files reading
  rule now, the size matches, and the budgets allow; it keeps them only if their
  SHA-256 is the record's.
- **Fetch:** a member with `view` in a channel gets the bytes if a standing record
  there names the hash **and its author sent those bytes to the store under that
  record**. A file the admin added at the host is served under records of the owner or
  an admin. Their app checks the hash again.
- **Removal:** when no standing record names a hash, its bytes are deleted after 7
  days (a removal can be undone until then); the admin can delete at once, and
  refuse a hash for good, at the host (`sharesies store remove <hash>`).
- A deposit budget of nothing makes it read only: it serves what it already holds
  and what the admin adds at the host (`sharesies store add <file>`).
- On disk: one directory made by the store, mode 0700, files named by their hash.
  No name, folder or type from the network ever becomes part of a path.
- A file whose bytes are gone from that directory, or changed there, is repaired and
  not refused: its entry stays, with its records and who is charged for it, and the
  next deposit of those bytes, or `store add`, writes them. A deposit is answered
  done only when the store holds the bytes under their hash. Until then a missing
  file answers `not available`; a changed one of the same size is sent as it is, and
  the member's app refuses it by its hash. Up to 2.0.15 such a deposit was answered
  done and the bytes were dropped. Witnesses `store-blob-lost`, `store-blob-damaged`.

**Not private channels in this version.** Their records are sealed, so a store
without the channel key cannot tell who may have which bytes; it refuses them, as
the bot does. In ordinary and restricted channels the record is public; the bytes
need not be, if the member uploads them to the store only. That makes a restricted
channel's files readable by its viewers only, which public file servers cannot do.

**Limits said plainly:** it works while the admin's computer runs, and only for
members who can reach it over WebRTC (no TURN server comes with sharesies). The
admin's machine sees every byte and who fetched it.

## Corrected while building

The proposal let any standing record that names a hash open it. Records of restricted
channels are public, so anyone allowed to upload anywhere could have copied the hash
into a record of their own and fetched the bytes. Naming a hash now opens nothing:
the author of a record must send the bytes under it, also when the store already
holds them. A second copy takes no more room. Zellous must therefore deposit whenever
a person shares a file again.

## At the host

```
sharesies store --pair <code> --name <name>
sharesies store
sharesies store list | add <file> | remove <hash> | release <hash> | approve <npub>
```

`--quarantine on` holds new deposits unserved until `store release <hash>`.
`--approve-depositors on` refuses a new depositor until `store approve <npub>`;
`store list` shows who waits. Both are off unless given and are remembered.
`remove` deletes at once and refuses those bytes from then on; `add` lifts that
refusal. `--store-dir` is chosen at pairing, `--store-file` holds the key (0600).

Limits not in the grant: 30 requests a minute and 100 MB a minute for a person,
500 MB a minute in all, one download for a person, four uploads at once, an upload
silent for 60 s dropped, 1 GB of disk left free.

## What comes from `wireweave`

Zellous's contract (zellous `docs/notes/file-store.md`) decides. The host takes from
`wireweave` the grant rules (`policy.storeGrant`, `storeMayServe`, `storeMayTake`),
the pairing answer and its six words (`storePairing`), the name rule, the reading rule
for file records, and in its tests the guest (`createStoreGuest`). A grant counts for
a channel only while the admin who paired holds `cap-host:store`, `view` and
`upload` there.

The host's own: budgets while a store runs, health, quarantine, approval, removal and
deletion, the rule that a record opens bytes only if its author sent them, and the
refusal of every channel with a 32 hex id. Private channels have such ids;
`wireweave`'s store rules look for a `pv-` prefix instead, which none has.

`src/store/pair.js` `storeAnswer` and `src/store/grant.js` `readStoreGrant` are
imported by zellous `scripts/ship/store-vectors.mjs`; `storeAnswer` returns a promise.

## Not witnessed

No page has deposited or fetched. `src/store/e2e.test.mjs` runs the whole program
against `wireweave`'s guest in Node, with real WebRTC over relays on this machine.

## Not included

Folders on the admin's own machine, mirroring from public servers (it would fetch
addresses members choose), previews, search, versions beyond what records say, more
than one store agreeing with another.
