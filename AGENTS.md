# sharesies

- `npm test` runs every `*.test.mjs`; `src/e2e.test.mjs` uses a real PTY, a local
  HyperDHT testnet and a local nostr relay, and needs the node-datachannel
  binary (fetched on first use).
- `node scripts/red-checks.mjs [id ...]` removes one safeguard at a time and
  requires its test to pass first and fail without it. It edits source files in
  place and restores them.
- The build host has no working sandbox: `bwrap` lacks user namespaces,
  firejail is absent and no docker daemon runs. `src/contain.test.mjs` uses
  stand-ins.
- Separate processes on a local HyperDHT testnet often fail to connect on the
  build host (plain hyperdht shows it too). Tests keep guests in the process
  that owns the testnet.
- `tt-native` does not close PTY masters on exec, so an app gets no hangup when
  its host dies (`src/supervisor.js` kills it instead) and a host spawned under
  `tt-native` never sees its terminal hang up.
- `web/e2e-browser-check.mjs` drives `/usr/bin/chromium` through `playwright`
  against a local relay; run it through the gate. `playwriter` is not installed
  on the build host.
- CI only builds the web client; checks run on the build host.
- The threat model is `docs/notes/host-security.md`.
- `src/zellous/` follows zellous `docs/notes`; choices the notes leave open and
  disagreements are in `docs/notes/zellous-p3-differences.md`.
- `wireweave` is pinned to a GitHub commit because npm has no release with
  `policy` yet.
- Test only helpers are `*.mjs`; `package.json` `files` lists each `src` folder.
- `docs/notes/web-forwarding-host.md` is a proposal; no forwarding code before
  the dispatcher approves it.
- wireweave emits `peer-open` once per data channel, twice per peer. sharesies
  uses only the reliable one.
- Refusing and dropping WebRTC peers relies on the wireweave methods
  `_maybeConnect` and `_closePeer`; a test fails if an upgrade removes them.
- WebRTC room ids are public on relays. Never treat knowing one as authority.
- The PTY command is wrapped in `sh -c` that reopens the terminal, otherwise
  Ctrl+C never becomes SIGINT in shared shells.
