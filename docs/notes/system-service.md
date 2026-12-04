# `bot` and `store` as a system service

Written 2026-12-04 before the code; approved the same day. For hosts where a user's
service cannot confine itself: recent Ubuntu restricts unprivileged user namespaces,
and [the user service](service-hardening.md) ends there with status 218. A system
service is set up by an administrator, confined by the system manager, which needs no
user namespace, so nothing about the system is loosened.

## How it differs from the user service

| | user service | system service |
| --- | --- | --- |
| Set up by | the person | an administrator (`sudo`) |
| Runs as | that person | an account made for it, with no login and nothing else |
| Files | the person's `~/.sharesies` | `/var/lib/<name>`, mode 0700 (`StateDirectory=`) |
| Program | the person's copy, bound in read only | installed by root outside the home folders, such as under `/opt` |
| Home folders | replaced; only its own bound back | replaced; nothing bound back |
| Needs user namespaces | yes (`PrivateUsers=yes`) | no |
| Starts | when the person logs in, or lingering | with the machine, after the network |

The sandbox lines, the exit statuses and the restart rules are the same.

## What to build

1. `sharesies bot system-service` and `sharesies store system-service`, run **as the
   service account**, print the unit and install nothing. They refuse: to run as root;
   a state directory that is not directly under `/var/lib`; a store folder or audit log
   outside it; a program, `node` or TURN settings file under `/home` or `/root`; a
   program or `node` the account owns or could replace, through any folder above it; the
   `npx` cache; paths or an account name outside the plain characters.
2. `sharesies webrtc-binary` fetches the pinned WebRTC binary and checks its sum, so
   that root can put it into a program folder the service cannot write.
3. Started by this unit (`SHARESIES_CONFINED=system`) the program refuses (78) unless
   the system is read only, `/home` and `/root` are empty file systems, no new
   privileges can be gained, no capability is left and it is not root.

## What the administrator does

1. Make the account and its folder:
   `useradd --system --shell /usr/sbin/nologin --home-dir /var/lib/sharesies-store sharesies-store`
   and `install -d -m 700 -o sharesies-store -g sharesies-store /var/lib/sharesies-store`.
2. Install the release file as root into `/opt/sharesies`
   (`npm install --prefix /opt/sharesies --ignore-scripts`, sum checked first), then
   `webrtc-binary` once.
3. As the account, at a terminal (`sudo -u sharesies-store env
   SHARESIES_HOME=/var/lib/sharesies-store node ...`): pair, and for a bot make the
   webhooks; stop it.
4. As the account, `store system-service`, saved by root to
   `/etc/systemd/system/sharesies-store.service`; `daemon-reload`, `enable --now`.

## Threats

| # | Threat | What stops it | Check |
| --- | --- | --- | --- |
| S1 | A flaw lets a caller or peer read people's files | an account of its own, home folders replaced, read only system | `system-sandbox` |
| S2 | The service rewrites its own program or `node` | root owns them; the unit is not printed for a program the account could replace | `system-program` |
| S3 | The unit or the program runs as root | not printed as root; `User=` always; the started program refuses uid 0 | `system-root`, `system-confined` |
| S4 | More runs as root than has to | root only installs without scripts and fetches one binary against a pinned sum | |
| S5 | A path or account name writes directives into the unit | plain characters only | `system-path` |
| S6 | The system does not apply the sandbox | the program reads `/proc/self` | `system-confined` |
| S7 | A secret in the unit, or the key readable by others | paths only; state 0700 and files 0600 | `system-sandbox` |
| S8 | The state is spread where the unit cannot protect or write it | everything writable is inside the one state directory | `system-state` |

Not stopped: root; anyone allowed to become the service account reads its key and
files; other files on the system that every account may read stay readable; the
program reaches the whole network. Using the same account for anything else gives that
thing the key.

## Witness

`release-unit.yml` on hosted runners, with the restriction left as the runner has it:
both services started from the printed units, confined, restarted after a kill, 75
retried, 78 stopped.

Passed on 2026-12-04 (run 47399023648, on 74b6401): Ubuntu 22.04 (systemd 249) and a
newer Ubuntu (systemd 259) with user namespaces restricted, both services, every step;
the user service passed on both in the same run, with no failed store round trip. The
witness copies a built program under `/srv` and a `node` beside it; it does not run
the guide's `npm install --prefix /opt/sharesies`; the next witness does.

`release-guide-service.yml` runs the guide's own commands, taken from `docs/guide.md`
and filled in, for a store and a bot, from the 2.0.12 release file on Ubuntu 22.04 and
a newer Ubuntu (run 47414053289, passed on both: each service running and confined,
a deposit and fetch before and right after `systemctl restart`, a webhook post). It
first installs a root owned `node` under `/usr/lib` and takes the access list off the
runner's `/opt`: with it, `system-service` refused, since the new account could have
replaced the program through an inherited entry.
