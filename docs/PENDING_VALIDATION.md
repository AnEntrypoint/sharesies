# Pending validation

Nothing is pending. 2.0.6 is tagged on cafafcc. After it, on d627a49 (not tagged:
paging over one subscription, `sharesies bot`, the wireweave pin 276a29f):
npm test 302/302, `node --test` without a forced exit 302/302,
web/e2e-browser-check.mjs pass, web/forward-browser.mjs 1/1, 244 red and 3 browser
red of 247 rows, no stray process. web/zellous-live-check.mjs against the deployed
page passed by clicks: terminal share, forwarded share and bot.

Not witnessed: the named admin controls of a forwarded share were not clicked on
the live page; no page opens a forwarded app yet, so its guest was Node; a GitHub
event and a signature were sent to the bot by tests only; no public TURN server has
granted this host a relay, no real TURN server such as coturn has been used with
the own TURN setting (a stand-in relays in the tests), `--sandbox` and `doctor`
have not run against a real sandbox tool, and port takeover detection has run on
Linux only. A HyperDHT guest that stops reading was simulated by stalling the host
side stream, and a stalled WebRTC channel by a stand-in reporting a full buffer.
