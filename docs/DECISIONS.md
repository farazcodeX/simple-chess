# CO Chess decisions and milestone log

## M0 tooling

The seed, validator, and tests run directly in Node through tsx and Vitest. Next.js and its peer dependencies are installed for the App Router, with application routes deferred to M1. A direct Node pipeline keeps graph generation independent of a running web application.

Use the npm lockfile and strict TypeScript for repeatable installs and static checks. Local credentials and response caches are gitignored.

## M0 position identity and schema

Use chess.js's legal-en-passant FEN serialization through one EPD module. Tests exercise both a freely capturable pawn and a pin, which a check for an adjacent pawn would miss. FENs reconstructed from EPD carry synthetic move counters because counters do not identify a graph node.

Keep Explorer request statistics out of graph metadata so cache-backed runs can reproduce the same graph.

## M0 Explorer client

The [official Lichess OpenAPI spec](https://github.com/lichess-org/api/blob/090c812efcf2f14104c60b7655ce7140c32ede25/doc/specs/tags/openingexplorer/lichess.yaml) lists the supported query parameters and rating buckets. The request asks for up to 256 moves so repertoire selection considers more than the default 12. The client stores only the parsed counts and SAN required by the seed. Capturing the full response would retain unused fields. URL-only cache keys permit reuse after token rotation.

Use Undici's environment proxy dispatcher so Node 20 requests honor the cloud and local proxy settings with TLS verification.

## M0 graph generation and validation

The walker expands each EPD once in breadth-first order. The first path in stable move order supplies the recapture context if multiple paths reach one node. Storing context-specific duplicate positions would break EPD identity. At the position cap, the walker processes already-admitted nodes and omits edges that would introduce new nodes. At the request cap, the dry run removes edges to unfetched nodes and keeps the cache for the next run.

Normalize every edge by playing Explorer SAN and recording chess.js's LAN coordinate string. The [Explorer indexing source](https://github.com/lichess-org/lila-openingexplorer/blob/d26ac7accbe8bdb5bd14c64ea2271ad1efa4ca33/src/server/replay.rs) stores moves in Chess960 UCI, so castling coordinates from the service cannot be copied directly. Tests assert standard king-destination coordinates for both colors.

Pin the [Lichess opening TSVs](https://github.com/lichess-org/chess-openings/tree/48a8c0e733facfdc9a3723fe882e51ec28014074) and retain their license. These TSVs contain PGN but lack EPD, so replay the PGN and keep the first exact label in file order. A seed can then run completely offline against a populated cache.

Keep deviation candidates in the seed report. The validator shows the top ten from a matching local report. Putting discarded candidates in graph nodes would mix diagnostics with the repertoire.

## Approved M3 plan for changing the main move

A new main move can require a subtree the current seed did not emit. The dev-only Set main action will validate and atomically update `data/config/overrides.json`, then rerun the seed with its existing cache. Cached positions are reused and only missing positions are fetched. A curation-only pin cannot generate the new subtree. Alternative pins remain restricted to existing children. Alts, hidden replies, notes, whys, and tags stay in `data/curation.json`, which the seed never writes.

## Approved M4 plan for analysis results

To explain a deviation in the user's own game, M4 may return the expected main move alongside that deviation. The exception applies only to the user's analysis results. The live walkthrough uses the username the user supplies when M4 reaches that checkpoint.

## Milestone review checkpoints

Finish and report the live M0 seed before starting M1. Stop after the M1 browser walkthrough and position response capture for confirmation before starting M2. Report and push each of M2 through M4 at its milestone boundary. Push each completed slice to main.

## M0 opening source interface

The walker receives an opening source with an endpoint and a position lookup. The Lichess adapter supplies its existing filters, authentication, and game statistics. This keeps provider request details out of graph traversal.

## M0 ChessDB transport

Use HTTPS `queryall` only. The client never invokes a queue or analysis action. The [published API source](https://github.com/noobpwnftw/chessdb/blob/145bedcd6a97d221b91faafe7302a9795427b510/web/cdb.php#L1419-L1425) sets a default per-IP limit of five requests per second and can override it at deployment. We keep at least 1.2 seconds between attempts and retry the JSON throttle status as well as HTTP 429. Both providers use a source-prefixed cache key. The Lichess adapter alone can read legacy cache entries using its original URL hash.

## M0 evaluation-based repertoire data

ChessDB has no observed game counts. Keep `schemaVersion: 1` because `meta.statsKind` and move `evalCp` are additive optional fields. New graphs declare `games` for Lichess or `evaluation` for ChessDB. A legacy graph without the marker is interpreted as game statistics. For evaluation graphs the validator requires zero values for game counts, shares, and W/D/L counts. ChessDB's modeled win/draw/loss percentages are unused. The move field `evalCp` stores the signed raw ChessDB score from the moving side's perspective, including any special mate or tablebase scores. A forced move without a published score leaves the field absent.

Among eligible White moves, the highest score establishes a 15-point default tolerance band. Within that band, prefer the SAN order in the whitelist. Unlisted eligible recaptures follow listed moves in the band. With the default reply margin, Black replies must be within 30 points of the best score and at most six are retained. The game's opening position, EPD identities and graph limits still come from the same walker. An unknown position stays a leaf even with a configured override. Seed summaries count unknown leaves by ply. Terminal positions are excluded from that count.

## M2 reply sampling and display plan

When `meta.statsKind` is `evaluation`, reply sampling must be uniform and the UI must omit all game-frequency claims, including rating-filter percentages. At M2 add a Vitest case using an injected RNG that exercises each equally sized reply interval with all shares set to zero. Add a UI check that evaluation replies display without frequency claims. The current checkout has no reply sampler or training UI.

## M0 offline reproducibility command

`npm run seed:verify` replays the saved source and config from the cache, validates the regenerated graph, and compares serialized bytes while substituting the original timestamp. It leaves the published graph and matching seed report intact. A regular offline seed still writes new output.
