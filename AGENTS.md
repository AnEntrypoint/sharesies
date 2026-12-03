# sharesies

- `npm test` runs every `*.test.mjs`; `src/e2e.test.mjs` uses a real PTY, a local
  HyperDHT testnet and a local nostr relay, and needs the node-datachannel
  binary (fetched on first use).
- `node scripts/red-checks.mjs [id ...]` removes one safeguard at a time and
  requires its test to fail. It edits source files in place and restores them.
- CI only builds the web client; checks run on the build host.
- The threat model is `docs/notes/host-security.md`.
- wireweave emits `peer-open` once per data channel, twice per peer. sharesies
  uses only the reliable one.
- Refusing and dropping WebRTC peers relies on the wireweave methods
  `_maybeConnect` and `_closePeer`; a test fails if an upgrade removes them.
- WebRTC room ids are public on relays. Never treat knowing one as authority.
- The PTY command is wrapped in `sh -c` that reopens the terminal, otherwise
  Ctrl+C never becomes SIGINT in shared shells.
