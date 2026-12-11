# Supply chain

## What you trust when you run `npx github:AnEntrypoint/sharesies#v2.0.23`

The program runs as you, with your files and your network. You trust:

- **This repository.** Without a ref, npx runs the newest commit on `main`, which
  takes every commit as it is made, before it is checked, so name a release.
  Anyone who can push, or who takes over the GitHub account, can run code on your
  machine. A tag (`#v2.0.23`) can be moved; a full commit
  hash (`#<40 characters>`) cannot.
- **The npm registry and every publisher of a dependency.** Our direct
  dependencies are exact versions, but npx ignores our lockfile
  (`package-lock.json`, and `npm-shrinkwrap.json` too, tested with npm 11.19.0):
  the dependencies of our dependencies resolve to the newest version their range
  allows on the day you install (32 of 107 packages of 2.0.9 on 2026-12-04,
  `docs/notes/pinned-release.md`).
- **GitHub, for `wireweave`.** It is fetched from its repository, pinned to one
  commit. npm does not check an integrity hash for it (it says so while
  installing). sharesies carries a hash of that commit's source files, which
  `doctor` and the tests compare with what is installed; an ordinary run does
  not.
- **Native code.** `tt-native` (the terminal), `udx-native` and `sodium-native`
  (HyperDHT) ship compiled binaries inside their npm packages.
  `node-datachannel` (WebRTC, `--web`) takes one from its GitHub releases.
- **Install scripts**, listed below, if your npm runs them. npm 11 and older do.
- **At run time:** public HyperDHT nodes, public nostr relays and STUN or TURN
  servers see addresses and timing, not terminal contents. A browser guest also
  trusts the page served from GitHub Pages out of this repository.

## The pinned install

This installs exactly the locked versions, checks every registry package against
the integrity hash in the lockfile, and runs no install script:

```bash
git clone --branch v2.0.23 https://github.com/AnEntrypoint/sharesies.git
cd sharesies
npm ci --omit=dev --ignore-scripts
node sharesies.mjs doctor --offline   # checks the wireweave files too
node sharesies.mjs htop
```

## The release file

A release carries `sharesies-<version>.tgz` with every runtime dependency inside at
the locked version (`pinned-release.md`). The guide prints its address and SHA-256.
After the tag, on the build host:

```bash
node scripts/release/pack.mjs vX.Y.Z <empty directory>   # audit, install from the lockfile, pack, try it
gh release create vX.Y.Z <directory>/sharesies-X.Y.Z.tgz --verify-tag --notes-file <notes>
gh workflow run release-install.yml -f tag=vX.Y.Z -f sha256=<sum>
```

The repository's releases are immutable: the notes and the file go out in that one
command and neither can be changed afterwards. Download the published file and
compare its sum with the packed one.

Only when all four systems pass: the new address and sum in `docs/guide.md` and
`README.md`, and the sum in the changelog. `npm audit` finding anything stops the
first step.

## The WebRTC binary

`src/native.js` holds the SHA-256 of each release archive of the one
`node-datachannel` version we pin, and of the binary inside it. The first use of
`--web` downloads the archive for this system if no binary is there. Nothing is
loaded unless both hashes match, and a binary already on disk, put there by the
install script or by hand, is checked the same way. A mismatch, another version
or a system without a pin stops `--web` with the reason; the HyperDHT join
command keeps working. A binary you compiled yourself does not match.

The download does not use npm's proxy settings. Behind such a proxy, fetch the
archive named in the error yourself and unpack it in
`node_modules/node-datachannel`.

The hashes were recorded from the release assets and agree with the digests
GitHub publishes for them. They show that the file has not changed since, not
that its author built it honestly.

## Install scripts

| Package | When | What runs and why |
| --- | --- | --- |
| `node-datachannel@0.32.3` | every install that runs scripts | `prebuild-install -r napi` downloads the WebRTC binary without a checksum; if that fails it installs the package's own build tools and compiles. sharesies does not need it: see above |
| `esbuild@0.28.1` | development only | `node install.js` selects the compiler binary for this system, to build the browser client |
| `fsevents@2.3.2` | development only, macOS only | compiles or loads the file watcher that `playwright` uses |

## Maintaining the pins

`src/supply.test.mjs` fails on a version range, a lockfile entry without a
registry address and a SHA-512 hash, an unlisted install script, an unused or
undeclared package, an unpinned GitHub action and a workflow that runs install
scripts. A new `node-datachannel` version needs new hashes in `src/native.js`, and a new
`wireweave` commit a new one in `src/wireweave-pin.js`, taken from the `.js` files
of `git archive <commit> src` in its repository, which are what its package installs.
`npm run audit` asks the registry for known faults and checks its signatures.
