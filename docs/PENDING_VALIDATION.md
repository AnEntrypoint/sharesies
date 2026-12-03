# Pending validation

- Grant resolution from wireweave d2fd66a: npm test; red checks `fwd-grant`,
  `fwd-expiry`, `fwd-takedown`, `cap-guest-filter`.
- Short relay pages: `src/zellous/relays.test.mjs`; red checks `cap-paging`,
  `cap-short-pages`, `cap-ignored-until`, `cap-paging-bound`.
- Port takeover: `src/forward/port-owner.test.mjs`, `src/forward/e2e.test.mjs`;
  red checks `fwd-owner`, `fwd-takeover`, `fwd-owner-hidden`, `fwd-owner-start`,
  `fwd-takeover-idle`.

Before this pass: Last green window, on tree 1dc8d384f5: npm test 183/183,
node scripts/red-checks.mjs 115 red, web/e2e-browser-check.mjs 4/4,
web/forward-browser.mjs 1/1 and its 3 browser red checks.

Not witnessed: no real Zellous page has talked to `--pair` or `--forward`, no
public relay carried a share, and `--sandbox` has not run against a real tool.
