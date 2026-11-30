# CO Chess

A London System trainer built around a graph of positions. Milestone 0 generates and validates the graph for White. See the [project charter](CLAUDE.md), [implementation decisions](docs/DECISIONS.md), and [M0 verification report](docs/M0-REPORT.md).

## Install

Use Node 20.19 or later, then run `npm ci` from the repository root.

Create a [Lichess personal access token](https://lichess.org/account/oauth/token) with no scopes selected. Copy `.env.example` to `.env.local` and fill in `LICHESS_TOKEN` there. Keep the token and `.env.local` private. A cloud run also needs HTTPS access to `explorer.lichess.org`.

## Generate the graph

```sh
npm run seed -- --max-requests 5
npm run seed -- --resume
npm run validate
npm run check
```

- The dry run makes at most five HTTP attempts and keeps successful responses in `data/cache/`. It leaves the graph file alone.
- `npm run seed` and `npm run seed -- --resume` both reuse successful responses. Resume rebuilds the traversal from the root using the cache, then fetches missing positions. Move the ignored cache directory aside before seeding if you need fresh Explorer statistics.
- The full run validates the graph before writing `data/london-white.json` atomically. Progress prints every 25 network attempts. The summary includes node and edge counts, deepest ply, nodes needing review, network and cache counts, any position cap, and deviations.
- `npm run validate` checks the saved graph and prints nodes by ply, review count, nodes with the most children, and the ten highest-share deviations if the matching local seed report exists. `npm run check` also runs typecheck, lint, and tests.

At 1.2 seconds between attempts, 5,000 uncached requests take about 100 minutes before retries. Leave `data/cache/` in place to continue an interrupted seed.

## Change the repertoire

Edit [london-config.json](data/config/london-config.json) to adjust game filters, breadth and depth limits, allowed White SAN, and the recapture rule. Edit [overrides.json](data/config/overrides.json) to force a legal White SAN move at an EPD key. For example, the initial position key is `rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -`. An override takes precedence over the whitelist and recapture rules at an expanded White node.

Black replies must meet both the game-count and share thresholds. White nodes with enough games and no accepted move get `needs_review`. Depth and low-game cutoffs produce leaves. Opening labels come from exact position matches in the pinned [Lichess opening TSVs](data/openings), with their [license](data/openings/COPYING.txt).

## Verify offline repeatability

Run the following after a successful online seed, with the same config, opening TSVs, and populated cache. The temporary copy preserves the first output for comparison.

```sh
first_graph=$(mktemp)
cp data/london-white.json "$first_graph"
npm run seed -- --offline
node --input-type=module - "$first_graph" data/london-white.json <<'NODE'
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const withoutTimestamp = (path) => {
  const text = readFileSync(path, "utf8");
  const { meta: { generatedAt } } = JSON.parse(text);
  return text.replace(`"generatedAt": "${generatedAt}"`, '"generatedAt": "<timestamp>"');
};

assert.equal(withoutTimestamp(process.argv[2]), withoutTimestamp(process.argv[3]));
console.log("Graph bytes match apart from meta.generatedAt");
NODE
rm "$first_graph"
npm run validate
```

Offline mode reads only the cache and exits with an error on the first miss. The cache and local seed report are gitignored.
