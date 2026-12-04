# A release that installs what was tested

Status: **approved and built 2026-12-04; first file on v2.0.10.** Proposed from
measurements on 2.0.9.

Added on approval: `npm audit` stops a release; a hosted install check for the
released file only; the SHA-256 printed beside the command, with the statement that
`npx` does not check it; the `github:` form keeps working.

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

## What v2.0.10 showed

The file is 14.4 MB. On GitHub's runners, installed from the release into an empty
cache, `--version`, `doctor --offline` and the comparison of the whole tree with the
lockfile passed on Linux x64, macOS arm64, macOS x64 and Windows x64. On this host a
downloaded copy passed the printed check line and the same comparison.

`npx ./sharesies-X.tgz` does not work: npm resolves a relative path against a parent
project and runs an absolute one as a command. The check line uses `-p`.

Not tried: `--web` from a bundled install, and a shared terminal from it on any of
the hosted systems.

## Decisions

1. A file on the GitHub release (approved).
2. The new command is printed once one release has carried both and it has run on a
   second system (approved; true of v2.0.10, so the guide and README print it).
   Zellous prints from a constant of its own.
3. Immutable releases are the owner's setting; asked.
