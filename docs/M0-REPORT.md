# Milestone 0 verification report

The pipeline implementation is on `main`. The default provider is ChessDB. The live seed and live-data acceptance checks will run on the user’s computer.

## Original Lichess implementation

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

## Original Lichess connectivity checks

- A clean `npm ci` installed 177 packages successfully. npm emitted warnings about ESLint 9 support and esbuild's install script. The installed tools ran successfully.
- The Explorer probe stopped at the cloud proxy with `curl: (56) CONNECT tunnel failed, response 403`. The proxy returned the denial before an Explorer HTTP response.
- The live dry run exited 1 with `Seed failed: Missing LICHESS_TOKEN in .env.local. See README.md.`
- In the actual checkout, `npm run check` passed typecheck, lint, and all 23 tests. It exited 1 at `Validation failed: ENOENT: no such file or directory, open 'data/london-white.json'`.

The Lichess path stays available for runs with a token. The live milestone checkpoint now uses ChessDB.

## ChessDB implementation log

| Commit | Slice | Verification |
| --- | --- | --- |
| `e091e8d` | Opening source interface and Lichess adapter | Typecheck, lint, and 23 tests passed |
| `80a1c2f` | Typed ChessDB transport, retries, and separate cache keys | Typecheck, lint, and 33 tests passed |
| `a88cc11` | Evaluation selection, metadata, validator, and unknown-leaf reporting | Typecheck, lint, and 39 tests passed |
| Offline verification and documentation | Read-only byte comparison and CLI smoke coverage | Full fixture check passed with 40 tests |

## ChessDB fixture verification

An isolated copy used mocked responses and four cached positions. `npm run seed -- --max-requests 20` retained the cache and left the graph absent. A separate mocked transport test exercised the actual 20-request cutoff. The subsequent full fixture seed printed:

```text
Seed summary {
  positions: 4,
  moves: 3,
  needsReview: 2,
  deepestPly: 2,
  requests: 0,
  cacheHits: 4,
  positionCapReached: false,
  requestLimited: false,
  unknownLeaves: 2,
  unknownLeavesByPly: { '2': 2 }
}
Popularity deviations unavailable for evaluation data
Wrote data/london-white.json
```

The graph was 3,410 bytes (3.41 KB). `npm run seed:verify` printed `Graph bytes match apart from meta.generatedAt`. `npm run validate` and `npm run check` exited 0. The latter passed all 40 tests and printed:

```text
Validated 4 positions and 3 moves
Nodes per ply { '0': 1, '1': 1, '2': 2 }
Needs review 2
Up to 10 nodes with most children
  2  rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq -
  1  rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -
  0  rnbqkb1r/pppppppp/5n2/8/3P4/8/PPP1PPPP/RNBQKBNR w KQkq -
  0  rnbqkbnr/ppp1pppp/8/3p4/3P4/8/PPP1PPPP/RNBQKBNR w KQkq -
Popularity deviations unavailable for evaluation data
```

## Live ChessDB acceptance

Pending. Follow the [local run instructions](../README.md#generate-and-verify-the-graph). Add the full seed summary, validator output, graph size in KB, and offline verification and check results here before pushing the generated graph. ChessDB provides no observed game frequencies, so there is no popularity deviation ranking. Milestone 1 starts after the live checkpoint is reviewed.
