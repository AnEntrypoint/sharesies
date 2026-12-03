# Pending validation

- Streamed request bodies and the forwarding limits without a check before:
  `src/forward/*.test.mjs`; red checks `fwd-stream` to `fwd-lifetime`.
- Paged relay reads: `src/zellous/relays.test.mjs`; red checks `cap-paging`,
  `cap-paging-bound`, `cap-overflow`, `cap-guest-filter`.
- Sandbox report and nickname prompt: `src/zellous/announce.test.mjs`; red
  checks `term-sandbox-report`, `term-sandbox-announce`, `term-nickname`.

Before this pass: Last green window, on tree de1fcbad34: npm test 158/158,
node scripts/red-checks.mjs 90 red, web/e2e-browser-check.mjs 4/4,
web/forward-browser.mjs 1/1 and its 3 browser red checks.

Not witnessed: no real Zellous page has talked to `--pair` or `--forward`, no
public relay carried a share, and `--sandbox` has not run against a real tool.
