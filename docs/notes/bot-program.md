# `sharesies bot`: a bot with incoming webhooks

The program side of Zellous P5. The rules and the contract are
`docs/notes/bots-and-webhooks.md` in zellous; the rules run from `wireweave`.
In releases from 2.0.7.

## Use

In Zellous: server menu, Bots, choose channels, Get a pairing code. On the machine
that runs the bot:

```bash
npx github:AnEntrypoint/sharesies#v2.0.10 bot --pair zpair1... --name "Build robot"
```

Type `yes`, compare the six words, confirm in Zellous. The program prints each new
webhook address once, then listens. Later runs: `npx github:AnEntrypoint/sharesies#v2.0.10 bot`. A new
token: the same with `bot rotate main`, while it runs or not.

```bash
curl -d '{"text":"build passed"}' http://127.0.0.1:8787/hook/<token>
```

- `--hook <label>=<channel>` adds a webhook for another channel of the grant;
  `--hmac` makes new ones also need `X-Hub-Signature-256`.
- `--listen <address:port>`: loopback by default. Anything else is plain HTTP;
  put TLS in front of it.
- The body is JSON: `{"text": "..."}`, or a GitHub `push` or `issues` event sent
  as `application/json`.
- Answers: 200 posted (or a delivery id seen in the last hour), 400 nothing to
  post, 404 wrong token or signature or the grant no longer allows, 413 over
  16 KB, 429 past the grant's messages a minute, 503 the policy relays cannot be
  read.

## What it keeps

`~/.sharesies/bot.json` (or `--bot-file`), readable by its owner only or refused:
the bot key, who paired, the server, the relays and each webhook's channel with a
SHA-256 of its token. A signature secret is kept as it is, since checking a
signature needs it. A token or secret is written to a terminal once; without a
terminal none is made or replaced.

## Choices the contract leaves open

- Only grants signed by the admin who paired count. Another admin's renewal is not
  taken; pair again.
- A channel whose id is 32 hex characters is never posted into: it may be a
  private channel, and this program holds no channel key, so its post would be in
  the clear.
- Five wrong tokens or signatures in a minute and the program answers that address
  nothing at all, right token included. Behind a tunnel or proxy every caller has
  one address, so anyone who can reach it can silence all callers for a minute.
  `--trust-proxy-header <name>` (off unless given, not kept in the bot file; from
  2.0.8) takes the caller's address from that header instead: the last entry, which
  is the one your proxy adds, and the connection's own address if that entry is not
  an IP address. Give it only when nothing but your proxy can reach the port:
  anyone else can write the header and so escape the silence or put it on another.
- A restart reads the bot's own posts of the last minute, so it does not reset the
  limit.
- The audit counts of refused and limited calls are published every 20 s.

## Checks

`src/bot/bot.test.mjs`, `src/bot/guards.test.mjs` and `src/bot/proxy.test.mjs`, each safeguard with a row in `scripts/red-checks.mjs`
(`bot-*`). `web/zellous-live-check.mjs` clicks through the live page;
`ONLY=bot` runs just that part.
