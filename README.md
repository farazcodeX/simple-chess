# CO Chess

A London System trainer built around a graph of positions. Milestone 0 generates and validates the graph for White. See the [project charter](CLAUDE.md), [implementation decisions](docs/DECISIONS.md), and [M0 verification report](docs/M0-REPORT.md).

## Install and choose a source

Use Node 20.19 or later, then run `npm ci` from the repository root. [The seed config](data/config/london-config.json) selects `chessdb` by default. It queries ChessDB over HTTPS and needs no token.

To use Lichess instead, set `source` to `lichess`. Create a [Lichess personal access token](https://lichess.org/account/oauth/token) with no scopes selected. Copy `.env.example` to `.env.local` and fill in `LICHESS_TOKEN` there. Keep the token and `.env.local` private. Configs created before source selection default to Lichess.

## Generate and verify the graph

Run these commands on your computer from the repository root:

```sh
npm run seed -- --max-requests 20
npm run seed -- --resume
npm run seed:verify
npm run validate
npm run check
```

- The smoke run makes at most 20 HTTP attempts, including retries, and leaves the graph file alone. It can finish sooner if the explored positions are cached or the graph ends. Both modes reuse that cache, with separate keys for each provider.
- The full run validates the graph before writing `data/london-white.json` atomically. It reports requests, cache hits, graph size in nodes and edges, deepest ply, and review count. ChessDB adds the number of unknown leaves and their counts by ply. Lichess reports deviations from the most popular move.
- `npm run seed:verify` rebuilds from cache, compares graph bytes with only `meta.generatedAt` excluded, and leaves the existing graph and report in place. `npm run seed -- --offline` runs the same cache-only traversal and writes the graph. Both fail on the first cache miss.
- `npm run validate` checks the saved graph and prints nodes by ply, review count, and nodes with the most children. For Lichess it also shows the ten highest-share deviations if the matching local seed report exists. `npm run check` adds typecheck, lint, and tests.

At 1.2 seconds between attempts, 5,000 uncached requests take about 100 minutes before retries. Leave `data/cache/` in place to continue an interrupted seed. To refresh the underlying data, move the ignored cache directory aside before seeding.

## Change the repertoire

Edit [london-config.json](data/config/london-config.json) to adjust the whitelist, recapture rule, and graph limits. Edit [overrides.json](data/config/overrides.json) to force a legal White SAN move at an EPD key. For example, the initial position key is `rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -`. An override takes precedence when a White position is expanded.

ChessDB uses the moving side's evaluation. Among eligible White moves, candidates within `chessdb.whitelistTolerance` points of the best score (default 15) are prioritized in whitelist order. Black replies must be within `chessdb.replyMargin` points of their best score (default 30), with a maximum of six. Unknown positions are leaves. An unknown White position is flagged `needs_review`. Evaluation graphs have `meta.statsKind: "evaluation"`. Move `evalCp` records the ChessDB score when available. Game-count and share fields contain zeros for schema compatibility. ChessDB sometimes returns special mate and tablebase scores.

Lichess Black replies must meet both the game-count and share thresholds. White nodes with enough games and no accepted move get `needs_review`. Depth and low-game cutoffs produce leaves. Opening labels come from exact position matches in the pinned [Lichess opening TSVs](data/openings), with their [license](data/openings/COPYING.txt).

## Record and push the live result

Record the full seed summary, validator output, graph size, and `seed:verify` and `check` results in the [M0 report](docs/M0-REPORT.md). For ChessDB, record that popularity deviations are unavailable.

```sh
node -e 'const bytes = require("node:fs").statSync("data/london-white.json").size; console.log((bytes / 1000).toFixed(2) + " KB (" + bytes + " bytes)")'
git add -- data/london-white.json docs/M0-REPORT.md
git diff --cached --check
git commit -m "data: publish ChessDB London repertoire and seed report"
git push origin main
```

## How to run the QA locally (PowerShell)

Run from the repository root after committing the live graph and updating the live acceptance section of `docs/M0-REPORT.md`:

```powershell
git switch main
git pull --ff-only origin main
npm ci
npm run qa
```

If your graph or cache is somewhere else, pass their paths explicitly:

```powershell
npm run qa -- --graph ".\data\london-white.json" --cache-dir "C:\path\to\chessdb-cache"
```

QA writes `docs/M0-QA.md` and prints the summary table. Graph mutation and offline replay run on temporary copies. The cache stays on your computer. Missing cache data produces BLOCKED checks and a PROVISIONAL verdict. The clean-clone check audits your checked-out commit and installs the pinned npm dependencies.
