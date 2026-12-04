# What the Zellous side must provide to the terminal host

Status: for agreement in Zellous `docs/notes/terminal-sharing.md` and
`capabilities-and-grants.md`. The decisions below are the dispatcher's
(2026-12-03). Nothing here is implemented yet. The host never receives the
user's nsec.

## Decisions

- View may be issued by the host owner, or by a server admin whom the host's
  delegation names.
- Input is issued by the host owner only, to a named person, with a consent
  prompt on the host for that person. Never to a role or a whole server.
- Any admin of a server may revoke or kick any share in that server.
- A guest uses a short-lived delegated key, signed by their identity once per
  session, so the signer is not prompted for every connection.
- View targeted at a role needs no per person prompt.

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
  "content": "{\"v\":1,\"host\":\"<host nostr pubkey>\",\"dht\":\"<hex>\",\"session\":\"<hex>\",\"cap\":\"terminal\",\"server\":\"<id>\",\"scopes\":[\"view\",\"input\"],\"admins\":[\"<admin pubkey>\"],\"exp\":0,\"revoked\":false}" }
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
  "pubkey": "<owner, or for view a named admin>",
  "tags": [["d", "grant|<server>|<channel>|<grantee>"], ["p", "<host nostr pubkey>"], ["expiration", "<unix>"]],
  "content": "{\"v\":1,\"cap\":\"terminal\",\"scope\":\"view\",\"target\":{\"user\":\"<pubkey>\"},\"session\":\"<hex>\",\"host\":\"<host nostr pubkey>\",\"exp\":0,\"nonce\":\"<hex>\",\"revoked\":false}" }
```

- `scope` is `view` or `input`. An `input` grant is valid only when the author
  is the owner and the target is `{user}`; the host still prompts for that
  person before their first input.
- A `view` grant is valid from the owner or from a key in the delegation's
  `admins`.
- `target` is exactly one of `{user}`, `{role}`, `{server:true}`.
- Newest `created_at` per `d` wins; equal times break on the lowest event id. A
  revocation is the same `d` with `revoked:true`.
- Any admin of the server may revoke or kick, for any share in that server. That
  is a separate signed event, since it crosses authors: kind 30078,
  `d=revoke|<server>|<session>|<grantee or *>`. The host checks the author's
  admin role from the server's signed role events. A revoke wins over any grant
  older than it.
- `exp` at most 15 minutes ahead, renewed by the granting browser while it is
  open. This bounds how long a withheld revocation can live.

## 3. Guest handshake

The existing HMAC proof is replaced by signatures, so a grant names a person:

1. Once per session the guest's signer (NIP-07) signs a delegation to a key the
   browser generates: kind 30078, `d=guest|<session>|<delegated pubkey>`, `exp`
   at most 12 hours ahead.
2. Guest opens the data channel with its signalling key.
3. Host sends `challenge { nonce, session }`.
4. Guest sends the delegation and an event signed with the delegated key: kind
   22242, tags `["challenge", nonce]`, `["p", host]`, content naming the
   signalling pubkey of this connection.
5. Host verifies both, resolves the strongest live grant for the person, asks the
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

### Batches (format change, the host writes it from 2.0.4; Zellous must read it)

To send relays fewer messages, one kind 4400 event may carry several records. The
event, its tags and the per reader encryption are unchanged. A record alone keeps
the old plaintext. Two or more are written as:

```json
{ "zellous": "audit", "v": 1, "type": "batch", "at": 1700000000,
  "subject": "<only when every record that names someone names the same one>",
  "detail": "grant-used, join, input-enabled",
  "entries": [{ "type": "grant-used", "at": 1700000000, "subject": "<hex>", "scope": "input", "granter": "<hex>" }] }
```

A reader replaces a `batch` by its `entries`, in order, each with the author and
standing of the event and its own `at` and `type`; an entry of type `batch` is
ignored, and so is anything past the 16th. The host writes at most 16 records and
about 6000 bytes of them in one event; one larger record travels alone.
`input-enabled`, `panic`, `share-end` and `requests` are sent at once together
with whatever was waiting; any other record waits until 10 seconds after the
previous event. A reader that does not know `batch` shows one row with the
subject, if shared, and the list of types, and loses scopes, reasons and counts.

## 7. Guest UI obligations

Connect only to the host key named in the grant, render only frames from it,
send no input without the input role, show who is watching and who can type
(the host will send that list as a new frame type, to be agreed), and render the
terminal without clipboard or link escape sequences enabled.
