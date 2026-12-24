# Sharing a terminal or a web app with sharesies

sharesies runs one program in your terminal and lets other people see it, and,
if you allow it, type into it. They connect to your computer directly. You do not
open ports or set up a server.

Not a programmer? [Start here](#start-here-if-you-are-not-a-programmer). Read
[What a person who can type can do](#what-a-person-who-can-type-can-do) before you
let anyone type.

## Start here, if you are not a programmer

### What sharing is

A *terminal* is the window where you type commands to your computer. sharesies lets
other people see one, live, from a link in their web browser. Your computer does the
work and has to stay on. You sign up for nothing. When you stop, the link shows
nothing more.

### Show someone your terminal

1. Install [Node.js](https://nodejs.org) (version 18 or newer) on your computer.
2. Open a terminal: on Windows the program called **Command Prompt**, on a Mac or
   Linux the one called **Terminal**.
3. Copy this line into it and press Enter. The first time takes a while:

```bash
npx -y https://github.com/AnEntrypoint/sharesies/releases/download/v2.0.24/sharesies-2.0.24.tgz --web --shell
```

4. sharesies prints an **Invite** with a line that starts `https://`. Send that link,
   privately, to the person.
5. Work in the same window. They see what you see there.
6. To stop, press `Ctrl+C`.

The terminal starts in a new, empty folder.

### What the other person can do

They open the link; they install nothing. The page says `Connected (read-only)`:
they can **watch, and cannot type**.

- They see everything in that window. Do not show passwords there.
- **The link is the key.** Anyone who gets a copy can watch.
- Press `Ctrl+]`, then `l`, to see who is there, each with a number and when their
  access ends. `Ctrl+]`, then
  `x`, that number and Enter, cuts that person off and cancels the link they used,
  for everyone who used it.
- It stops by itself after 4 hours.
- The other line sharesies prints, with `--connect`, is for people who work in a
  terminal themselves. It needs Node.js on their computer too. Send the link instead.

**Letting someone type is a different thing: they can then do on your computer
whatever you can.** The command above does not allow it. If someone you do not know,
or someone calling about a problem with your computer, asks you to add `--input` or
`--danger-shell`, do not.

### When something refuses

| You or they see | What it means | What to do |
| --- | --- | --- |
| `Finding host…` and nothing more | the page cannot reach your computer: you stopped sharing, the computer sleeps or is offline, or a network in between blocks it | check that the share still runs and send the link it printed this time. Some company and mobile networks do not let it through; try another |
| `Disconnected — reconnecting…` | the connection dropped | wait; if it stays, as above |
| `This is not a sharesies invite; ask the host for a new link` | the link was cut off while copying | send the whole line again |
| `invite not accepted` | the link is old or cancelled | stop, start again and send the new link |
| `revoked` | you cancelled their link | nothing, unless that was a mistake: then start again |
| `expired` | the share ran out of time | start again |
| `session full` or `no viewer place left` | too many people at once | wait until someone leaves |
| `Browser access is unavailable` (at your end) | no link could be made | run the command below and read the lines marked `FAIL` or `warn` |
| `spawn git ENOENT` (at your end) | you used a command with `github:` in it, which needs git | use the line in step 3 |

To have your computer and network checked:

```bash
npx -y https://github.com/AnEntrypoint/sharesies/releases/download/v2.0.24/sharesies-2.0.24.tgz doctor
```

## Quickstart

You need [Node.js](https://nodejs.org) 18 or newer and, for the `npx github:`
commands here, [git](https://git-scm.com); [the release
file](#the-release-file-the-versions-that-were-tested) needs Node.js alone. The first
run downloads sharesies, which takes about half a minute; later runs a few seconds.
Nothing else is installed on your system.

### Let someone watch a terminal program

```bash
npx github:AnEntrypoint/sharesies#v2.0.24 htop
```

sharesies prints an invite and then runs `htop`. Send the printed `--connect` line
to the person; they run it in their terminal. They see your screen and cannot
type. Put your own program in place of `htop`; add `--web` to print a link they can
open in a browser instead — no install on their side: [Share to a browser](#share-to-a-browser-the-hosted-page).
`Ctrl+C` ends the share.

### Let someone type

```bash
npx github:AnEntrypoint/sharesies#v2.0.24 --sandbox --input bash
```

Two invites are printed: send the one marked **CAN TYPE** only to a person you
trust. `--sandbox` boxes the program in and needs Linux with bubblewrap or Docker;
if it refuses, the message says what is missing. Without a sandbox, whoever types
is you on your computer: read
[What a person who can type can do](#what-a-person-who-can-type-can-do) before
you replace `--sandbox` with `--danger-shell`.

### Share a web app that runs on your computer

```bash
npx github:AnEntrypoint/sharesies#v2.0.24 --pair <code> --forward 3000
```

Start your app on port 3000 first, and take `<code>` from Zellous. **Nobody can open
the app yet:** the Zellous page that shows it is not released. You can pair, grant
access and see who is there, no more. Until then, share the program in a terminal.

If something fails, run `npx github:AnEntrypoint/sharesies#v2.0.24 doctor`: it
checks this computer and the network and says what is wrong.

## 1. Install

You need [Node.js](https://nodejs.org) 18 or newer, and git for the command below
(without it npm stops with `spawn git ENOENT`):

```bash
npx github:AnEntrypoint/sharesies#v2.0.24 doctor
```

`#v2.0.24` names a release. Keep it, or put a newer release there: without it you
get `main`, which takes each commit as it is made, before it has been checked. To
run exactly one reviewed version with locked dependencies, follow the pinned install in
[notes/supply-chain.md](notes/supply-chain.md) and write `node sharesies.mjs`
where this guide writes `npx github:AnEntrypoint/sharesies#v2.0.24`.

### The release file: the versions that were tested

The command above takes sharesies from the tag, but npm picks the versions of what
sharesies depends on afresh, including the parts that encrypt your connections, so
you may run a combination nobody tested. A release also carries one file with
everything inside at the tested versions. It works wherever this guide writes the
other command:

```bash
npx -y https://github.com/AnEntrypoint/sharesies/releases/download/v2.0.24/sharesies-2.0.24.tgz htop
```

SHA-256 of that file: `3843d23c84da8d1b7983de947c183c31d66bfdb879f511f61bab6ad2653bdf97`

`npx` does not check this sum. To check the file and then run the very copy you
checked (on macOS write `shasum -a 256 -c` for `sha256sum -c`):

```bash
curl -fsSLO https://github.com/AnEntrypoint/sharesies/releases/download/v2.0.24/sharesies-2.0.24.tgz && echo "3843d23c84da8d1b7983de947c183c31d66bfdb879f511f61bab6ad2653bdf97  sharesies-2.0.24.tgz" | sha256sum -c && npx -y -p "$PWD/sharesies-2.0.24.tgz" sharesies htop
```

On Windows, download the file and compare what `Get-FileHash sharesies-2.0.24.tgz` prints. The sum
protects you against a file swapped on the way or later; whoever controls the GitHub
repository could change the file and this page together.

Each `npx` start with the file's address downloads it again and takes several
seconds. If you share often, install the checked file once into a folder of its own
and start it from there, which takes a second or two:

```bash
npm install --prefix "$HOME/sharesies" --no-audit --no-fund "$PWD/sharesies-2.0.24.tgz"
"$HOME/sharesies/node_modules/.bin/sharesies" htop
```

Run it in the folder you downloaded the file into, and keep `--prefix`. On Windows
the program is `sharesies\node_modules\.bin\sharesies.cmd` under your home folder.

Sharing from the 2.0.24 file was tried on GitHub's test machines with Linux x64,
macOS on Apple and Intel processors and Windows x64: a program shared from a terminal,
a guest in a second terminal and a guest in Chrome on the web page, each seeing the
program and typing into it. Not tried there: sharing through Zellous and `--sandbox`;
for `bot` and `store` see section 8.

## 2. Check your computer

`doctor` tests this machine and prints one line per check. `ok` is fine, `warn`
means something will not work or is a risk, `FAIL` means sharing will not work.

| Line | What it tells you |
| --- | --- |
| `sandbox …`, `containment` | whether a tool on this machine can really box in a shared program. It runs a small test program inside each one |
| `HyperDHT` | whether people can join from their own terminal |
| `relay …`, `relays` | whether the public message servers used for browsers and Zellous answer |
| `pairing` | a practice pairing with a stand-in for Zellous |
| `direct WebRTC` | whether browsers can likely reach you without help |
| `WebRTC binary` | whether browser sharing can start |
| `TURN` | whether a middle server is available for those who cannot reach you directly |

sharesies comes with no middle server. Expect that warning: a browser guest behind
a strict company or mobile network gets in only
[through another guest](#when-two-computers-cannot-reach-each-other) or through
[your own TURN server](#your-own-turn-server).

`doctor --offline` runs only the checks that need no network. If your Zellous
uses its own relays, check those: `doctor --relay wss://… --relay wss://…
--relay wss://…`. The pairing check sends two short lived test messages to the
relays.

### Your own TURN server

A TURN server passes the traffic on when a browser cannot reach your computer
directly. You need one you run yourself (for example with
[coturn](https://github.com/coturn/coturn)) or one you rent. It gives you an
address, a user name and a password.

Put them in the file `~/.sharesies/turn.json`:

```json
{ "url": "turn:turn.example.org:3478", "username": "your-name", "password": "your-password" }
```

Then make it readable by you alone, or sharesies refuses to use it:

```bash
chmod 600 ~/.sharesies/turn.json
npx github:AnEntrypoint/sharesies#v2.0.24 doctor
```

`doctor` must print `ok   TURN: a relay was granted by …`. A warning there means
the address, user name or password is wrong, or the server cannot be reached.

sharesies says when it starts that it has your server. It uses it only as a late
fallback for `--web` and `--pair`: direct connections are tried first (about 45 s,
sometimes up to 2 minutes) and another guest passes the connection on where one can.
When traffic does go through TURN, the sharing terminal prints a large warning with
the reason. To keep the file elsewhere, add `--turn-config <file>`.
Instead of a file you can give the address with `--turn turn:turn.example.org:3478`
and the other two in the environment variables `SHARESIES_TURN_USERNAME` and
`SHARESIES_TURN_PASSWORD`. A password cannot be written in the address: other
users of your computer can see the commands you run.

- The address must start with `turn:`. Only UDP works from your side: `turns:`
  and `transport=tcp` are refused.
- It is for your end of the connection. Guests are never told your user name or
  password. A guest whose own network blocks UDP altogether may still fail.
- It does nothing for people who join with the `--connect` command.
- Your TURN server sees who connects and how much is sent, not what is on screen.
- sharesies does not print or record the user name or password. A person who can
  type into a program **without** `--sandbox` can read the file, as they can read
  any file of yours.

### When two computers cannot reach each other

Some networks, often a phone network or a company one, do not let two computers
connect directly. If someone else is already watching in a browser and can reach
both, sharesies passes the connection through that person by itself, after trying
directly for 15 seconds. Their page cannot read any of it. You see
`has no direct path; passed on, sealed, by browser peer …`, and the page of the
person who could not connect says `Connected, through another guest` or
`Connected (read-only), through another guest`.

- The two guests learn each other's network address. Each person watching can
  untick `Pass the connection on for a guest who cannot connect`, and you can turn
  it all off by adding `--no-carry` when you start sharing.
- With nobody else there, the page says that the two computers cannot reach each
  other. The person can try another network, such as a phone hotspot, or you can
  ask someone else to join first.
- It works for browser guests of a `--web` share, not for `--connect` or Zellous.

### Share to a browser: the hosted page

The browser page is already hosted and needs no server from you. One flag on the host command prints a link a guest opens in any browser — no install, no extension, no account:

```bash
npx github:AnEntrypoint/sharesies#v2.0.24 --web htop
```

sharesies prints two invites for the same session. Send a guest with a terminal the `Terminal guest:` command; send everyone else the `Browser guest:` link. The guest opens the link, sees the same screen, and cannot type. Keep the host terminal open and the shared program running for as long as you share; pressing `Ctrl+C` there, or the program exiting, ends the share. Sharing also stops after 4 hours by default (change it with `--expires`).

To let a browser guest type, add `--input` and send only that invite to a person you trust:

```bash
npx github:AnEntrypoint/sharesies#v2.0.24 --web --sandbox --input bash
```

Without `--sandbox`, whoever types acts as you on your computer: read [What a person who can type can do](#what-a-person-who-can-type-can-do) first. A guest who was sent only the short invite (the part after `#` in the link) can paste it into the box at the top of the page instead of opening the full link.

Run `doctor` once before your first browser share. It checks the relays browser guests use to find you and says what to fix, including your own TURN server for strict company or mobile networks ([Your own TURN server](#your-own-turn-server)).

If a guest sees nothing: the host terminal may be closed or the program exited (share again and send the new link); the link may have been cut off while copying (send the whole line again); or an old copy of the page is cached (hard-refresh with `Ctrl+Shift+R`). The page itself lists these on its opening screen.

#### Run the page yourself

The hosted page is the default. To serve your own copy — on your machine or anywhere static files are served — clone the repository, then one command builds the page and serves it at `http://127.0.0.1:4173/`:

```bash
git clone https://github.com/AnEntrypoint/sharesies.git
cd sharesies
npm run serve:web
```

Then name your page when sharing; the printed browser links point at it instead of the hosted one:

```bash
npx github:AnEntrypoint/sharesies#v2.0.24 --web --web-base http://127.0.0.1:4173/ htop
```

On GitHub, pushing changes under `web/` to `main` redeploys the hosted page by itself (`.github/workflows/pages.yml`); it publishes only the built page (`index.html`, the bundle and its vendor files), never the repository's check scripts. On a fork, run the **Deploy GH Pages client** workflow once: it turns GitHub Pages on for the fork and prints the page address you can pass to `--web-base`.

## 3. Share a terminal with an invite

```bash
npx github:AnEntrypoint/sharesies#v2.0.24 htop              # people can watch
npx github:AnEntrypoint/sharesies#v2.0.24 --input htop      # and one invite that can type
npx github:AnEntrypoint/sharesies#v2.0.24 --invite ana --invite bo:input htop   # one each
npx github:AnEntrypoint/sharesies#v2.0.24 --web htop        # also a link for a browser
```

sharesies prints the invites, then starts the program in your terminal. Send an
invite to a person over a channel you trust. They run the printed
`--connect` command, or open the printed link.

- **An invite is a password.** Anyone who gets a copy gets in. Give each person
  their own with `--invite name`, so you can remove one of them.
- **Roles.** A *view* invite lets a person watch. An *input* invite
  (`--invite name:input`, or `--input`) lets them type and change the size of the
  terminal.
- **Watchers see the whole screen**, including what was already on it when they
  joined. Do not display secrets.
- **There is no question at your end for invites.** A person with an input invite
  can type the moment they connect.
- At most 16 people at once, 12 of them watching.
- Sharing stops after 4 hours. Change it with `--expires 30m`, `2h` or up to
  `7d`. When it stops, the program keeps running for you alone.

The program starts in a new empty folder. Use `--cwd .` to start it where you
are.

### Managing people while you share

In your terminal press `Ctrl+]`, then:

| Keys | What happens |
| --- | --- |
| `l` | list who is connected, with a number for each |
| `k` number Enter | disconnect that person. They can come back with the same invite |
| `x` number Enter | cancel that person's invite: everyone using it is dropped and it stops working |
| `r` number Enter | that person may only watch from now on |
| `g` number Enter | let that person type (only if you started with an input invite) |
| `p` | panic: drop everyone and cancel every invite |

`Ctrl+]` twice sends one `Ctrl+]` to the program. **`Ctrl+C` in your terminal ends
the whole share**; it is not passed to the program.

To remove someone for good, use `x`. If you started with `--key`, the same
invites work again the next time you start; change the key to retire them.

### Check a share while it runs

In a second terminal on the same computer, give the command you started with the
word `check` and an invite, or a link in quotes:

```bash
npx github:AnEntrypoint/sharesies#v2.0.24 check "<invite or link>"
```

It reads what the audit log says of that share (until when it runs, which invites
can type, which sandbox, whether anything is asked of you), tries that sandbox
again, asks the relays whether a link can be found, **joins as a guest** for a
moment and says what a guest gets, and looks at your network. Each line is `ok`,
`warn` or `fail`, with what to do. It prints neither the invite nor your screen, types
nothing, and shows up in your list of guests and your log. It runs on your
computer, so it cannot show that a person elsewhere gets in. If the share was
started with `--audit-log`, name the same file. Others who use your computer can
read the commands you run, and the invite is in this one. A Zellous share has no
invite, so there is nothing to give it.

### What your guest does

They run the command you sent, which needs Node.js: it names the release file, so
git is not needed. Someone without Node.js can use a `--web` link. A watcher leaves with `Ctrl+C`. A person who can
type leaves with `Ctrl+]` then `q`, because their `Ctrl+C` goes to your program.

## 4. Share a terminal through Zellous

With Zellous, people are named accounts and you choose in Zellous who gets in.
The Zellous screens for this are still being built, so their wording may differ.

1. In Zellous, ask for a pairing code. It starts with `zpair1` and lasts five
   minutes.
2. Run `npx github:AnEntrypoint/sharesies#v2.0.24 --pair <code> htop`. Add `--input` if
   anyone should be able to type, with one of two things beside it. `--sandbox` on
   Linux runs the program in bubblewrap or Docker. `--danger-shell` shares it with
   no sandbox, on any system: whoever you let type then acts as you on that
   machine, and Zellous warns them of it. With neither, or under another sandbox,
   people can only watch.
3. sharesies shows whose code it is. Type `yes` only if that is you. Never run a
   code someone else sent you: its owner would control the share. From 2.0.15, if
   you asked for typing and there is no sandbox, the same question says what that
   means.
4. It then shows six words. Confirm in Zellous only if Zellous shows the same
   six words.
5. In Zellous, grant people or roles the right to watch or to type.

No invites are printed, and from 2.0.14 the share does not use HyperDHT, where nobody
could join it. The share lasts as long as Zellous signs it for, at most
24 hours, or the shorter time you give with `--expires`.

### The question at your terminal

Even with a grant to type, a person only watches until you agree:

```
sharesies: npub1… (nickname: ana, roles: admin) asks to type into this session
sharesies: press Ctrl+] then y to allow, or Ctrl+] then n to refuse
```

Check the `npub`, which identifies the account; anyone can choose any nickname.
If you do nothing for a minute, the answer is no. The same person can make you
be asked at most three times an hour. If sharesies runs without a keyboard, nobody
gets to type.

### If strangers keep your people out

Anyone who reads the public relays can crowd a share with made-up newcomers.
From 2.0.18, a Zellous terminal share or file store keeps places for people who
show it, privately, that they have access; 2.0.17 and earlier do not. If someone
floods it with more than 20 false claims of access a second, that stops helping: at
30 a second in our test most people with access stayed out while it lasted.

### Removing people

- In Zellous: withdraw the grant, or kick or ban the person. Server admins can do
  this too.
- At your terminal: `Ctrl+]`, then `k` number Enter removes them for the rest of
  this share, `r` number Enter makes them a watcher for the rest of this share,
  `p` ends the share. `x` and `g` do not apply here.

If your computer loses touch with the relays, people who could type become
watchers, and then everyone is dropped.

## 5. Share a web app on your computer

For a web page that runs on your machine, such as a preview server on port 3000.
This works only through Zellous, and **the Zellous page that shows the app is not
released yet**.

```bash
npx github:AnEntrypoint/sharesies#v2.0.24 --pair <code> --forward 3000 --forward-label "my preview"
```

Start your app first. Pairing is the same as above.

- **Your app thinks every visitor is you, sitting at your computer.** Many
  development tools, notebooks and admin pages ask for no password from your own
  computer. Whatever you could do on that page, a person you grant can do.
- By default people can only read (the app receives `GET`, `HEAD` and
  `OPTIONS`). Some apps change things on a `GET` too.
- `--forward-full` also offers sending forms, changing and deleting. It is given
  to named people only, and your terminal asks you about each one.
- Ports of databases, debuggers and anything below 1024 are refused unless you
  add `--forward-sensitive`. Do not add it unless you know what listens there.
- It lasts 1 hour, at most 24 with `--expires`. `Ctrl+]` then `l`, `k`, `r` or `p`
  works as above, and `Ctrl+C` stops.
- If you restart your app, the share ends (Linux). On other systems nothing
  notices if a different program takes over the port, so stop sharing before you
  stop the app.

## 6. Let programs post to Zellous

A bot is a program on your machine that posts to the Zellous channels you name,
when something calls its webhook: a build server, a monitor, a script of yours.

1. In Zellous: server menu, Bots, choose the channels, ask for a pairing code.
2. On the machine that will run the bot:

```bash
npx github:AnEntrypoint/sharesies#v2.0.24 bot --pair <code> --name "Build robot"
```

3. Type `yes`, compare the six words, confirm in Zellous.
4. It prints the address of its webhook once. Keep it: whoever has it can post as
   the bot.

```bash
curl -d '{"text":"build passed"}' http://127.0.0.1:8787/hook/<token>
```

Later, `npx github:AnEntrypoint/sharesies#v2.0.24 bot` runs it again, and
`npx github:AnEntrypoint/sharesies#v2.0.24 bot rotate main` gives the webhook a
new address. Remove the bot in Zellous to stop it posting. By default only this
machine can call it; `--listen` opens it further, without encryption, so put a
server that provides TLS in front of it. `--hmac` makes callers sign what they
send, `--hook <label>=<channel>` adds a webhook for another channel, and
`--bot-file` keeps a second bot apart. Behind your own proxy,
`--trust-proxy-header <name>` tells callers apart by the address the proxy writes
there; give it only if nothing but the proxy can reach the bot.

## 7. Keep the files of a server

An admin can run a store: members of the channels it serves leave files with it and
get them again over peer to peer connections.

If you run one, know what you take on:

- You keep on your computer whatever members deposit, and you answer for it.
- A member who connects shows your computer their network address, and you can see
  who deposited what. If you are the member, the person running the store sees yours.

1. In Zellous, open "File stores" from the server menu and get a command.
2. Run it on the computer that will keep the files. It looks like this:

```bash
npx github:AnEntrypoint/sharesies#v2.0.24 store --pair <code> --name "Shelf"
```

3. Compare the six words in the terminal and in the page, then choose the channels,
   the sizes and who may deposit.

Later, `npx github:AnEntrypoint/sharesies#v2.0.24 store` runs it again. It works only
while it runs. `--quarantine on` holds new deposits back until you release them,
`--approve-depositors on` makes each new depositor wait for your approval, and
`store list`, `store release <hash>`, `store approve <npub>` and `store remove <hash>`
look after what it holds. The limits are in the design note,
`docs/notes/file-store-capability.md` in the repository.

## 8. Keep a bot or a store running

Since 2.0.11. A bot or a store works only while
it runs. First set it up at a terminal as above: pair it, let a bot show you its
webhooks, then stop it with Ctrl+C.

### Linux with systemd

This needs a home folder under `/home` or `/root`, and a system that lets a user's
service confine itself. Ubuntu 22.04 does. Recent Ubuntu releases restrict this by
default: there the service ends with status 218 and stays stopped, and it is never run
unconfined. There, run the program in a terminal, or have an administrator set up
[a service for the whole machine](#a-service-set-up-by-an-administrator).

Put a copy of the release file in a folder of its own. Keep `--prefix`: without it
npm may install into a folder further up and remove what is there. (Check the file's
sum first, as under [the release file](#the-release-file-the-versions-that-were-tested).)

```bash
npm install --prefix ~/apps/sharesies --ignore-scripts <address of the release file>
```

Run it once from there, so that it has everything it needs, and stop it again. Then
let it write its own service file (for a store; for a bot write `bot`):

```bash
node ~/apps/sharesies/node_modules/sharesies/sharesies.mjs store
mkdir -p ~/.config/systemd/user
unit=$(node ~/apps/sharesies/node_modules/sharesies/sharesies.mjs store service) &&
  printf '%s\n' "$unit" > ~/.config/systemd/user/sharesies-store.service &&
  systemctl --user daemon-reload &&
  systemctl --user enable --now sharesies-store.service
loginctl enable-linger
journalctl --user -u sharesies-store.service
```

The last two keep it running after you log out and show what it says. The service
sees an empty home folder except for its own files, and cannot change the system or
its own program. It still reaches the network.

It is started again after a failure, a minute later at first and up to a quarter of
an hour apart. It stays stopped when starting again cannot help: it was never
paired, a file of its own is wrong, or the server no longer grants it anything.
`journalctl` says which. After putting that right:
`systemctl --user restart sharesies-store.service`. After a new release, install it
into the same folder and write the service file again.

The two service files were started on GitHub's test machines with Ubuntu 22.04, and
on a newer Ubuntu test machine set up to allow them: each came back after being
killed, tried again while its port or its relays were unavailable, and stayed stopped
once its grant was revoked. If one does not start, `journalctl` shows the reason. The program checks that the
system really did confine it and stops if not.

### A service set up by an administrator

Since 2.0.12. It works where a user's service cannot, and changes no protection of
the system. It needs `sudo`, and a `node` installed for the whole machine, not one
inside a home folder, with `/opt` writable by root only, as it normally is (a `+` in
`ls -ld /opt` means an access list, which may let others write). The
service runs as an account of its own that cannot log in. For a store (for a bot write
`bot` everywhere, and keep the webhook address it shows you):

```bash
sudo useradd --system --shell /usr/sbin/nologin --home-dir /var/lib/sharesies-store sharesies-store
sudo install -d -m 700 -o sharesies-store -g sharesies-store /var/lib/sharesies-store
curl -fsSLO <address of the release file>
sha256sum <name of the release file>
```

Compare that sum with the one printed [above](#the-release-file-the-versions-that-were-tested)
before going on.

```bash
sudo npm install --prefix /opt/sharesies --ignore-scripts "$PWD/<name of the release file>"
sudo node /opt/sharesies/node_modules/sharesies/sharesies.mjs webrtc-binary
cd /
```

Pair at a terminal, as that account; when it says what it serves, stop it with Ctrl+C:

```bash
sudo -u sharesies-store env SHARESIES_HOME=/var/lib/sharesies-store node /opt/sharesies/node_modules/sharesies/sharesies.mjs store --pair <code> --name "Shelf"
```

Let it write its service file, and start it:

```bash
unit=$(sudo -u sharesies-store env SHARESIES_HOME=/var/lib/sharesies-store node /opt/sharesies/node_modules/sharesies/sharesies.mjs store system-service) &&
  printf '%s\n' "$unit" | sudo tee /etc/systemd/system/sharesies-store.service >/dev/null &&
  sudo systemctl daemon-reload &&
  sudo systemctl enable --now sharesies-store.service
sudo journalctl -u sharesies-store.service --no-pager
```

The service sees empty home folders, can write only in `/var/lib/sharesies-store` and
cannot change its own program. Anyone who may act as that account, and any
administrator, can read its key and its files. It is restarted and stays stopped as
the user's service does. After a new release, repeat the download and the two `sudo`
lines that install it, then `sudo systemctl restart sharesies-store.service`.

These commands, filled in, were run on GitHub's test machines with Ubuntu 22.04 and a
newer Ubuntu, from the 2.0.24 release file, for a store and a bot.

### macOS and Windows

There is no service file and no such restriction. Run it with a LaunchAgent
(`KeepAlive` on unsuccessful exit, `ThrottleInterval` 60) or a Task Scheduler task
(at log on, restart on failure), under an account of its own that holds nothing else.
Neither can be told to stay stopped, so unload it when you take a grant away.

## What a person who can type can do

**Without a sandbox, a person who can type into your program is you.** If the
program can run commands, and shells, editors, pagers and many other tools can,
they can read your files and keys, send them away, delete things, install
software and reach machines on your network. They can also change the log of what
happened. The new empty folder and the cleaned environment do not stop this.

Use 2.0.13 or later for this: `--sandbox` in 2.0.0 to 2.0.12 let a guest out under
firejail and let a contained program act on your terminal; to update, name
`npx github:AnEntrypoint/sharesies#v2.0.24` or take the release file above. `--sandbox` runs the program inside bubblewrap or
Docker, without network, and refuses to share if neither starts. Run `doctor` first: it must say `ok` for at
least one. What the boxed program prints is also cleaned before your own terminal
shows it, so it cannot set your clipboard or your window title; programs that ask
the terminal questions get no answer. Even then the program can read some system
files (with bubblewrap `/usr` and `/etc`), and a sandbox can have faults.
firejail is not offered any more: set up as sharesies set it up, a guest inside
could reach the Docker socket and other sockets of yours.

On GitHub's test machines with Ubuntu 22.04 and a newer Ubuntu, a guest typing
into a shell in either box failed to read the sharer's home or other programs, to
write outside the working folder, to reach the network or Docker, to signal or
write into anything outside, to act on the sharer's terminal, or to leave something
running. **That does not cover your machine**: your versions, settings, a Docker
image of your choosing, macOS or Windows, or a fault in the tool or the system.
From 2.0.14, when your bubblewrap or Docker is not a version that was tried (bubblewrap 0.6.1 and
0.11.1, Docker 28.0.4 and 29.4.2), sharesies says so as it starts. It still shares:
whether that is good enough is yours to decide.

### Do not share a shell with input

- with someone you would not let sit at your unlocked computer;
- on a computer that holds work secrets, SSH keys, wallets or other people's
  data, unless `doctor` shows a sandbox that holds and you started with
  `--sandbox`;
- as an administrator or `root`;
- by posting an input invite in a group chat or anywhere it is kept;
- if you will not be watching.

sharesies refuses to share a shell with input unless you use `--sandbox` or type
`--danger-shell`. The second one means: I accept that these people can do
anything I can.

Watching is much safer, but everything on screen is seen.

## After sharing

`~/.sharesies/audit.log` records who joined and left, what was refused, and how
much was typed. What was typed is recorded only with `--audit-content`.
