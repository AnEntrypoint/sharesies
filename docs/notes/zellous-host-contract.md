# What the Zellous side must provide to the terminal host

Status: proposal from the host side, for agreement in Zellous
`docs/notes/terminal-sharing.md` and `capabilities-and-grants.md`. Nothing here
is implemented yet. The host never receives the user's nsec.

## Today's seam

The host admits a guest through one function: given a proof from a transport
peer, return a grant `{ name, role }` or nothing (`src/access.js`). The session
enforces the role. Zellous replaces where grants come from, not how they are
enforced.

## 1. Delegation: user key to host key

1. The CLI creates a session key pair in memory and prints a pairing string:
   `{ v:1, host:<host nostr pubkey>, dht:<host DHT key>, session:<random 32 bytes>, caps:["terminal"], exp }`.
2. The browser shows what is being delegated (app name, scopes, expiry) and the
   user signs with their own key:

```json
{ "kind": 30078,
  "pubkey": "<owner pubkey>",
  "tags": [["d", "delegation|<session>"], ["p", "<host nostr pubkey>"], ["expiration", "<unix>"]],
  "content": "{\"v\":1,\"host\":\"<host nostr pubkey>\",\"dht\":\"<hex>\",\"session\":\"<hex>\",\"cap\":\"terminal\",\"server\":\"<id>\",\"scopes\":[\"view\",\"input\"],\"exp\":0,\"revoked\":false}" }
```

3. The CLI is started with the owner's public key (public, safe to type or to
   embed in the command the browser shows). It accepts a delegation only if the
   signature verifies, the author is that owner, `host` and `session` are its
   own, and `exp` is in the future and at most 24 h away.
4. Everything the host publishes (session announce, join, input enabled,
   revoke, end) is signed with the session key. A verifier follows
   owner -> delegation -> host key.

## 2. Grants

Per spec architecture 2, with these points fixed for the host:

```json
{ "kind": 30078,
  "pubkey": "<owner, or a key the policy allows to grant>",
  "tags": [["d", "grant|<server>|<channel>|<grantee>"], ["p", "<host nostr pubkey>"], ["expiration", "<unix>"]],
  "content": "{\"v\":1,\"cap\":\"terminal\",\"scope\":\"view\",\"target\":{\"user\":\"<pubkey>\"},\"session\":\"<hex>\",\"host\":\"<host nostr pubkey>\",\"exp\":0,\"nonce\":\"<hex>\",\"revoked\":false}" }
```

- `scope` is `view` or `input`. `input` is a separate grant to a named user,
  never to a role or a whole server without a per person host prompt.
- `target` is exactly one of `{user}`, `{role}`, `{server:true}`.
- Newest `created_at` per `d` wins; equal times break on the lowest event id. A
  revocation is the same `d` with `revoked:true`.
- `exp` at most 15 minutes ahead, renewed by the granting browser while it is
  open. This bounds how long a withheld revocation can live.

## 3. Guest handshake

The existing HMAC proof is replaced by a signature, so a grant names a person:

1. Guest opens the data channel with its signalling key.
2. Host sends `challenge { nonce, session }`.
3. Guest answers with an event signed by its Zellous identity (NIP-07 or its own
   delegated key): kind 22242, tags `["challenge", nonce]`, `["p", host]`, content
   naming the signalling pubkey of this connection.
4. Host verifies it, resolves the strongest live grant for that pubkey, asks the
   policy engine, and for `input` prompts at the host terminal.

## 4. What the host needs from the policy engine

- One pure function usable in Node:
  `decide({ events, server, channel, subject, cap:"terminal", scope, now }) -> { allow, reason, until }`.
  The same code the guest UI uses, published in a package the CLI can depend on.
- The list of event filters it must subscribe to so that function has what it
  needs (roles, bans, timeouts, mutes, memberships, grants).
- Role membership for `{role}` targets from signed events, not from names.

## 5. Revocation timing and relay failure

- Host re-evaluates on every relevant event and at least every 5 s. A ban,
  timeout, demotion or revoke drops the guest within 5 s of the host seeing it.
- Heartbeat: the host needs a successful read from a quorum of the server's
  relays at least every 60 s. Without it, input falls to view, and after 120 s
  all guests are dropped. Missing data is never treated as permission.
- Needed from Zellous: the relay list per server and the quorum rule.

## 6. Audit events

The host will publish, signed with the session key, kind and `d` format to be
chosen by Zellous: `share-start`, `grant-used`, `join`, `leave` (with input
message and byte counts), `input-enabled`, `denied`, `revoke`, `panic`,
`share-end`. No terminal content. Zellous must say whether these are readable by
all members or only by admins, since relays make them public by default.

## 7. Guest UI obligations

Connect only to the host key named in the grant, render only frames from it,
send no input without the input role, show who is watching and who can type
(the host will send that list as a new frame type, to be agreed), and render the
terminal without clipboard or link escape sequences enabled.

## Questions to agree

1. May moderators grant on the owner's host, or only the owner?
2. Is a guest identity signature per connection acceptable with NIP-07 prompts,
   or should guests delegate a key per session too?
3. Do role targets need host side consent per person even for view?
