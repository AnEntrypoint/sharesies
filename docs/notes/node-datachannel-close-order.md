# node-datachannel: close order bug, ready to report

Not reported. Posting it publishes, so it waits for the owner. The repository is
github.com/murat-dogan/node-datachannel. sharesies works around it in
`src/rtc-node.js`.

## Reproduction

Save as `repro.mjs` where `node-datachannel` is installed:

```js
import nd from 'node-datachannel'

const order = process.argv[2] ?? 'connection-then-channel'
const rounds = Number(process.argv[3] ?? 240)
const together = Number(process.argv[4] ?? 48)
let made = 0
let reported = 0
let unopened = 0

const quietly = (fn) => { try { fn() } catch {} }

function signal(from, to) {
  from.onGatheringStateChange((state) => {
    if (state !== 'complete') return
    const { sdp, type } = from.localDescription()
    quietly(() => to.setRemoteDescription(sdp, type))
  })
}

function once() {
  return new Promise((resolve) => {
    const a = new nd.PeerConnection('a', { iceServers: [] })
    const b = new nd.PeerConnection('b', { iceServers: [] })
    a.onStateChange(() => {})
    b.onStateChange(() => {})
    signal(a, b)
    signal(b, a)
    const givingUp = setTimeout(() => { unopened++; quietly(() => a.close()); quietly(() => b.close()); resolve() }, 8000)
    b.onDataChannel((channel) => {
      clearTimeout(givingUp)
      made++
      channel.onClosed(() => reported++)
      if (order === 'connection-then-channel') {
        b.close()
        channel.close()
      } else {
        channel.close()
        setImmediate(() => b.close())
      }
      setTimeout(() => { a.close(); resolve() }, 300)
    })
    a.createDataChannel('probe').onClosed(() => {})
  })
}

for (let done = 0; done < rounds; done += together) await Promise.all(Array.from({ length: together }, once))
process.on('exit', () => console.log(order + ': closed reports ' + reported + ' of ' + made + ' (' + unopened + ' never opened), process ended'))
setTimeout(() => console.log(order + ': closed reports ' + reported + ' of ' + made + ' (' + unopened + ' never opened), process still alive 10 s after the last close'), 10000).unref()
```

```sh
node repro.mjs connection-then-channel 160 8
node repro.mjs channel-then-connection 160 8
```

Measured 2026-12-04, 160 rounds a run, each given 58 s:

| order | runs | runs that lost closed reports | processes still alive at the end |
| --- | --- | --- | --- |
| connection, then channel, same turn | 9 | 6 (1 to 5 reports) | 3 |
| channel, connection a turn later | 6 | 0 | 0 |

Some rounds never open a channel within 8 s in both orders; they are dropped and
counted, and are a matter of the script or the machine, not of this report. A lost
report does not always keep the process alive.

## Issue text

Title: Closing a PeerConnection before one of its DataChannels in the same turn can
lose the channel's `onClosed` and keep the process alive

> **Versions:** node-datachannel 0.32.3 (libdatachannel 0.24.2), Node.js 24.20.0,
> Linux aarch64. Newer node-datachannel versions not tried.
>
> **What happens:** if `pc.close()` is followed in the same turn by `channel.close()`
> for a channel of that connection, the channel's `onClosed` callback is sometimes
> never called. In some of those runs the process then never exits, although every
> connection and channel was closed.
>
> **Expected:** `onClosed` is delivered, or its native callback is released, whatever
> the order.
>
> **Reproduction:** (the script above). Over 9 runs of 160 rounds, 6 lost between 1
> and 5 reports and 3 left the process alive. Closing the channel first and the
> connection one turn later: 6 runs, none.
>
> **Likely cause, from reading the source, not proven:** `DataChannelWrapper` creates
> a referenced `ThreadSafeCallback` for the closed event in its constructor and
> releases it only when that event is delivered. `DataChannelWrapper::doClose`
> releases the other callbacks but not that one.
>
> **Note:** the polyfill defers `RTCDataChannel.close()` with `setImmediate` while
> `RTCPeerConnection.close()` is immediate, so a program that closes its channels and
> then the connection, the usual order, gets the failing order natively.
