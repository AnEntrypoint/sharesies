# Pending validation

- Port forwarding (`--forward`): witness `src/forward/*.test.mjs` and
  `web/forward-browser.mjs`; red checks `fwd-*`.
- Zellous terminal host (`--pair`): witness `src/zellous/*.test.mjs`; red
  checks `cap-*`, `term-*`, `pair-delegation`, `host-ask`.

Last green windows, both on tree 5454d1bcbe:
sharesies-tests (npm test 94/94, node scripts/red-checks.mjs 35 red) and
sharesies-browser (build:web, web/e2e-browser-check.mjs 4/4).
