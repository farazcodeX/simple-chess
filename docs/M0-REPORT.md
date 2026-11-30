# Milestone 0 verification report

The pipeline implementation is on `main`. The real Explorer seed and the milestone acceptance check are pending.

## Implementation log

| Commit | Slice | Verification |
| --- | --- | --- |
| `bdfcfb5` | Node tooling, npm scripts, lockfile, and local secret template | Lint passed |
| `c6f7826` | EPD identity, graph schema, and config validation | Typecheck, lint, and 8 tests passed |
| `3c03400` | Explorer auth, request spacing, retries, and atomic cache | Typecheck, lint, and 14 tests passed |
| `232b742` | Graph walk, pinned opening labels, validator, and CLI coverage | Typecheck, lint, and 23 tests passed |

The request-cap test initially found that attempts were counted only when a progress callback existed. The Explorer slice corrected that before the commit. The tests cover the limit with and without cached positions.

## Fixture seed and validator

I used a temporary copy of the project and two mocked Explorer responses, for the initial position and the position after `1.d4`. No fixture files were added to the repository. Both `npm run seed -- --resume` and `npm run seed -- --offline` produced this summary:

```text
Seed summary {
  positions: 2,
  moves: 1,
  needsReview: 0,
  deepestPly: 1,
  requests: 0,
  cacheHits: 2,
  positionCapReached: false,
  requestLimited: false
}
Deviation candidates (0)
Wrote data/london-white.json
```

The byte comparison printed `Graph bytes match apart from meta.generatedAt`. In the same temporary copy, `npm run check` exited 0 with all 23 tests passing and this validator output:

```text
Validated 2 positions and 1 moves
Nodes per ply { '0': 1, '1': 1 }
Needs review 0
Up to 10 nodes with most children
  1  rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -
  0  rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq -
Top 10 deviation candidates
  None
```

## Live seed and acceptance status

- A clean `npm ci` installed 177 packages successfully. npm emitted warnings about ESLint 9 support and esbuild's install script. The installed tools ran successfully.
- The Explorer probe stopped at the cloud proxy with `curl: (56) CONNECT tunnel failed, response 403`. The proxy returned the denial before an Explorer HTTP response.
- The live dry run exited 1 with `Seed failed: Missing LICHESS_TOKEN in .env.local. See README.md.`
- In the actual checkout, `npm run check` passed typecheck, lint, and all 23 tests. It exited 1 at `Validation failed: ENOENT: no such file or directory, open 'data/london-white.json'`.

After enabling Explorer egress and configuring the local token, run the live dry run, the full seed, the offline comparison, and `npm run check`. Add the live seed summary and validator output to this report and commit the generated graph. Milestone 1 starts only after those checks pass.
