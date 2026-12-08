# `node-datachannel` `cleanup()` after TURN use

Measured 2026-12-04, `node-datachannel` 0.32.3, Node 24.20.0, Linux arm64.
Not reported upstream.

The sequence, in one `node --test` process: a peer with
`iceTransportPolicy: 'relay'` and a second peer exchange one message through a
TURN server that runs in the same process; the server is closed; one second later
`cleanup()` is called with both peers still open.

Run six at a time, 4 of 16 runs failed, each at `cleanup()`: two processes died
inside the call, one returned and then died with
`malloc(): unsorted double linked list corrupted`, and one never returned (still
inside after 30 s, main thread waiting on a futex). The same calls from a plain
script, without `node --test`, did not fail in 900 runs; the difference is not
explained. Whether closing the peers first avoids it was not measured.

## What sharesies does about it

Nothing is filed upstream: the owner decided that this project files nothing in
other projects' repositories (2026-12-08). The fault is kept away on our side:

- Nothing shipped calls `cleanup()`; `rtc-never-cleanup` reads every shipped file
  that loads the library and fails on a call.
- It is not needed. A relayed connection made through `src/rtc-node.js`, closed
  channel first, leaves a program that ends by itself (`rtc-turn-exit`; 48 of 48
  runs on 2026-12-08, six at a time).
- The commands that use a TURN server end with `process.exit`.

Also on 2026-12-08, from a plain script: `cleanup()` after that ordered close ran
48 of 48 times, and with the peers still open 48 of 48. The failures above were
under `node --test`, which neither of these runs repeats.

The close-order fault (a channel closed in the same turn as its connection loses
its closed report and the process stays) is held off by `closingAfterItsChannels`
in `src/rtc-node.js` (`rtc-close-order`, `rtc-close-limit`). Until 2026-12-08 it
waited one turn: `src/attack.test.mjs` stayed alive 3 times in about 370 runs, six
at a time, and not once in 360 after waiting for the channels' own report.
