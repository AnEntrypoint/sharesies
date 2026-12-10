# Reading the policy less at rest

Status: built as proposed; the counts and removal times are in `maturity-2026-12.md`. Approved on one condition: **a removal must
not become slower than it is today.**

## What a host does now

A paired share, a bot and a store probe every 20 seconds (`PROBE_MS` of
`wireweave`). For each relay, `createRelaySet` (`src/pairing/relays.js`):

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

## What is left of the paged read

Measured on 5c38f34, nothing below is built.

### Requests

A paired terminal share at rest with one guest asks six filters of each relay every
20 seconds. Against a local relay one read of them is 12 requests: three for each of
the three filters that returns something, one for each of the three that does not.
Of the 8 events it receives, 5 come in first pages and 3 are the oldest event of a
first page sent again by the second request. The third request returns nothing.

### Bytes on the wire are fewer than the tables say

`maturity-2026-12.md` counts message text. sharesies offers `permessage-deflate`
(`one-line-deflate`), and the default relays mostly take it. Eight stored events
under 1500 bytes, asked for four times on one connection, 2026-12-05, bytes read
from the socket as a share of message bytes in the later rounds:

| Relay | Compresses | A repeated read costs | Advertised `max_limit` |
| --- | --- | --- | --- |
| relay.primal.net | yes | 74% | 500 |
| relay.snort.social | no | 100% | 5000 |
| relay.nostr.net | yes | 68% | 100 |
| nostr.sathoarder.com | yes, across messages | 3% | not said |
| purplerelay.com | yes, across messages | 2% | 500 |
| x.kojira.io | yes, across messages | 3% | 500 |

The plain average of the six is 42%. It is one sample of strangers' events, taken
from one host. It says the inbound figures of a paired share on these relays are
well under half to three quarters of the tables', and that where a relay compresses
across messages, repeating an unchanged read costs next to nothing. Requests sent
by the host are small and are compressed only above 1024 bytes.

### Ways to ask less

| Way | Requests, events a relay and read | What it assumes | Worst removal |
| --- | --- | --- | --- |
| Today | 12, 8 | a relay that has nothing older than the last second returns nothing | pushed: a few hundred ms; unpushed: 20 s |
| Send the third requests of all filters as one request | 10, 8 | nothing new: an empty answer to several filters is as clear as to one | unchanged |
| Take a `#d` filter as complete when every address it can name has come back | saves 2 a filter where it applies, none here | relays keep one version of an address | unchanged |
| Take a short first page as complete on a connection that has once returned a longer one, and read in full every 5 minutes and whenever a first page holds something new | 6, 5 | a relay's cap is one count that holds for every request | **an unpushed removal dated older than a capping relay's newest events: up to 5 minutes, only on a relay that breaks the assumption** |

The first two keep today's bounds and save little: the third requests are about
300 bytes each with their answer, and the first of them saves two of twelve. The
last saves half the requests and the repeated events, by estimate from the counts
about a third of a paired share's message bytes, and it is not built: it makes one
case slower than today on a relay that misbehaves, which the condition this note
was approved under does not allow. Whether to accept that case is the decision it
needs. It would be proven with the red checks of `cap-short-pages`,
`cap-ignored-until` and one new one for a relay whose cap changes between requests.

Asking less often, `since`, and counting requests stay rejected for the reasons
above. A signed record per server naming the current policy events would let a read
be one request; it is a new kind of content, so it is Zellous's to decide.
