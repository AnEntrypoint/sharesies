# Terminal host half of P3: what was built and where it differs from the notes

Against zellous `docs/notes` at commit 9724809. Code: `src/pairing/`.

## What the notes leave open and this host fixed

Zellous has to match these, or say what it wants instead.

| Thing | Chosen here |
| --- | --- |
| Pairing code | bech32, prefix `zpair`: version byte 1, 16 byte nonce, 32 byte user key, expiry (u32 big endian, seconds), relay count (1 to 3), then length prefixed URLs |
| MAC input | `JSON.stringify(["zellous-pair",1,host,dht,session,cap,label,scopes,port or null,user,expiry])`; `mac` is its HMAC-SHA256 under the nonce, hex |
| Pair id | SHA-256 of the nonce, hex |
| Fingerprint | the first six 11 bit groups of SHA-256 of the MAC input, as BIP-39 English words |
| Pairing answer | kind 30078 by the session key, tags `d`, `r`, `p` (user), `expiration`; content `{v,host,dht,session,cap,label,scopes,port?,mac}`. No `s` tag: no server is chosen yet |
| Delegation content | the answer's `host,dht,session,cap,port` unchanged, plus `server,channel,scopes,admins,relays,label,pair,exp,revoked` |
| WebRTC | the host session key is also the signalling key; the room is `roomForHost(host)` as for invites |
| Frames | `CHALLENGE 9` host to guest `{nonce,session}`; `AUTH 5` guest to host `{delegation,answer}` within 5 s of connecting, so the guest delegation is signed before connecting; `WATCHERS 8` as in the note; `FORWARD 10` |
| Audit content | kind 4400, `{"zellous":"audit","v":1,"to":{"<reader>":"<NIP-44 ciphertext>"}}`; plaintext `{zellous,v,type,at,...}` |
| Prompt at the host | `Ctrl+]` then `y` or `n`, so typing into the app cannot answer it. Without a terminal on the host nobody is given input |

## Sandbox report

The host puts `sandbox: {active, kind, witnessed, shell, dangerConfirmed}` in
its pairing answer (outside the MAC input, covered by the event signature) and in
every `WATCHERS` frame of a terminal share. From 2.0.13 `witnessed` is true
for `bwrap` and `docker` on Linux, tried against the real tools on hosted runners
(`sandbox-witness.md`), and false elsewhere; it says nothing about the sharer's own
versions or settings. `firejail` is no longer a kind. `dangerConfirmed` means `--danger-shell`
was given and nothing contains the app. Zellous should offer shell input only
when `active` or `dangerConfirmed`, and call it unsafe while not `witnessed`.

## Where the code differs from the notes

1. **Admin kick of a grant from a higher rank.** The capabilities note says any
   admin can revoke any share, the server owner's included, and also that a block
   defeats only grants whose author does not outrank it. Both cannot hold when
   the server owner granted. Here a `zellous-revoke` event from any admin defeats
   every grant until someone of equal or higher rank lifts it.
2. **The sharer's own revocation.** Under the rank rule alone a named admin who
   outranks a non admin sharer overrides the sharer's revocation. Here nothing
   from anyone else overrides it: it is their machine.
3. **Grant resolution lives in wireweave.** `wireweave/capabilities` has
   `decide` (session through the delegation, optional `scope`), `needsPrompt`,
   `health`, `quorum`, `filters`, `auditReaders` and `delegationState`. The caller
   passes `now` in milliseconds and `verify`; the delegation is the parsed object
   of a delegation event the caller has already checked. sharesies keeps no copy.
4. **Server kick.** `decide` ignores `srvkick`. The host refuses a guest whose
   guest delegation is not newer than their server kick.
5. **Consent prompt (T6).** It shows npub, server nickname (else published
   name) and role ids. The join date was dropped: nothing signs one.
6. **Asking again (T8).** At most one open prompt, three per person per hour; a
   refusal holds until a newer grant. There is no "mute requests" at the host.
7. **Paging (P6).** Each filter is read back from the newest event until nothing
   older comes, so a relay that silently returns few events a request is still
   read to the end, at most 200 requests a filter. This costs about three
   requests a filter on every probe. A read that cannot be finished is not a good
   read. More events in one second than a relay returns at once cannot be paged
   to. A guest is asked only for their own session key events.
8. **HyperDHT guests.** The delegation carries `dht`, empty: only WebRTC guests are
   admitted in a paired share; there is no handshake over HyperDHT, and the host
   starts no HyperDHT node (`zellous-host-contract.md`).
9. **Relays.** `ws://127.0.0.1` and `ws://[::1]` are accepted besides `wss://`.
10. **Audit readers.** The built in admin role holds `view-audit`, so admins read
    the log. That follows the engine; say if it should not.

## Witnessed

`src/pairing/*.test.mjs`: vectors, the controller with a stand in relay set and
clock, pairing over a local relay, and one run with a real PTY, three local
relays and real WebRTC guests. Red checks `cap-*`, `term-*`, `pair-delegation`
and `host-ask`. Not covered: `term-impostor`, `term-escape` on the guest side,
`term-chrome`, `term-card`, `term-flood`, `cap-host`, `cap-csp`,
`cap-thirdparty` and `term-pair-stranger` belong to the Zellous UI. The deployed
Zellous page is checked by `web/zellous-live-check.mjs`, run by hand.

## An admin's "End share"

"End share" by an admin who is not the sharer publishes a block on everyone
(`zellous-revoke:<session>:*`). Seen on the live page 2026-12-04: every guest was
dropped and the share stayed live. Since the pinned `wireweave` commit
`fb3d0d9`, `delegationState` calls a share under such an unlifted block ended, so
the host ends it and the program with it (`term-admin-end`). A block on everyone by
the sharer only cuts access. 2.0.9 is the first release that does; 2.0.8 and earlier keep running.

## relay.nostrcheck.me

Its software is public (quentintaranpino/nostrcheck-server, the running version
is branch 0.7.1). It keeps one budget per client address for all connections
together: every message counts, REQ and CLOSE like EVENT, with 20 at once and 2 a
second after that (the default of `maxMessageMinute` 150; what this operator set is
not published). A message over budget gets `NOTICE rate-limited: too many
messages` and is dropped without `OK` or `CLOSED`. Read from its code, not
observed: addresses that keep overflowing are banned for 30 s, and after more than
50 infractions until the operator lifts it.

Measured 2026-12-04 with a paired host alone on its address (no browser there),
one minute each: 68 messages to that relay on 3 connections, 44 of them paging
reads and their closes, 27 in the first 5 s; 2 notices (one CLOSE and one REQ
dropped, the REQ costing a 5 s wait while pairing). The same run with the host's
messages to that relay held to 16 at once and 2 a second: 0 notices, and sharing
began after 8.3 s instead of 9.1 s, the wait moved rather than removed. Pacing is
not built. With a sharer's and a viewer's Zellous page on the same address the
live check had counted 10 and 5 notices for the two hosts: the pages spend the
same budget, and only whoever chooses the page's messages and the default relays
can change that.

What a sharer sees: nothing on screen. The share starts a few seconds late and
that relay may miss events. Of the four default policy relays, a quorum is three,
so while it refuses, the other three must all answer.

Since then a read pages over one subscription id per relay: each page replaces the
one before, and no `CLOSE` is sent between reads, so the paging closes are gone
(about 20 of those 68; counted in `cap-pager-reuse`, not measured again against
that relay). The subscription stays open at the relay and what it still pushes is
ignored. A page that gets no answer is closed and its id is not used again, so a
late answer cannot finish a later read (`cap-pager-retire`). When anything is read
has not changed.

Since 2.0.7 the default list, which comes from wireweave, has `x.kojira.io` in its
place (zellous `docs/notes/relays.md`).

## Attack pass on the host

- A guest's delegation event is added to the relay set only once that guest is
  admitted.
- An event is kept only if it matches a kind, author and tag filter of the
  subscription it arrived on. `since` and `until` are left to paging.
- One subscription answer is cut off at 5000 events and is then not a good read.
- A signature is checked once per distinct event; any changed field is checked
  again.
- A view guest sending input is refused without a new evaluation.
- wireweave capabilities now refuses a grant target whose `user` is not a
  string. Before, a named admin could crash a host with an array there. Zellous
  pins an older commit and needs d77ccee or later.
