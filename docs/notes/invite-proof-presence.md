# Invite proof in presence, with places held for it

Status: written 2026-12-05 and approved by the dispatcher. The invite form is
sharesies' own, in 2.0.17 and the `--web` page. The form for paired, forwarding
and store shares was agreed with Zellous the same day, in 2.0.18.

## The problem

Anyone who reads the relays knows a share's room. A presence announcement from a
fresh key takes one of the 32 connection places for up to 15 s, so 5 a second
kept one of three new browser guests out for 30 s and 10 a second all three
(`encrypted-signalling-host.md`).

## The form, invite shares (`--web`)

A browser guest announces itself with the presence `name`

```
guest v1.<64 hex>
```

the HMAC-SHA256, under the invite seed as the AUTH frame uses it, of
`sharesies-presence-v1:<host signalling key>:<guest signalling key>`.

- **No new key and nothing kept.** The page has the seed from its link and makes
  the signalling key it already makes for each visit; the proof is computed from
  the two.
- It is not the AUTH proof (another label), so what a relay holds cannot be sent
  as AUTH. It names the guest's key, and presence is signed by that key, so it
  cannot be moved to another.
- It goes in `name` because the pinned `wireweave` carries that field and nothing
  else of ours; nobody reads the name. A field of its own would need a library
  change and says the same.

## What the host does

- It reads the name before `wireweave` acts on the presence and compares it with
  the proof of every invite still live. A match marks that key.
- Everyone is taken while fewer than 32 places are used, as now. A marked key is
  also taken while fewer than 8 marked keys are waiting to be let in, whatever is
  used. Revoking the invite ends the mark.
- A marked key that does not connect in time is audited with the invite's name,
  so a flood made with an invite shows whose it is.
- Nothing else changes: the data channel still asks for the AUTH proof, and a
  mark lets nobody watch or type.

## The guest reads only the host

Found while building: every announcement a stranger leaves on a relay is also sent
to a guest that joins, which asked for the whole room's. On the build host a join
took longer by about 5 ms for each stored one, 3.3 s after 20 s of 10 a second and
over 12 s after 3 minutes, places or no places. The `--web` page now asks relays
for the host's announcements only (`connectToHostOnly`), which is all it acts on.
Guests of paired, forwarding and store shares are `wireweave`'s and still read
everyone's.

## Measured

`scripts/maturity/flood.mjs` on 3e0f391, the build host, alone, relay and sender in
processes of their own; five guests with a proof and five without at each rate, in
turns, 30 s each to be let in. Join times in seconds; "out" was not let in.

| Flood | Sharing process, one core | With a proof | Without |
| --- | --- | --- | --- |
| none | 0% | 1.1 to 1.3 | 1.1 to 1.1 |
| junk sealed signals, 50 a second | 18% | 1.1 to 1.3 | 1.1 to 1.2 |
| junk sealed signals, 100 a second | 30% | 1.3 to 1.8 | 1.3 to 1.6 |
| stranger announcements, 1 a second | 2% | 1.1 to 1.2 | 0.1 to 1.1 |
| 5 a second | 5% | 0.2 to 1.2 | 0.2 to 1.2, one out |
| 10 a second | 4% | 1.1 to 1.1 | two in 1.1 to 1.2, three in 12.2 |
| 30 a second | 14% | 1.1 to 1.2 | all out |

The strangers of this flood send wrong proofs. A flood by a holder of a live
invite is not in the table.

## What a stranger can still do

| Who | What | Effect |
| --- | --- | --- |
| No invite | Fill the 32 places with fresh keys | Guests without a proof wait, as now. Guests with one are taken |
| No invite | Send proofs that are wrong | Counted as without. Each costs the host one HMAC per live invite, beside the signature check every announcement already costs |
| No invite | Send again a guest's announcement kept by a relay | That guest's own key takes a place if it holds none; three stalls ban the key |
| Holds a live invite (or it leaked) | Fill the 8 held places with fresh keys, a little over one every 2 s | Guests of every invite wait again. The audit log names the invite; revoke it |
| Anyone | Fill the relays, or make the host verify signatures without end | Not touched by this |
| Anyone | Grow the list of names `wireweave` keeps for a room | Not touched; not measured |

## Cost

| | |
| --- | --- |
| Guest, per join | one HMAC; about 70 bytes more in each announcement, which repeats every 30 s |
| Host, per announcement with a proof | one HMAC per live invite |
| Host, at most | 8 more connections waiting, each for at most 15 s |
| Relays learn | which announcements claim an invite. They already see who announces in the room; they cannot check or reuse a proof |

## Old guests and old hosts

A guest without a proof (a cached page) has exactly the 32 places and the odds it
has now. A host up to 2.0.16 ignores the name, so a new page changes nothing
there. `--connect` guests use HyperDHT and are not concerned.

## Paired, forwarding and store shares: the sealed claim (B)

Agreed with Zellous 2026-12-05, in 2.0.18 (their
`docs/notes/presence-claim.md`, `wireweave` `src/presence-claim.js`): presence
carries `claim`, the guest pass sealed with NIP-44 from the guest's signalling key
to the host. No second signature: the presence is signed by the key the pass names.

- The host opens a claim only once the 32 open places are used and only for a key
  that holds none, at most 20 a second after a burst of 40.
- A key is marked when the pass is whole, and holds a place only while its signer
  may view or deposit by the same rules as at the data channel, is not removed at
  the host and the host reads the relays. Ending access ends the mark.
- 8 marked keys wait at once, 2 of one signer. A key that does not connect is
  audited with its signer.
- A flood of false claims uses up the openings and delays real ones. Somebody with
  access can hold their 2 places. Relays learn that a key claims a pass, not whose
  (`priv-relay-pass`).

Checks: `pres-claim`, `pres-claim-held`, `priv-relay-pass` (a paired share and the
`wireweave` guest), `pres-claim-store`.

Measured on 8400b06, the build host, alone, with `scripts/maturity/flood.mjs`: a
paired share, the `wireweave` terminal guest with a claim and a guest without, five
each in turns, 30 s each; join times in seconds.

| Flood | With a claim | Without |
| --- | --- | --- |
| stranger announcements, 10 a second | 0.8 to 1.4 | all out |
| false claims, 10 a second | 0.5 to 1.4 | two out, three in 6 to 13 |
| false claims, 30 a second (over the 20 opened) | two in 1.6 and 3.2, **three out** | one in 24, four out |

In the same window `--web` guests with a proof, at 10 a second, joined in 0.2 to
1.2 s. A run beside other work, not counted, had one join with a claim at 4.7 s.

Zellous ran their own page guest against 0f59e4d with 10 stranger announcements a
second: in after 0.9, 1.4 and 1.5 s, and without its claim not after 60 s. They
also saw a 2.0.17 host still checking 1,800 announcements put on the relays at once
8 s earlier (join 3.9 to 5.8 s, 1.3 s after 30 s); 0f59e4d took 1.2 s after 8 s.

## An hour under a standing flood

The released 2.0.18 file, sharing a paired terminal on the build host, alone, with a
stranger announcing 5 times a second for the whole hour (`scripts/maturity/flood-hour.mjs`).
At each mark one guest without a claim joins and is removed if it got in, then a
`wireweave` terminal guest with a claim joins and is removed.

| Minute | Strangers announced by the end of the row | Join with a claim, ms | Screen shows output, ms | Join without a claim, ms | Host dropped the removed guest, ms | Guest screen closed, ms | Host resident MB | Host CPU, % of a core |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 330 | 1744 | 1798 | 5018 | 347 | 196 | 204 | 5 |
| 10 | 3080 | 1372 | 1382 | 10679 | 136 | 125 | 179 | 3 |
| 20 | 6070 | 1552 | 1562 | 9124 | 224 | 209 | 214 | 3 |
| 30 | 9200 | 1729 | 1739 | out | 153 | 123 | 158 | 3 |
| 40 | 12050 | 1735 | 1745 | 6452 | 277 | 245 | 187 | 3 |
| 50 | 15080 | 1876 | 1887 | 10512 | 187 | 170 | 221 | 3 |
| 60 | 18090 | 1644 | 1666 | 11007 | 119 | 105 | 280 | 3 |

Every guest with a claim was in within 1.9 s. Without a claim a guest took 5 to 11 s,
and one was still out after 30 s. Resident memory is one sample a mark and moves both
ways; the highest was the last, which this run cannot explain.

## What a host keeps for each stranger

Read 2026-12-05 on the released 2.0.18 file, beside other work, not a timing
measurement: the same harness, a paired share, 18,950 stranger announcements at 25 a
second over 13 minutes, the same 7 marks with the same two guests each, the heap read
after a forced collection.

| Minute | Strangers announced by the end of the row | Join with a claim, ms | Screen shows output, ms | Join without a claim, ms | Host dropped the removed guest, ms | Guest screen closed, ms | Host resident MB | Host heap after a collection MB | Host CPU, % of a core |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 2300 | 1482 | 1529 | out | 535 | 335 | 207 | 31 | 9 |
| 2 | 3860 | 1564 | 1579 | out | 322 | 250 | 207 | 32 | 9 |
| 4 | 7330 | 1505 | 1519 | out | 249 | 210 | 211 | 35 | 9 |
| 6 | 9820 | 1366 | 1366 | out | 170 | 113 | 265 | 37 | 9 |
| 8 | 13070 | 1469 | 1480 | out | 262 | 199 | 161 | 38 | 8 |
| 10 | 15960 | 1528 | 1552 | out | 193 | 162 | 186 | 37 | 9 |
| 12 | 18950 | 1539 | 1550 | out | 253 | 222 | 190 | 40 | 9 |

Heap after a collection went from 31 to 40 MB, about half a kilobyte a stranger if the
growth is all theirs; there was no run without strangers to subtract. Resident memory
did not follow a trend. In the pinned `wireweave`, `DataSession` adds to `participants`,
`presenceSeen` and, for a presence that says it seals, `sealers` for every key that
announces, and drops them only when the session ends or the key says it leaves
(`participants` alone). Nothing bounds them. If the rate held, 5 strangers a second for
a day would be about 240 MB; that is arithmetic, not a measurement.

With `wireweave` 0d1d97c, which forgets what it holds for a key after 5 minutes
unheard (a connected peer is never forgotten) and holds at most 1,000 keys, the same
harness on the installed `dd3f29e`, 2026-12-06, beside other work, 18,380
strangers at 25 a second over 12 minutes, the same 7 marks:

| Minute | Strangers | Join with a claim, ms | Host heap after a collection, MB | Host resident, MB |
| --- | --- | --- | --- | --- |
| 1 | 2300 | 1552 | 31 | 205 |
| 2 | 3800 | 1516 | 32 | 205 |
| 4 | 6950 | 1515 | 33 | 212 |
| 6 | 9930 | 1515 | 32 | 260 |
| 8 | 12860 | 1568 | 31 | 158 |
| 10 | 16270 | 2202 | 32 | 183 |
| 12 | 18380 | 1408 | 33 | 185 |

Heap stayed at 31 to 33 MB where it had gone from 31 to 40. The window is 12 minutes,
so the 5 minute expiry was crossed twice; a day was not run.

## Checks

| Check | Proves |
| --- | --- |
| `pres-proof` | A guest with a live invite connects while strangers hold every open place; one without, or with a proof for another key, host or revoked invite, does not |
| `pres-held` | At most 8 marked keys wait at once, and old guests keep all 32 places |
| `priv-relay-claim` | The relay holds the claim, and neither the invite nor what the data channel asks for |
| browser check | The built page announces itself with a proof |
| flood table (`scripts/maturity/flood.mjs`) | 10 stranger announcements a second, relay and sender in processes of their own, exclusive: a guest with a valid invite joins within 3 s |
