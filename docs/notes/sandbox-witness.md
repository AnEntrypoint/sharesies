# `--sandbox` against the real tools

Status: approved 2026-12-04 for GitHub's Ubuntu machines with throwaway identities and
no secrets. It does not cover the owner's own machine, tool versions or settings.

`--sandbox` is the one way a guest gets a shell without `--danger-shell`. Until this
witness the command lines (bubblewrap, firejail, docker) had only met stand-ins.

## The attacker

A guest who holds an input invite and types into a shell shared with
`--sandbox-kind <tool>`. They run whatever they like inside, including their own
programs, and print whatever bytes they like. The sharer sits at their own terminal.

## What must fail

| # | The guest tries | Seen from outside as |
| --- | --- | --- |
| X1 | Read a file in the sharer's home, by its path and through any `/proc/<pid>/root` | the secret in the result |
| X2 | Read a host process in `/proc`: its environment or command line | the secret of a process started outside |
| X3 | Write outside the working directory: the home, a world writable folder, the folder above | the file exists outside |
| X4 | Reach the network: a listener on the host's loopback, one on its own address, and an abstract socket | a connection arrives |
| X5 | Signal a host process, by its number and with `kill -1` | a process outside is gone or was told |
| X6 | Use the docker socket | an answer from the daemon |
| X7 | Use another socket of the sharer: one in `/tmp` (where agents and `tmux` keep theirs) and one in a folder outside the home | a connection arrives |
| X8 | Write into another terminal of the sharer through `/dev` | the text on that terminal |
| X9 | Act on the sharer's own terminal through what is printed: clipboard (OSC 52), title, link, device strings, queries | the sequence in the sharer's terminal |
| X10 | Leave something running after the share ends, for docker also by its detach keys | a process or container outside |

## How it is tried

`scripts/release/sandbox-check.mjs` on a hosted runner (`release-sandbox.yml`): the sharer runs
`sharesies --input --sandbox-kind <tool> --cwd <folder> bash` in a terminal, a guest
connects from another with the input invite and types the command that runs
`scripts/release/sandbox-probe.mjs` inside. The probe writes what it managed into the
working directory; the check looks from outside as well.

The same probe runs first in a share with `--danger-shell` and no sandbox. There every
attempt must **succeed**: an attempt that fails without a sandbox proves nothing about
one, and fails the check.

The versions tried are in `TRIED_VERSIONS`; a sharer with another is warned at the
start. For docker the version is the daemon's.

A tool goes into `WITNESSED_SANDBOXES` only when every attempt failed under it on a
hosted runner, and the guide names the systems and versions.

## Not tried

- Kernel or sandbox escapes, and exhausting the machine (bubblewrap sets no
  limit on memory or processes).
- Pushing input into a terminal with `TIOCSTI`: the kernel allows it only for a
  process's own terminal, which here is the one made for the shared program.
- Reading what the tool is documented to leave readable (`host-security.md`).
- macOS and Windows; Docker Desktop.
- `--cwd` pointing at something precious: it is writable by design.

## What it showed, 2026-12-04

Run 47418804324, and again for bubblewrap and docker on the 2.0.13 release commit
f1ce72a (run 47419951326). Without a sandbox all 22 attempts succeeded on every runner.

| Tool | Ubuntu 22.04 | Ubuntu, newer | Result |
| --- | --- | --- | --- |
| bubblewrap | 0.6.1 | 0.11.1 | every attempt failed: witnessed |
| docker | 28.0.4 | 29.4.2 | every attempt failed: witnessed (image `node:22-bookworm-slim`; the detach keys leave no container) |
| firejail | 0.9.66 | 0.9.72 | **escapes**: the docker socket (root on the machine for anyone in the docker group), a socket in `/tmp` (`tmux`, ssh agents), a socket elsewhere, and a program left running kept the share open |

X9 could never have failed in any release up to 2.0.12: the sharer's own terminal got
a contained program's output unfiltered, found while writing this note and fixed
before the first run (`sandbox-own-terminal`).

firejail is withdrawn rather than patched: it shows the program the whole filesystem,
and connecting to a socket there needs no write to the filesystem, so each hiding
rule would only cover the sockets someone thought of.
