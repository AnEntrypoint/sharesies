# Running `bot` and `store` as services

Written 2026-12-04 before the code; approved and built the same day (`src/service.js`,
`src/exit-status.js`, `src/service.test.mjs`). Both are programs an admin leaves running on
their own computer, both hold a private key, and both read bytes from strangers
(webhook callers; peers). Today an admin has to invent how to keep them up.

## What a restart does today

| | `bot` | `store` |
| --- | --- | --- |
| Key, grant pairing, settings | read from its file | read from its file |
| Grant | read again from relays; nothing is taken from memory | the same |
| Message or byte budgets | posts of the last minute are read back from the relays, so the grant's rate holds | what is kept is counted from the index on disk, so size budgets hold |
| Limits kept in memory only | the silence after five wrong tokens ends | requests and bytes a minute start from nothing |
| Unfinished work | a post waiting its turn is lost; its caller got no answer | unfinished uploads are deleted at start; connected members are dropped |
| Held deposits, approvals, refused hashes, deletion clocks | | kept on disk |
| Grant revoked or expired while down | does not start: exits with an error | the same |

The last row is the trap: a supervisor told to restart on failure starts a revoked
program again every few seconds for ever, each time asking the relays.

## What to build

1. **Exit statuses that mean something.** 78 when starting again cannot help (never
   paired, the file is wrong, the relays answered and hold no grant for this program);
   75 when it may (the relays could not be read, the address is in use).
2. **`sharesies bot service` and `sharesies store service`** print a systemd user
   unit for this installation and these files, and install nothing:
   - starts the `node` and the `sharesies.mjs` that printed it; refuses when that is
     inside an `npx` cache, which npm may empty or replace;
   - `Restart=on-failure`, `RestartSec=60` growing to `RestartMaxDelaySec=900`,
     `RestartPreventExitStatus=78 218 226`, and no start limit: with one, a relay outage of a
     few minutes would leave the program stopped for good, which H5 forbids;
   - the home directory replaced by an empty one, with the state directory (and the
     store's files) bound back writable and the program and `node` read only;
   - `NoNewPrivileges`, `PrivateTmp`, `ProtectSystem=strict`, `PrivateDevices`, the
     kernel and cgroup protections, `RestrictNamespaces`, `RestrictRealtime`,
     `RestrictSUIDSGID`, `LockPersonality`, `RestrictAddressFamilies` for Unix, IPv4,
     IPv6 and netlink, `SystemCallFilter=@system-service` answering `EPERM`, `UMask=0077`, an empty
     capability set, and ceilings on memory and tasks;
   - not `MemoryDenyWriteExecute`: `node` compiles at run time and would not start.
3. A short page for the guide, with launchd and Windows.

Decided while building: a unit takes paths made of letters, digits and `. _ @ + , =
/ -` only; `--listen` is refused too (the bot file remembers it); a folder that would
show the whole home, or would let the service rewrite its own program, is refused.

## Threats

| # | Threat | What stops it | Check |
| --- | --- | --- | --- |
| H1 | A flaw in the program lets a caller or peer read the admin's other files | home replaced, only the state and program paths bound in, read only system | `service-home`, `service-sandbox` |
| H2 | A path with a space, quote, `%` or line break writes its own directives into the unit | such paths are refused; nothing from the network or a grant enters the unit | `service-path` |
| H3 | A secret in a unit file or a process list | the unit holds paths only: no key, token, pairing code or TURN password; TURN settings come from their file | `service-secret` |
| H4 | A revoked program restarts for ever | status 78 and `RestartPreventExitStatus` | `service-exit-revoked`, `service-restart` |
| H5 | A passing relay outage stops the program for good | status 75, which is restarted | `service-exit-relays` |
| H6 | The service runs whatever npm resolved today | the unit names an installed copy; `npx` caches are refused | `service-npx` |
| H7 | A webhook token written to the journal, which others may read | a token is only ever shown on a terminal; a service that would have to make one stops with 78 | `service-token` |

Not stopped: whoever runs as the admin can read the key file, edit the unit or stop
the sandbox; the program still reaches the whole network, which relays and peers
need; a restart forgets the in-memory limits above, so a caller who could make the
program crash would reset them.

## Before enabling

Pair at a terminal first (a unit never holds a code), make the webhooks there, and run
the program once so that `node-datachannel`'s binary is in place: the unit cannot
write into the program's own directory. `loginctl enable-linger` keeps a user's
services running after they log out.

## macOS and Windows

launchd (a LaunchAgent with `KeepAlive` on unsuccessful exit and `ThrottleInterval`
60) cannot be told that 78 means stop, and gives no sandbox of this kind: a revoked
program is retried once a minute until the agent is unloaded. Windows Task Scheduler
(at log on, restart on failure) is the same. On both, run the program under an account
of its own that holds nothing else.

## What a real user manager showed (2026-12-04, hosted runners)

- Without `PrivateUsers=yes` a user unit **silently ignores** `ProtectHome`,
  `ProtectSystem` and `BindPaths`: it starts with the whole home visible and the
  system writable. On systemd 249 and 259.
- The first printed unit did not start at all (status 218): dropping capabilities,
  which `PrivateDevices`, `ProtectClock`, `ProtectKernelModules`, `ProtectKernelLogs`
  and `CapabilityBoundingSet` ask for, is not allowed to a user manager by itself.
- With `PrivateUsers=yes`, Ubuntu 22.04 (systemd 249) applies everything.
- With `kernel.apparmor_restrict_unprivileged_userns=1`, the default of recent Ubuntu,
  the full unit ends with 218, and a unit asking for less starts unconfined.

So the unit sets `PrivateUsers=yes`; the program, started with
`SHARESIES_CONFINED=1`, reads `/proc/self` and refuses (78) unless the system is read
only, the home folders are an empty file system, no new privileges can be gained and no
capability is left (`service-confined`, `service-confined-start`); 218 and 226 are not
restarted; a home outside `/home` and `/root`, which `ProtectHome` does not cover,
gets no unit (`service-home-elsewhere`). `scripts/release/unit-check.mjs`
(`release-unit.yml`, run by hand) starts both units for real.

Not covered: a system that restricts user namespaces. A system unit installed by an
administrator with `User=` would confine the program there; not built.

Seen on those runners (runs 47384872198 and 47386339463): both units started, were
confined as above, were started again after a kill, ended 75 and recovered by
themselves, ended 78 once revoked and stayed stopped. Each of systemd 249 and 259
passed one whole run. The failed store round trips on 249 were not the service: a guest of a store that had
just been stopped cleanly and started again received its `leave` after its new `join`
and closed the connection (the test relay keeps both). Reproduced outside a service,
also with one relay of three keeping the old goodbye and answering late; a host now
announces no goodbye (`store-restart`, `share-restart`).

## What this host can check

`systemd-analyze verify` reads the unit without complaint (`service-verify`) and
`systemd-analyze security --offline` rates the store's unit 2.1, "OK" (systemd 259). No
user service manager runs on the build host, so no unit has been started under it, and
Ubuntu's restriction of unprivileged user namespaces may stop a user unit with these
options from starting at all. That has to be tried on a real desktop or server before
the guide calls it tested.
