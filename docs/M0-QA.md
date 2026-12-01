# Milestone 0 QA

- Audited commit `f6a42570992ddc747d7e314c7cee25de3a6b15cf`
- Graph Mocked or fixture-sized (live provenance unverified)
- Date 2026-12-01 (Asia/Tehran)
- Blocked checks Graph provenance
- Verdict **PROVISIONAL**

## Checks

| Check | Status | Evidence |
| --- | --- | --- |
| Graph provenance | BLOCKED | Mocked or fixture-sized (live provenance unverified). source=https://www.chessdb.cn/cdb.php, statsKind=evaluation, generatedAt=2026-12-01T00:00:00.000Z |
| Independent integrity | PASS | 5 positions; 4 moves; maximum ply 3. |
| Validator · Delete referenced node | PASS | npm run validate → exit 1 |
| Validator · Second White main | PASS | npm run validate → exit 1 |
| Validator · Duplicate UCI | PASS | npm run validate → exit 1 |
| Validator · Illegal UCI | PASS | npm run validate → exit 1 |
| Validator · Wrong target EPD | PASS | npm run validate → exit 1 |
| Validator · Wrong ply | PASS | npm run validate → exit 1 |
| Validator · Missing meta | PASS | npm run validate → exit 1 |
| Validator · Broken JSON syntax | PASS | npm run validate → exit 1 |
| Validator · Unreachable node | PASS | npm run validate → exit 1 |
| Offline seed verification | PASS | npm run seed:verify → exit 0 |
| Two offline seeds | PASS | npm run seed -- --offline (twice) → exit 0 |
| Offline network guard | PASS | Global fetch and Undici fetch were preloaded to throw. No requests observed. |
| Whitelist and recaptures | PASS | Unexplained White moves (0) |
| Evaluation scores | PASS | Moves missing evalCp (0) |
| Score ranking audit | WARN | Unexpected White choices (0) |
| Leaf classification | WARN | 2 unique leaves. unknown: 2 (100.00%), natural: 0 (0.00%), other: 0 (0.00%), unclassified: 0 (0.00%). |
| London lines and SAN samples | WARN | 2 distinct root-to-leaf paths. Bf4 by ply 5 50.00% (1); by ply 7 50.00% (1); e3 and Nf3 by ply 9 0.00% (0). |
| Secret and path scan | PASS | git grep -n -I -E scanned the worktree and 13 commit snapshots. git log -20 --format=%h -S 'LICHESS_TOKEN=' HEAD -- found 1 commit(s). Non-empty assignments and token-like strings: 0. Forbidden paths: 0. |
| Clean clone | FAIL | npm run check → exit 1 |
| README instructions | PASS | README lists the live seed, verification, validation, check, and local QA commands. Validator and offline commands are exercised in scratch copies when inputs exist. QA never calls the live seed. |

## Findings and recommendations

- **FAIL — Clean clone.** Fix and rerun.
- **BLOCKED — Graph provenance.** Investigate and supply the missing evidence.
- **WARN — Score ranking audit.** Investigate before accepting.
- **WARN — Leaf classification.** Investigate before accepting.
- **WARN — London lines and SAN samples.** Investigate before accepting.

## Evidence

### Graph provenance

```text
Mocked or fixture-sized (live provenance unverified). source=https://www.chessdb.cn/cdb.php, statsKind=evaluation, generatedAt=2026-12-01T00:00:00.000Z
Graph SHA-256 503ceeb681800478d34baa8d39981bfd1e5f88d60e82fa4d3cc0366a729e51c4. Matches committed graph (ignoring checkout line endings): false. Corroborating live report: false.
```

### Independent integrity

```text
5 positions; 4 moves; maximum ply 3.
Nodes per ply {"0":1,"1":1,"2":2,"3":1}
Branching {"w":{"nodes":3,"expanded":2,"edges":2,"max":1,"mean":"0.67","expandedMean":"1.00"},"b":{"nodes":2,"expanded":1,"edges":2,"max":2,"mean":"1.00","expandedMean":"2.00"}}
Integrity errors (0)
None.
```

### Validator · Delete referenced node

```text
npm run validate → exit 1
> co-chess@1.0.0 validate
> tsx scripts/validate.ts
Validation failed: Dangling edge d2d4: rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -
```

### Validator · Second White main

```text
npm run validate → exit 1
> co-chess@1.0.0 validate
> tsx scripts/validate.ts
Validation failed: White node must have exactly one main move: rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -
```

### Validator · Duplicate UCI

```text
npm run validate → exit 1
> co-chess@1.0.0 validate
> tsx scripts/validate.ts
Validation failed: Duplicate UCI d2d4: rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -
```

### Validator · Illegal UCI

```text
npm run validate → exit 1
> co-chess@1.0.0 validate
> tsx scripts/validate.ts
Validation failed: Invalid move: {"from":"a1","to":"a1"}
```

### Validator · Wrong target EPD

```text
npm run validate → exit 1
> co-chess@1.0.0 validate
> tsx scripts/validate.ts
Validation failed: Incorrect target for d2d4: rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -
```

### Validator · Wrong ply

```text
npm run validate → exit 1
> co-chess@1.0.0 validate
> tsx scripts/validate.ts
Validation failed: Ply differs from shortest path: rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -
```

### Validator · Missing meta

```text
npm run validate → exit 1
> co-chess@1.0.0 validate
> tsx scripts/validate.ts
Validation failed: [
  {
    "expected": "object",
    "code": "invalid_type",
    "path": [
      "meta"
    ],
    "message": "Invalid input: expected object, received undefined"
  }
]
```

### Validator · Broken JSON syntax

```text
npm run validate → exit 1
> co-chess@1.0.0 validate
> tsx scripts/validate.ts
Validation failed: Expected property name or '}' in JSON at position 1 (line 1 column 2)
```

### Validator · Unreachable node

```text
npm run validate → exit 1
> co-chess@1.0.0 validate
> tsx scripts/validate.ts
Validation failed: Unreachable positions: 1
```

### Offline seed verification

```text
npm run seed:verify → exit 0
> co-chess@1.0.0 seed:verify
> tsx scripts/seed.ts --verify

Graph bytes match apart from meta.generatedAt
```

### Two offline seeds

```text
npm run seed -- --offline (twice) → exit 0
> co-chess@1.0.0 seed
> tsx scripts/seed.ts --offline

Seed summary {
  positions: 5,
  moves: 4,
  needsReview: 1,
  deepestPly: 3,
  requests: 0,
  cacheHits: 5,
  positionCapReached: false,
  requestLimited: false,
  unknownLeaves: 2,
  unknownLeavesByPly: { '2': 1, '3': 1 }
}
Popularity deviations unavailable for evaluation data
Wrote data/london-white.json
exit 0
> co-chess@1.0.0 seed
> tsx scripts/seed.ts --offline

Seed summary {
  positions: 5,
  moves: 4,
  needsReview: 1,
  deepestPly: 3,
  requests: 0,
  cacheHits: 5,
  positionCapReached: false,
  requestLimited: false,
  unknownLeaves: 2,
  unknownLeavesByPly: { '2': 1, '3': 1 }
}
Popularity deviations unavailable for evaluation data
Wrote data/london-white.json
Byte equality excluding generatedAt: true
```

### Offline network guard

```text
Global fetch and Undici fetch were preloaded to throw. No requests observed.
```

### Whitelist and recaptures

```text
Unexplained White moves (0)
None.
Recapture exceptions (0)
None.
```

### Evaluation scores

```text
Moves missing evalCp (0)
None.
Score mismatches against cache (0)
None.
```

### Score ranking audit

```text
Unexpected White choices (0)
None.
White tolerance choices (1)
d4 d5 | chosen Bf4 (20) | best eligible Nf3 (31) | gap 11 | rnbqkbnr/ppp1pppp/8/3p4/3P4/8/PPP1PPPP/RNBQKBNR w KQkq -
White choices more than 40 points below best (1)
d4 d5 | Queen's Pawn Game | chosen Bf4 (20) | best e4 (65) | gap 45 | rnbqkbnr/ppp1pppp/8/3p4/3P4/8/PPP1PPPP/RNBQKBNR w KQkq -
```

### Leaf classification

```text
2 unique leaves. unknown: 2 (100.00%), natural: 0 (0.00%), other: 0 (0.00%), unclassified: 0 (0.00%).
Unknown leaves by ply and side {"2":{"w":1,"b":0},"3":{"w":0,"b":1}}
```

### London lines and SAN samples

```text
2 distinct root-to-leaf paths. Bf4 by ply 5 50.00% (1); by ply 7 50.00% (1); e3 and Nf3 by ply 9 0.00% (0).
Most common first-five White orders (short lines retain their actual prefix) (2)
1 | d4
1 | d4 Bf4
Shortest early endings (2)
ply 2 | 1.d4 Nf6 | rnbqkb1r/pppppppp/5n2/8/3P4/8/PPP1PPPP/RNBQKBNR w KQkq - 0 2
ply 3 | 1.d4 d5 2.Bf4 | rnbqkbnr/ppp1pppp/8/3p4/3P1B2/8/PPP1PPPP/RN1QKBNR b KQkq - 0 2
Sample paths (seed 20261201) (2)
1.d4 d5 2.Bf4
1.d4 Nf6
needs_review nodes (1)
ply 2 | rnbqkb1r/pppppppp/5n2/8/3P4/8/PPP1PPPP/RNBQKBNR w KQkq -
```

### Secret and path scan

```text
git grep -n -I -E scanned the worktree and 13 commit snapshots. git log -20 --format=%h -S 'LICHESS_TOKEN=' HEAD -- found 1 commit(s). Non-empty assignments and token-like strings: 0. Forbidden paths: 0.
```

### Clean clone

```text
npm run check → exit 1
git clone --quiet --no-local --no-checkout <repo> <temp>
git checkout --detach f6a42570992ddc747d7e314c7cee25de3a6b15cf
npm ci
exit 0
added 177 packages in 7s
npm warn deprecated eslint@9.39.5: This version is no longer supported. Please see https://eslint.org/version-support for other options.
npm warn install-scripts 1 package has install scripts not yet covered by allowScripts:
npm warn install-scripts   esbuild@0.28.2 (postinstall: node install.js)
npm warn install-scripts
npm warn install-scripts Run `npm install-scripts ls` to review, or `npm install-scripts approve <pkg>` to allow.
npm run check
exit 1
> co-chess@1.0.0 check
> npm run typecheck && npm run lint && npm test && npm run validate


> co-chess@1.0.0 typecheck
> tsc --noEmit


> co-chess@1.0.0 lint
> eslint .


> co-chess@1.0.0 test
> vitest run


 RUN  v3.2.7 /tmp/cochess-qa-LYHyhq/checkout

 ✓ lib/chessdb-graph.test.ts (5 tests) 69ms
 ✓ lib/seed-graph.test.ts (7 tests) 112ms
 ✓ lib/lichess-explorer.test.ts (7 tests) 55ms
 ✓ lib/chessdb.test.ts (9 tests) 100ms
 ✓ lib/epd.test.ts (6 tests) 16ms
 ✓ lib/graph-types.test.ts (2 tests) 8ms
 ✓ lib/openings.test.ts (2 tests) 1321ms
   ✓ loads the complete pinned opening corpus  1308ms
 ✓ scripts/pipeline.test.ts (2 tests) 12436ms
   ✓ runs the seed and validator CLI from a fixture cache and reproduces the JSON offline  5728ms
   ✓ generates and verifies evaluation data through the seed CLI  6707ms

 Test Files  8 passed (8)
      Tests  40 passed (40)
   Start at  12:12:47
   Duration  12.87s (transform 244ms, setup 0ms, collect 1.34s, tests 14.12s, environment 1ms, prepare 506ms)


> co-chess@1.0.0 validate
> tsx scripts/validate.ts
Validation failed: ENOENT: no such file or directory, open 'data/london-white.json'
```

### README instructions

```text
README lists the live seed, verification, validation, check, and local QA commands. Validator and offline commands are exercised in scratch copies when inputs exist. QA never calls the live seed.
```

## QA runner development checks

`git pull --ff-only origin main` printed `Already up to date.` The audited commit has no tracked live graph. The fixture files were generated in a scratch directory with `node_modules/.bin/tsx scripts/qa/mock-input.ts <scratch>`.

- `npm run qa -- --mocked --graph <scratch>/mocked-london.json --cache-dir <scratch>/no-cache` reported `5 of 5 required ChessDB cache entries missing` and marked score ranking, evaluation score matching, leaf classification, and offline checks BLOCKED. Its verdict was PROVISIONAL.
- `npm run qa -- --mocked --graph <scratch>/mocked-london.json --cache-dir <scratch>/cache` produced the results above. The clean-clone failure is independent of the mock input. Commit the live graph and its seed report, then rerun the local QA to check live provenance and the clean checkout.
- `npm run check` in a scratch copy of the QA implementation populated with the mock graph exited 0. Vitest printed `Tests  44 passed (44)`. The validator printed `Validated 5 positions and 4 moves` and `Nodes per ply { '0': 1, '1': 1, '2': 2, '3': 1 }`.
- The current milestone has no training sampler to exercise. The audit checks that evaluation shares are zero placeholders. The M2 sampling and display contract is recorded in `docs/DECISIONS.md`.

The fixture intentionally contains a tolerance choice and an evaluation concession. Its London percentages and shallow leaves describe this fixture alone.
