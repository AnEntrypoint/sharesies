# Pending validation

Nothing is pending. 2.0.4 is tagged on 3e59745. On that tree: npm test 281/281,
node scripts/red-checks.mjs 215 red, web/e2e-browser-check.mjs pass,
web/forward-browser.mjs 1/1 and its 3 browser red checks, no stray process, and
`npx github:AnEntrypoint/sharesies#v2.0.4 --version` answered 2.0.4. Before that,
two of three npm test runs on 474622d hung after every test had passed (see
AGENTS.md); npm test now forces each file to exit.

Audit batches, measured on the live Zellous page, one run each (b8d7d31 before,
1635e29 after), relay.nostrcheck.me: terminal host audit events 11 to 4,
"rate-limited" notices 10 to 14; forwarding host 6 to 4, notices 5 to 8; events
it never answered OK, both hosts, 9 of 29 to 12 of 20. The other five relays sent
no notice. In the after run the first notice came before any audit event was
sent. The page's two browsers share the host's address, so one run each cannot
separate the host from them. No improvement was shown. The live check passed in
both.

Not witnessed: the Zellous page has no controls for a forwarded share, so its read
grant was signed by calling the page library and the guest was Node; no
public TURN server has granted this host a relay, no real TURN server such as
coturn has been used with the own TURN setting (a stand-in relays in the tests), `--sandbox` and `doctor` have not run
against a real sandbox tool, and port takeover detection has run on Linux only.
A HyperDHT guest that stops reading was simulated by stalling the host side
stream, and a stalled WebRTC channel by a stand-in reporting a full buffer.
