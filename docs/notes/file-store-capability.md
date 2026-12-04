# `sharesies store`: a file store the admin runs

Status: approved 2026-12-04 with all five decisions below as recommended and three
additions: the admin is told plainly what they take on, an optional quarantine and an
optional approval of each new depositor. The host side is in `src/store/`, in 2.0.9.
Zellous has written its contract (zellous `docs/notes/file-store.md`) and not built
it, so no browser can pair with a store, deposit or fetch.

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

## What Zellous (wireweave) has to add

Zellous's contract takes these shapes and adds a server wide `cap-host:store`: a grant
counts for a channel only while its issuer holds that, `view` and `upload` there. It
decides where the two notes differ, and the host follows it once `wireweave` has it.

The shapes below are what `src/store/` reads and writes today. They are provisional:
once wireweave owns the capability type, the host takes its resolver and pairing.

1. **Grant**, signed by the paired admin: kind 30078, `d`
   `zellous-store:<server>:<store key>`, tags `s` server, `r` store key, `t`
   `zellous-store`. Content `{v:1, cap:'store', name, channels, scopes: ['read'] or
   ['read','deposit'], total, perFile, perPerson, deposit: {server, roles, users},
   since, exp, revoked}`; sizes in bytes, `perFile` at most 20 MB, `exp` at most 180
   days after `created_at`. It counts only while that admin is the owner or holds the
   admin role and the store key is not banned. A server wide permission for it, as
   `cap-host:bot` is for bots, should replace that rule.
2. **Pairing answer** to the usual code: content `{v:1, cap:'store', host, name,
   mac}`, `mac` HMAC-SHA256 under the code's nonce of
   `["zellous-store-pair",1,host,name,user,expiry]`; the six words are taken from the
   SHA-256 of the same text, as for the other kinds.
3. **File records:** `stores: [<store key>]` beside `urls`, and a record with a store
   and no https address must be listed. `readFiles` skips it today, so a file can
   only be deposited if it is also on a public server.
4. **Guest:** the room is `roomForHost(<store key>)`; guest pass and challenge answer
   as for a share, with the store key as both session and host. Messages travel as
   frame 10 in the shape of `src/forward/messages.js`, numbers chosen by the guest:
   - store: `welcome {id:0, channels, deposit, perFile}`
   - guest: `deposit {id, channel, file, sha256, size}`; store: `accept {id}` or
     `refused {id, reason}`; guest: `body {id}` with up to 16 KB each, then
     `end {id}`; store: `done {id, held}`
   - guest: `fetch {id, channel, sha256}`; store: `file {id, size}`, `body`, `end`,
     or `refused`
   - guest: `abort {id}`
5. **Panel:** which stores keep a file, held deposits shown as not yet available, and
   before a first deposit the two sentences at the top of this note.
6. **Audit:** the store publishes kind 4400 under its own key with tag `s` only,
   encrypted to the audit readers: `store-deposit` and `store-delete` with `entries`
   of hash, size and (for a deposit) depositor key; `store-refused` with a count;
   `store-started`.

Withdrawn grants, bans and removed records are read as everywhere else.

## Not witnessed

No page has deposited or fetched: the guests in the tests are Node. `src/store/e2e.test.mjs`
runs the whole program with real WebRTC over relays on this machine.

## Not included

Folders on the admin's own machine, mirroring from public servers (it would fetch
addresses members choose), previews, search, versions beyond what records say, more
than one store agreeing with another.
