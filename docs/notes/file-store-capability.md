# Next host capability: a file store the admin runs (proposal for approval)

Status: **not approved, no code.** Written 2026-12-04, to match zellous
`docs/notes/shared-files.md`, which keeps bytes on public file servers, says nobody
promises to keep them, and leaves storage the admin runs to a later capability type.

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
- **Fetch:** a member with `view` in a channel whose standing record names the hash
  gets the bytes; their app checks the hash again.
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

## What Zellous (wireweave) would have to add

A capability type `store` (scopes `read` and `deposit`) with the grant template and
its budgets, a resolver for it beside `botAllows`; the host key of a store in a file
record (`stores: [<key>]`, beside `urls`); a guest that deposits and fetches; and in
the panel, which stores keep a file.

## Assets

The admin's disk, bandwidth, machine and legal position; the bytes of restricted
channels; the members' devices; the budgets other members rely on.

## Abuse cases and red checks

| # | Abuse | What stops it | Red check |
| --- | --- | --- | --- |
| S1 | A stranger or removed member fetches or deposits | guest pass, challenge, `decide` per request; dropped within 5 s of the relays having the removal | `store-pass`, `store-revoke` |
| S2 | Fetching a hash from a channel the person cannot view | the hash must be named by a standing record in a channel they view; an unknown and a forbidden hash answer alike | `store-view` |
| S3 | A record someone else published is used to deposit | record author must be the depositor | `store-author` |
| S4 | Different or longer bytes than declared | counted as they arrive, cut off at the size, kept only on a hash match | `store-hash`, `store-size` |
| S5 | Filling the disk: many files, many people, unfinished uploads | total, per file, per person and concurrent budgets reserved before the first byte; unfinished files deleted on disconnect and at start; a floor of free space; full means refuse, never evict | `store-budget`, `store-reserve`, `store-partial`, `store-floor` |
| S6 | A name or type that escapes the directory or overwrites a file | paths built from the hash alone; the directory refused if it is not the store's own; no link followed | `store-path`, `store-link` |
| S7 | Draining bandwidth by fetching again and again | per person and total bytes a minute, requests a minute, one transfer at a time per person | `store-rate` |
| S8 | Unlawful or harmful bytes stay | removal in Zellous, delete and refuse at the host, audit of who deposited what hash; nothing is opened, run, unpacked or previewed by the store | `store-remove`, `store-refused-hash` |
| S9 | Relays withhold a removal or the policy cannot be read | the host's existing quorum rule: no deposits at 60 s, nothing served at 120 s; nothing deleted on missing information | `store-health`, `store-keep` |
| S10 | A forged or replayed record or grant | signatures, newest per author, ranked blocks, as `decide` does; record's channel checked against its tag | `store-replay` |
| S11 | Secrets or file contents in logs, events or errors | audit carries hashes, sizes and keys only, encrypted to the audit readers | `store-quiet` |

Cannot be stopped: someone allowed to view keeps what they fetched; the admin can
read, change or drop anything stored (a changed byte fails the hash); hashes in
public records show that a known file was shared.

## Decisions for you (recommendation first)

1. **The file store before a folder share.**
2. **Over WebRTC, no listening port.** Alternative: an HTTPS server speaking the
   Blossom protocol, which today's upload code could use unchanged and which works
   without WebRTC, but needs a domain and TLS from the admin, puts a parser in reach
   of the whole internet, and cannot enforce `view` without a login of our own.
3. **Deposits need no question at the host:** nothing deposited is run, and the
   budgets bound it. Alternative: the admin approves each new depositor.
4. **No private channels in this version.** Alternative: the channel's members send
   the store which hashes belong to the channel, which tells it that much.
5. **7 days between the last record going and the bytes being deleted.**

## Not included

Folders on the admin's own machine, mirroring from public servers (it would fetch
addresses members choose), previews, search, versions beyond what records say, more
than one store agreeing with another.
