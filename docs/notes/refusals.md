# What a refusal tells its reader

Every message the program stops or warns with was read for three things: what
happened, why, and what to do. This lists those that failed, on 2.0.14, and what
they say now. Witnesses: `src/refusals.test.mjs`, `src/doctor.test.mjs`.

| Situation | Up to 2.0.14 | Now | Witness |
| --- | --- | --- | --- |
| `--pair`, `bot --pair`, `store --pair` and no relay of the code answers | nothing at all, and success | names the relays, the doctor command, a new code; fails | `pair-unreachable` |
| A program that does not exist or may not be run | invites printed, then exit 126 or 127 without a word | refused before anything is shared or paired | `refused-program` |
| `--cwd` that is no folder | invites printed, then exit 1 | refused before anything is shared | `refused-program` |
| Audit log, identity file or TURN file that cannot be read or written | the system's code and call (`EEXIST: file already exists, mkdir`) | which file, why, which flag | `refused-files` |
| `--connect` to a share that is gone | `PEER_NOT_FOUND: Peer not found` | ended or old invite, ask again, run doctor | `refused-invite` |
| A sandbox that does not start | the tool's first line, cut | for namespaces refused (AppArmor), a Docker service that is off or not yours, a missing image: which, and the step | `refused-sandbox`, `doctor-sandbox-why` |
| A relay that does not answer or refuses | `no answer` | why, or the relay's own words | `doctor-relays`, `doctor-relay-refuses` |
| Outgoing UDP blocked | advised a TURN server, which the program reaches over UDP only | says a TURN server does not help | `doctor-direct` |
| Pairing code expired, too long lived, or with unusable relays | the fact alone | the clock, the relays, a new code | `refused-next-step` |
| Store index damaged | the file name | nothing was changed, restore it, keep the files | `refused-next-step` |
| Bot file damaged, no store yet, bad `--bootstrap` | the fact alone, or the library's | the step | `refused-files` |
| A guest turned away or cut off (`session full`, `invite not accepted`, `revoked`, `too far behind`, `no grant` and the like) | the short reason alone | the reason and the next step; the audit keeps the short reason | `refused-notice` |
| A bot refusing a webhook call that carries a good token: no grant, private channel, wrong signature, body too large, rate | nothing in the log, or the outcome alone | the cause and the step, once for each cause | `refused-webhook` |
| A store that cannot carry out a request | nothing at the store; `the store could not do that` at the guest | the store prints the system's code; the guest is told who can see why | `store-fault-said` |
| A guest cut off or never answered; port taken for `--listen`; store directory unusable; unknown stored file; a share that could not start; browser access unavailable; audit log failing while shared | the fact alone | the next step added | `guest-timeout` for the first, otherwise none |

Left as they are: messages that already name the flag or the step, those only an
SDK caller can see, the other answers a forwarding share or a store gives a guest's
request (they name the rule; `not available` says no more on purpose, and Zellous
matches `post the file in the channel first`), and a webhook's answers to a caller
without a good token, which say nothing on purpose. Not seen by this pass: failures inside libraries that
reach the screen unchanged.
