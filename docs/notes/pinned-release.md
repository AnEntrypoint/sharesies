# A release that installs what was tested (proposal for approval)

Status: **not approved, no code.** Written 2026-12-04 from measurements on 2.0.9.

## The problem, measured

`npx github:AnEntrypoint/sharesies#v2.0.9` into an empty npm cache installed 107
packages beside sharesies, **32 of them at a version other than the locked one**,
which no check here ever ran. Among them: `noise-handshake`,
`@hyperswarm/secret-stream`, `sodium-native`, `udx-native` and `dht-rpc`, that is
the handshake, the encryption and the transport of an invite. Each is whatever its
publisher had put out that day. A sharer who types the printed command runs it as
themselves, with a terminal open to other people. Two packages were not in the
lockfile at all.

## Recommendation

Attach to each GitHub release a package file that carries every runtime dependency
(`bundleDependencies`), made from the tagged tree whose window passed, and print

```
npx -y https://github.com/AnEntrypoint/sharesies/releases/download/vX/sharesies-X.tgz
```

in place of the `github:` form, which keeps working.

Tried on this host (npm 11.19.0, linux arm64) with the file made from the 2.0.9
tree and served locally, into an empty cache: 17.7 MB, 106 bundled packages, all
107 installed at the locked versions, `--version` answered after 8 s, `doctor
--offline` loaded the terminal library and matched the `wireweave` digest. With two
small stand-in packages: a package file fetched by URL ignored its
`npm-shrinkwrap.json` and kept its bundled dependency.

## What the release step must do

- Make the file from the tag after its window, with the dependencies installed from
  the lockfile.
- **Leave out the build machine's `node-datachannel` binary.** The first try packed
  it: on any other system `--web` would refuse it as not matching its pin. The
  program fetches and checks the right one itself.
- Install the file into an empty cache and compare the whole tree with the lockfile.
- Record the file's SHA-256 in the changelog.

## Abuse cases and red checks

| # | Failure | What stops it | Red check |
| --- | --- | --- | --- |
| R1 | A release runs a dependency version nobody tested | all runtime dependencies bundled; the installed tree is compared with the lockfile | `pin-drift` |
| R2 | The build machine's binary or other local files go out | the file's contents are listed against an allow list; no compiled file under `node-datachannel/build` | `pin-host-binary`, `pin-contents` |
| R3 | The published file is not the one that was checked | download it again after publishing and compare the SHA-256 | `pin-digest` |
| R4 | The file does not run | `--version` and `doctor --offline` from the installed copy | `pin-run` |

Not stopped: whoever controls the GitHub account can replace a release file as they
can move a tag, and a URL carries no hash for npx to check. A dependency that was
already bad when locked is shipped as it is. Fixes in dependencies reach users only
with a new release, so `npm audit` has to be part of making one.

Not tried: install on x64, macOS or Windows (the packages of the other native
libraries carry binaries for all of them, listed in the file); `--web` from a
bundled install.

## Decisions (recommendation first)

1. **A file on the GitHub release.** Alternative: publish to the npm registry with a
   shrinkwrap, which needs an account of the owner's and cannot be withdrawn after
   three days.
2. **Print the new command** in the guide, README and Zellous, once one release has
   carried both and it has run on a second system. Zellous prints it from one
   constant.
3. **Turn on immutable releases** for the repository if the owner's GitHub plan has
   it, so a published file cannot be swapped. To be checked by the owner.
