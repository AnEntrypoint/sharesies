# A guest carrying the terminal for one that cannot connect

Design only, 2026-12-08. Nothing here is built. No TURN server and nothing hosted,
so for a sharer H and a browser guest G with no direct path, the only way left is
another admitted guest C that reaches both.

## What C may and may not do

C is not trusted. It may drop or delay, and it sees how much passes and when. It
must not read, change, add, repeat or reorder anything, or pose as H or G.

## Sealing above the carrier

- G knows H's key from the invite or the delegation, not from C. H learns who G is
  from G's proof, which travels inside the seal, so C never holds it.
- For each attempt both ends make a throwaway key pair and send the public half in
  a signal already sealed between their session keys (`session-seal.js`). C can
  neither read nor replace it.
- Keys: HKDF-SHA-256 over the shared secret of the throwaway pair **and** the
  conversation key of the session keys; salt the room id; info `sharesies-carry-1`
  and the direction. One key each way. The throwaway halves are forgotten, so a
  host key kept with `--identity` and later stolen opens no recorded traffic.
- Each frame is AES-256-GCM. The nonce is a counter per direction, and the receiver
  accepts only the next number. A gap, a repeat or a frame that does not open ends
  the carried link. A new attempt has new keys, so counters never meet again.
- The frames inside are the ones of `rtc-protocol.js`, so roles, limits, revoking
  and the audit log work at H as for a direct guest. H records that G came through
  a carrier and which key carried.

## Rules

- Off unless all three agree: the sharer (`--carry`), C (a switch on its page) and
  G (told that it goes through another guest).
- **View only.** The timing of keystrokes passes through C even when their content
  does not, and gives away much of what is typed. Typing through a carrier is
  refused.
- C carries at most 2 guests, at most 200 kB/s each, and only between keys H named
  to it. A carried guest counts against H's places. C leaving ends the link.
- A `--connect` guest is not concerned: it uses HyperDHT.

## Transport and signalling

A negotiated data channel on the connections H–C and C–G that already exist. The
ask and the answer are sealed signals; zellous's voice carrier names them
`carry-ask` and `carry-open` (zellous `docs/notes/voice.md`), and the data session
should use the same words. That needs support in `wireweave`.

## Checks it needs before it ships

C reading what it forwards finds neither terminal text nor the proof; a changed,
repeated or dropped frame ends the link; C with its own throwaway key in the middle
gets nothing; a revoked guest receives nothing after the revoke; input is refused;
without all three agreements no carried link starts.

## Whether to build it

Not known: how often a guest has no direct path. The data session counts it
(`linkOutcomes()`, wireweave dbb2d71) but nothing collects the counts, by design.
The hosted share check runs sharer and guest on one machine, so it always connects;
only the other-network check (`docs/notes/guest-network.md`) or reports from people
can say. Build it when one of those shows a real pair without a path.
