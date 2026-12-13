# A guest passing on a guest that cannot connect

For a sharer H and a browser guest G with no direct path, another admitted browser
guest C that reaches both passes the frames. No TURN server and nothing hosted.
Built in 2.0.23: `src/carry.js` (both ends), `src/carry-host.js`,
`web/src/carry-guest.js`.

## When it happens

- Only after H and G have failed to connect for 15 s (`rtcConnectTimeoutMs`), only for
  that pair, and only when G's announced name proves an invite (a stranger is
  dropped as before, and is never introduced to anyone).
- C must be admitted, connected directly, have its page switch on (default on) and
  pass on fewer than 2 guests. H tries one such guest after another, 20 s each.
- The sharer turns it off with `--no-carry`.
- With no such C, H tells G why (`alone` or `no-carrier`), and the page says that
  this pair cannot connect.

## What C may and may not do

C is not trusted. It may drop or delay, and it sees how much passes and when. It
cannot read, change, add, repeat, leave out or turn round a frame, or pose as H or
G: any of those ends the carried link (`carry-seal`, `priv-carry`).

## Sealing

- For each attempt H and G make a throwaway P-256 pair. The public halves travel in
  signals sealed between their session keys (NIP-44), which C can neither read nor
  write.
- One AES-256-GCM key per direction, HKDF-SHA-256 of the shared secret; salt the
  room id; info `sharesies-carry-1`, both session keys and the direction. The nonce
  is the frame's number, which is not sent: only the next one opens.
- Inside are the frames of `rtc-protocol.js`, the invite proof among them, so roles,
  limits, kicking, revoking and the audit log work at H as for a direct guest. The
  list of who is here says through whom a guest came.
- Typing is allowed when the invite allows it. C learns the timing and size of what
  is typed, which says something about it.

## What it costs

- C and G connect to each other, so each learns the other's network address. The
  switch on the page says so.
- C forwards at most 200 kB/s per guest after a 4 MB burst. What comes faster waits in
  a queue of at most 1 MB (`queueBytes`) and is sent as the rate allows; a backlog past
  that ends the link, and G tries again. Frames still queued when the share ends are
  sent first, so the end of the share reaches G.
- Nothing is sent or opened for a pair that connects directly.
- A `--connect` guest uses HyperDHT and is not concerned. A guest of a paired share
  is the Zellous page, which does not pass on and is not passed on.
- When C leaves, G is dropped and starts again: directly first, then through
  another guest.

## What it costs, measured

`scripts/maturity/carry-cost.mjs` runs the real path in one process (H, C and two
guests, one direct and one carried, through `src/carry-fixtures.mjs`) on the build of
2.0.24:

- Cipher, per 1 KiB frame: seal about 76 µs, open about 87 µs. Each frame carries
  49 bytes more than its content (4.8 % at 1 KiB).
- Latency of one line of output, median and 95th percentile: direct 1.3 and 3.1 ms;
  carried 2.7 and 6.5 ms.
- Sustained output of 200 kB/s for 30 s (5.9 MB): the carried guest kept up, with no lag
  and nothing lost. C relayed one byte for each byte of output.
- Output of about 1 MB/s: the carried guest had 5 MB by the time its link ended, about
  7 s in. The queue and the burst are what carry it past 200 kB/s, and nothing more.
- CPU: about 360 ms of process CPU per MiB of output, for all three peers together in
  one process. That is not C's alone; the cipher's share is the figure above.

## Not shown

Two real networks that block each other: the tests and the browser check block the
path by taking the candidates out of the signals between H and G.

IPv6 is not used by the carrier or by the direct path. A machine with a global IPv6
address gathers IPv4 candidates only (node-datachannel 0.32.3 gathers IPv6 host
candidates only when bound to an IPv6 address). With `::1` bound, both ends gather a
host candidate and ICE does not complete, though UDP over `::1` works
(`scripts/maturity/ipv6-probe.mjs`). Not settled; the first step is that probe on a
machine with global IPv6.
