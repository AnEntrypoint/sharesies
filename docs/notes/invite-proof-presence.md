# Invite proof in presence, with places held for it

Status: written 2026-12-05 and approved by the dispatcher. The invite form is
sharesies' own and is built, in `src/` and the `--web` page, after 2.0.16. The
form for paired shares is a proposal for Zellous and is not built until agreed.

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

## Paired, forwarding and store shares: proposal for Zellous

Their guests have no invite seed, and their guest pass is not read until the data
channel is up. Until a form is agreed the host treats them as now, with no held
places. What a guest holds already: the guest pass, a session key the user signed
for this share.

- **A. In clear.** Presence names the pass, and a signature by the pass key over
  `sharesies-presence-v1:<host>:<guest signalling key>`. The host looks up the
  user of the pass among those with access before checking any signature. Cheap,
  but it publishes which user a signalling key is, and so whose connection a
  relay sees. Today only the host learns that.
- **B. Sealed to the host** (recommended). The same two things, NIP-44 from the
  guest's signalling key to the host's, in presence. Relays learn that a claim is
  there, not whose. The host pays a key agreement per claim from a new key (5 to
  16 ms on the build host), so claims need a budget of their own, and a flood of
  false claims can use that budget up; it then delays claims, which a flood
  without claims cannot.

Either needs `wireweave` guests (terminal, forward, store) to put the claim in
presence. A role or "everyone" grant makes many users entitled; the lookup is the
policy engine's `view` or `mayDeposit`, which the host already has.

## Checks

| Check | Proves |
| --- | --- |
| `pres-proof` | A guest with a live invite connects while strangers hold every open place; one without, or with a proof for another key, host or revoked invite, does not |
| `pres-held` | At most 8 marked keys wait at once, and old guests keep all 32 places |
| `priv-relay-claim` | The relay holds the claim, and neither the invite nor what the data channel asks for |
| browser check | The built page announces itself with a proof |
| flood table (`scripts/maturity/flood.mjs`) | 10 stranger announcements a second, relay and sender in processes of their own, exclusive: a guest with a valid invite joins within 3 s |
