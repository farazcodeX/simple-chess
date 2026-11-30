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
