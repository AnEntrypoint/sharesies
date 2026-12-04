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

sharesies never calls `cleanup()` outside tests, and no test calls it now.
