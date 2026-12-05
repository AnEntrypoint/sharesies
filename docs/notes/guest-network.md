# A guest on another network

2026-12-05, the 2.0.16 release file, by hand with
`release-guest-network.yml` and `scripts/release/guest-network.mjs`: a read only
share of a counter with a throwaway key, identity and invite, passed to the runner
as masked inputs; neither log holds them or a network address. The browser guest is
a headless Chrome on the deployed `--web` page, the terminal guest
`--connect` over HyperDHT. No TURN server was configured anywhere.

NAT was asked of two STUN servers (Google, Cloudflare) from one socket. All three
machines are behind NAT and were given the same outside address and port by both
(the mapping does not depend on the destination). The build host kept its port;
neither runner did.

| Sharer | Guest | Browser guest, 3 tries, to the screen | Path | Terminal guest, 3 tries | Run |
| --- | --- | --- | --- | --- | --- |
| build host | hosted Ubuntu runner | 3 of 3: 3.7, 2.6, 2.6 s | direct, srflx/srflx | 3 of 3: 2.1, 2.3, 2.2 s | 47497308535 |
| hosted Ubuntu runner | another hosted runner | 3 of 3: 2.9, 1.4, 2.0 s | direct, srflx/srflx | 3 of 3: 1.6, 1.6, 1.6 s | 47497312401 |

**What it shows.** Between these networks a browser and a terminal guest connect
directly, through the addresses STUN reports, and a TURN server was not needed.

**What it does not show.** Both ends are in data centres with the friendlier kind of
NAT. A home router or a mobile carrier that maps differently for each destination,
two such ends, or a network that blocks outgoing UDP were not tried; there a direct
WebRTC connection can fail and only a relay helps. How these NATs filter incoming
packets was not asked. One run of each, view only.
