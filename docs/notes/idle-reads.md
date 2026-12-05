# Reading the policy less at rest

Status: built as proposed; the counts and removal times are in `maturity-2026-12.md`. Approved on one condition: **a removal must
not become slower than it is today.**

## What a host does now

A paired share, a bot and a store probe every 20 seconds (`PROBE_MS` of
`wireweave`). For each relay, `createRelaySet` (`src/zellous/relays.js`):

1. sends a new subscription with all policy filters, which answers with
   everything it holds and then stays open, so later events are pushed;
2. reads every filter again in pages until nothing older comes, usually three
   requests a filter, because a relay may silently return only a few events a
   request;
3. closes the subscription of the probe before.

So everything is downloaded about twice every 20 seconds, once by step 1 and once
by step 2. At rest a paired share moved 197 MB a day against local relays holding
only its own world (`maturity-2026-12.md`).

## What a removal depends on

| Path | Today |
| --- | --- |
| a relay pushes the new event on the open subscription | a few hundred ms on public relays (live check: host acted within 300 ms) |
| no relay pushes it | found by the next paged read, at most 20 s plus the read |
| the relays cannot be read | typing and writing stop 60 s after the last good read |

Neither bound may grow.

## Proposed: keep the open subscription

Send step 1 only when it is needed: the first probe, changed filters, a
reconnected socket, a `CLOSED` from the relay, and otherwise every 5 minutes.
Step 2 stays exactly as it is, every 20 seconds, and stays the only thing that
counts as a good read.

- Push: the same subscription, open longer. New events still arrive at once.
- Without push: the paged read still comes every 20 s, so the worst case is
  unchanged.
- A relay that drops a subscription without saying so loses push until the next
  renewal, at most 5 minutes; its removals are still read within 20 s. This is the
  one thing that gets worse, and only for such a relay.
- Health, quorum and the 60 second fall to viewing are untouched.

Expected: about one full download of two, and a request and a close, saved on
every probe. To be shown by counting, not assumed.

## Not proposed

- Reading only events newer than the last read (`since`). The time is the
  author's: a removal signed by a browser with a slow clock, or sent from its
  outbox late, would be left for a full read, which is slower than today.
- Probing less often while events are being pushed. That is the 20 s bound.
- Counting or set comparison requests (NIP-45, NIP-77): not every default relay
  answers them, and a relay that does not would need today's read anyway.

## What is needed from `wireweave`

Nothing for this step. The paged read itself could only shrink if a reader could
tell that nothing changed without reading it, for example from one signed record
per server that names the current policy events. That changes what other clients
read, so it is a question for Zellous and not part of this step.

## Abuse cases and red checks

| # | Failure | What stops it | Red check |
| --- | --- | --- | --- |
| I1 | A removal that a relay pushes arrives late | the subscription stays open across probes | `idle-push` |
| I2 | A removal no relay pushes arrives later than 20 s | the paged read is unchanged | `idle-paged` |
| I3 | A relay closes the subscription and push is lost | `CLOSED` opens it again at the next probe | `idle-closed` |
| I4 | A socket reconnects without a subscription | reconnecting sends it again | `idle-reconnect` |
| I5 | A relay forgets the subscription in silence | renewed every 5 minutes | `idle-renew` |
| I6 | Filters change (a new guest, a new channel) and the old ones stay | changed filters replace the subscription | `idle-filters` |
| I7 | A subscription that was never answered is taken for open | it is asked for again | `idle-unanswered` |

Counted before and after: requests, closes, events and bytes a minute for each
relay, by `scripts/maturity/window.sh`.
