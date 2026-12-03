# Web forwarding, host side: threat model and contract

Status: **approved 2026-12-03; the host side is built, nothing public ships.**
Version one is authenticated and member only, inside Zellous (spec
`zellous-platform.md`, architecture 6). Public internet URLs are out of scope.
The isolated share domain is not chosen yet.

## Decisions

- `full` goes to named people only, with a prompt per person at the host, never
  to a role. This replaces the proposal to allow roles.
- HTTP only in version one. WebSocket stays behind `--forward-websockets`, and
  Zellous refuses it for now.
- Events use the session keyed `zellous-` names of the capabilities note; the
  `d` tags and pairing in "Grants" below are replaced by it.
- A forwarded page may be able to ask the guest's signer extension to sign. The
  risk is accepted and shown to the guest.
- The viewer is served from a separate domain with a subdomain per share, which
  the owner still has to choose.

## Shape

```
guest page (isolated origin) -> service worker -> Zellous -> data channel
    -> host agent -> 127.0.0.1:<one port> -> the local web app
```

- The host agent opens no listening port. Guests reach it only over the existing
  peer data channels.
- The destination is fixed when the share starts:
  `sharesies --forward <port> --forward-label <name>`, on a literal loopback
  address (`127.0.0.1`, or `::1` with `--forward-ipv6`). No host name, no second
  port and no range are accepted. One process forwards one port and shares no
  terminal.
- `--forward` refuses to start without a Zellous delegation. There is no invite
  seed mode.
- Guests send structured messages, never TCP bytes. No message has a field for a
  host, port or scheme. The host writes the HTTP request itself.

## Assets

The local app and everything it can reach; the trust it places in loopback
callers; its cookies and tokens; the host's bandwidth and files; the guest's
Zellous session, keys and browser storage; other guests' sessions.

**The central risk: the app sees every forwarded request as coming from this
machine.** Debuggers, notebooks, admin panels and dev servers often skip
authentication for loopback. A grant gives a member whatever the app gives a
local user, including any feature of the app that fetches URLs, reads files or
runs code. The caps below do not change that.

## Sensitive ports

Refused unless the host adds `--forward-sensitive`: every port below 1024, and
1433, 1521, 2049, 2375, 2376, 2379, 2380, 3306, 3389, 5432, 5672, 5900-5909,
5984, 6379, 6443, 8001, 8500, 9200, 9222, 9229, 10250, 11211, 11434, 15672 and
27017. The confirmation names the port and its usual service. A port number is
only a hint; a debugger on another port is not recognised.

## Grants

The terminal contract (`zellous-host-contract.md`) applies: delegation, guest
delegated key and challenge, newest wins, `exp` at most 15 minutes, any server
admin may revoke or kick.

```json
{ "v": 1, "cap": "forward", "port": 3000, "label": "docs preview",
  "scope": "read", "target": {"user": "<pubkey>"},
  "session": "<hex>", "host": "<pubkey>", "exp": 0, "nonce": "<hex>", "revoked": false }
```

- `d=grant|<server>|<channel>|<grantee>`. `port` must equal the forwarded port.
  `target` is `{user}` or `{role}`. There is no whole server or anonymous
  target.
- `read`: `GET`, `HEAD`, `OPTIONS`, no WebSocket. This limits methods, not
  effects: an app that changes state on `GET` is still changed.
- `full`: also `POST`, `PUT`, `PATCH`, `DELETE`, and WebSocket if the host
  allowed it. Issued by the owner only, with a per person host prompt.
- `read` may be issued by the owner or an admin named in the delegation.
- A share expires after 1 hour by default, 24 hours at most.

## Channel messages

| Direction | Message |
| --- | --- |
| guest to host | `request {id, method, path, headers, length}`, `body {id, bytes}`, `end {id}`, `abort {id}` |
| guest to host | `socket-open {id, path, protocols}`, `socket-data {id, binary, bytes}`, `socket-close {id, code}` |
| host to guest | `share {label, scope, exp, limits}`, `response {id, status, headers}`, `body`, `end`, `error {id, reason}`, `socket-*`, `notice` |

Unknown message types, unknown fields, reused ids and chunks over 16 KiB end the
guest's connection.

## Requests

- `method` is one of the seven above. `CONNECT`, `TRACE` and anything else are
  refused.
- `path` is origin form: it starts with one `/`, is at most 8 KiB, and holds no
  space or control character. `//...`, `*` and absolute URLs are refused.
- Headers are an allow list: `accept`, `accept-language`, `authorization`,
  `cache-control`, `content-type`, `if-modified-since`, `if-none-match`,
  `range`, `x-csrf-token`, `x-requested-with`, `x-xsrf-token`, plus names the host
  adds with `--forward-header`. An allow list because apps trust many different
  proxy identity headers. At most 100 headers and 32 KiB.
- The host sets `Host: localhost:<port>`, `Origin: http://localhost:<port>` on
  requests that had the share's own origin, `Accept-Encoding: identity`, and the
  framing headers from the bytes it actually holds. No `Transfer-Encoding`, no
  `Expect`, no forwarded address headers.
- This rewrite deliberately passes the app's own host and origin checks. So the
  share's origin check happens in Zellous and in the grant, not in the app.
- Each request uses a new connection to the app, parsed strictly, then closed.

## Responses

- Allow list: `content-type`, `content-range`, `content-disposition`,
  `accept-ranges`, `etag`, `last-modified`, `cache-control`,
  `content-security-policy`, `location`.
- `Location`: an address on the forwarded loopback port becomes a path.
  Relative addresses pass. Every other address, including other local ports and
  private or metadata addresses, becomes an error page naming it. The host never
  follows a redirect.
- Cookies: the host keeps a cookie jar per guest session, in memory. `Set-Cookie`
  never reaches a guest and a guest's `Cookie` is ignored. Guests never share or
  see app sessions. Apps whose scripts read cookies will misbehave.
- Content: `X-Content-Type-Options: nosniff` always; a missing type becomes
  `application/octet-stream`; `Cache-Control: no-store` replaces public caching.
- CSP: the host adds a second policy, so the app's own still applies (its
  `frame-ancestors` is removed): `default-src 'self'; script-src 'self'
  'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self'
  data: blob:; connect-src 'self'; form-action 'self'; base-uri 'self';
  object-src 'none'; frame-ancestors 'self' <zellous origin>`. Pages that need outside
  resources will not load them.

## WebSocket and upgrades

Off unless the host adds `--forward-websockets`, and then `full` scope only. A
service worker does not see WebSockets, so the guest side replaces
`WebSocket` in the page with one that sends `socket-*` messages, and
`connect-src` blocks the real one. The host performs the upgrade itself against
the same port and path rules. Every other upgrade, including `h2c`, is refused.
Extensions are not negotiated.

## Caps

| Limit | Per guest | Per share |
| --- | --- | --- |
| Concurrent requests | 8 | 32 |
| Requests | 20 per second, burst 100 | 100 per second |
| Request body | 10 MiB | |
| Response body | 50 MiB | |
| Throughput, both ways | 2 MiB/s, burst 10 MiB | 8 MiB/s |
| Bytes for the whole share | | 1 GiB, raised only by the host |
| WebSockets, message size | 4, 1 MiB | 16 |
| Time to response headers; idle socket | 30 s; 10 min | |

Reading from the app pauses while a guest's channel buffer is above 1 MiB.
Forwarding does not use the public demo TURN servers: a guest who cannot connect
directly needs a TURN server the owner configured.

## Guest obligations (Zellous)

- Show an interstitial before the first load naming who shares (from the verified
  delegation), the label and the expiry, saying the page is not Zellous and must
  never be given a password or key, with a report button.
- Keep that name and a close button outside the frame while it is open.
- Frame: `sandbox="allow-scripts allow-forms"` plus `allow-same-origin` only
  under decision 1; no top navigation, popups, downloads or modals;
  `allow=""`; `referrerpolicy="no-referrer"`.
- The isolated domain serves only the bootstrap page and its service worker, so
  a forwarded app cannot register its own. Storage for a share is cleared when it
  ends.
- The service worker answers every request from the page and refuses any other
  origin.

## Kill switch, revocation and failure

| Event | Effect |
| --- | --- |
| Host `Ctrl+]` `p`, or process exit | All requests and sockets are aborted at once; nothing more is sent to the app. |
| Host kick or revoke | The same for that guest or grant. |
| Admin revoke, ban, timeout, demotion | Within 5 s of the host seeing it. |
| Grant or share expiry | At the deadline, in flight responses included. |
| Relay quorum lost | After 60 s `full` falls to `read`; after 120 s everyone is dropped. |
| App stops listening | Requests fail with an error; the share stays until it ends. |
| Port taken over by another process | Linux: the share ends. Before each request, web socket and response, and every 2 s, the listening sockets are compared with those at start; a new one is accepted only from a process that held the port then, so restarting the app ends the share. Another user's process cannot be identified, so any new listener ends it. Nothing is detected on other systems, and the share says so. A takeover between the check and the connection is seen only by the next check. |

## Audit

Share start and end (port, label), grants used, join, leave, each request
(guest, method, path without query, status, bytes each way), sockets, redirects
blocked, refusals, revokes, panic. Never bodies, headers, cookies or query
strings. Paths can still be private, so Zellous should show them to admins only.

## Abuse cases

Each red check removes the safeguard and must make its test fail. The tests use a
real local web server, a second server on another port as the thing that must not
be reached, and for guest rows a real browser from the first screen.

| # | Abuse | What stops it | What is left | Red check: remove, then observe |
| --- | --- | --- | --- | --- |
| F1 | SSRF: a guest aims the host at another host, port or the metadata address | No destination field; origin form paths only; literal loopback address and port fixed at start | The app's own URL fetching (F19) | `fwd-target`: the path check; an absolute or `//` path is accepted |
| F2 | SSRF through a redirect | The host never follows; foreign `Location` is replaced | none known | `fwd-redirect`: the rewrite; a redirect to the other server reaches the guest |
| F3 | DNS rebinding, or a hosts file pointing `localhost` elsewhere | The host resolves no names; names are refused as a target | The rewritten `Host` switches off the app's own rebinding defence for granted guests | `fwd-loopback`: the literal address rule; a name is accepted |
| F4 | Request smuggling through path or header values or double framing | Structured messages; strict validation; framing written by the host | Bugs in Node's HTTP client | `fwd-framing`: validation; a CR LF value produces a second request at a raw TCP app |
| F5 | One guest's response poisons another's | A new connection per request, strict parser | none known | `fwd-fresh`: connection reuse; a trailing second response is delivered to the next request |
| F6 | Open proxy: a stranger, or a member without a grant, uses the share | Handshake and live grant for this port before any request; no `CONNECT`; no public address | A granted member can relay what they see | `fwd-grant` and `fwd-method`: the checks; the app receives the request |
| F7 | A database, debugger or daemon is shared by mistake | Sensitive port refusal | Unlisted ports | `fwd-sensitive`: the list check; port 9229 starts |
| F8 | A guest forges identity or address headers the app trusts | Request header allow list | Headers the host adds itself | `fwd-headers`: the list; `x-forwarded-user` arrives |
| F9 | A guest steals or borrows another session | Per guest jar on the host | `authorization` values the page itself holds | `fwd-cookies`: jar separation; guest B gets guest A's session |
| F10 | Upgrade tunnels raw traffic | Only WebSocket, opt in, `full`, same path rules | Whatever the app's socket protocol allows | `fwd-upgrade`: the checks; `h2c` or an unasked socket reaches the app |
| F11 | A `read` guest writes | Method list by scope | Apps that write on `GET` | `fwd-scope`: the check; `POST` arrives |
| F12 | Request or bandwidth flood, huge or endless responses, slow readers | Every row of the caps table, backpressure, timeouts | Load inside the caps | `fwd-rate`, `fwd-size`, `fwd-bytes`, `fwd-backpressure`: one per limit; the excess reaches the app or memory grows |
| F13 | Access outlives the host's or an admin's decision | Kill switch, revocation, expiry abort in flight work | Bytes already delivered | `fwd-kill`, `fwd-revoke`, `fwd-expiry`: the abort; a streaming response keeps arriving |
| F14 | Phishing: the page imitates Zellous or asks for the key | Interstitial, permanent label, separate domain, no top navigation or popups | A guest who types a secret anyway | `fwd-warning` and `fwd-isolation` (browser): the frame loads without the interstitial, or can read or navigate the parent |
| F15 | The page sends what it sees elsewhere or loads outside content | Added CSP and the service worker's same origin rule | Navigation of its own frame can leak a URL | `fwd-csp`: the policy; the page reaches the second server |
| F16 | A file is run as a page by content sniffing | `nosniff` and the type default | Wrong types sent by the app | `fwd-nosniff`: the header; an untyped script runs |
| F17 | Illegal or abusive content is shared | Member only, named sharer, report button (kind 1984 naming the share), any server admin can revoke, audit | Content is not inspected; what was seen cannot be recalled | `fwd-takedown`: admin revocation; a reported share stays reachable after an admin revokes it |
| F18 | The page asks the guest's signer extension to sign | Interstitial warning and the extension's own prompt only | **Not defended** | none possible from this side |
| F19 | The app itself is abused: it fetches URLs, reads files, runs code | Nothing here: this is what the grant gives | Share only apps you would give that person locally | none; stated in the confirmation |
| F20 | Nobody can tell who did what | Audit | The host user can edit the local log | `fwd-audit`: the record; a request or refusal is missing, or a query string appears |

## As built, and where it differs from the two notes

- Messages travel in frame `FORWARD 10`: a 4 byte big endian header length, the
  JSON header, then bytes. The role frame carries `read` or `full`; the expiry
  is in the watchers frame, not in `share`.
- `socket-data` has a `more` flag for messages over 16 KiB.
- `frame-ancestors` includes `'self'`: in Zellous's shape the app is framed by
  the bootstrap page on its own origin, which Zellous frames.
- Request bodies are streamed to the app. The `share` message gives
  `limits.window` (1 MiB): a guest may have that many body bytes of one request
  outstanding, and gets `{t:"credit", id, size}` as the app takes them. Sending
  past the window ends the connection. With 32 requests a share holds at most
  32 MiB. A body that stalls for 30 s, or is not finished in 120 s, is dropped,
  and the app may by then have seen part of it.
- A web socket whose app stops reading is closed once 1 MiB waits for it, and
  one message may arrive in at most 256 `socket-data` frames.
- A guest may send 2000 messages a second (burst 8000). An empty `body` frame,
  more messages than that, or more than 100 refused requests and socket openings
  (then one a second) ends the connection, and nothing more from it is read.
- Socket openings count against the request rates.
- `report-uri` and `report-to` are removed from the app's own policy, and a
  response with a status outside 200 to 599 is replaced by an error.
- Navigation of the frame itself, by redirect to another site or by meta
  refresh to another local port, happens in the guest's browser without passing
  the host. Only the `frame-src` policy of the framing page can stop it.
- Over the throughput rate, responses wait and request bodies are refused.
- Signed audit carries requests as `requests` records, at most one each 10 s,
  50 entries and a count of those left out. The local log has every one.
- Run as `sharesies --pair <code> --forward <port>`; `--forward-full` offers
  full access, `--forward-origin` names who may frame the page (default
  `https://anentrypoint.github.io`).
- Forwarding uses a public STUN server and no TURN; only the SDK can add one.

## Red checks as built

Rows F1 to F13, F16, F17 and F20 have the `fwd-*` checks of the same name in
`scripts/red-checks.mjs`, with `fwd-stall`, `fwd-timeout`, `fwd-concurrency`,
`fwd-throughput`, `fwd-downgrade`, `fwd-strict` and `fwd-policy` besides. The
limits added since have `fwd-stream`, `fwd-window`, `fwd-window-share`,
`fwd-credit`, `fwd-slow-body`, `fwd-upload-rate`, `fwd-share-concurrency`,
`fwd-share-rate`, `fwd-response-headers`, `fwd-extra-header`, `fwd-sockets`,
`fwd-share-sockets`, `fwd-socket-size`, `fwd-socket-idle`, `fwd-socket-backlog`,
`fwd-signed-audit`, `fwd-pair-only` and `fwd-lifetime`.
F15 and F16 also run in a real browser (`fwd-csp`, `fwd-sniffed`), and F14's
isolation half as `fwd-isolation`, all in `web/forward-browser.mjs`, which serves
the page from a second local origin through a small reference guest. That guest
is test code. F14's warning is Zellous's `web-warning`. F18 has no check: nothing
stops it. F19 has `fwd-confirm` for the stated warning only.

## Asked of Zellous

`cap:"forward"` with `read` and `full`; the isolated domain, its bootstrap page
and service worker; the interstitial, label and report flow; a size counter; who
may read request audit records; a TURN setting per server.
