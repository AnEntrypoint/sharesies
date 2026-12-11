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
- C forwards at most 200 kB/s per guest after a 4 MB burst and holds at most 4 MB
  waiting; past that it ends the link, and G tries again.
- Nothing is sent or opened for a pair that connects directly.
- A `--connect` guest uses HyperDHT and is not concerned. A guest of a paired share
  is the Zellous page, which does not pass on and is not passed on.
- When C leaves, G is dropped and starts again: directly first, then through
  another guest.

## Not shown

Two real networks that block each other: the tests and the browser check block the
path by taking the candidates out of the signals between H and G.
