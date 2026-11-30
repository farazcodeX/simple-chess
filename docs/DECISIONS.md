# CO Chess decisions and milestone log

## M0 tooling

The seed, validator, and tests run directly in Node through tsx and Vitest. Next.js and its peer dependencies are installed for the App Router, with application routes deferred to M1. A direct Node pipeline keeps graph generation independent of a running web application.

Use the npm lockfile and strict TypeScript for repeatable installs and static checks. Local credentials and response caches are gitignored.

## M0 position identity and schema

Use chess.js's legal-en-passant FEN serialization through one EPD module. Tests exercise both a freely capturable pawn and a pin, which a check for an adjacent pawn would miss. FENs reconstructed from EPD carry synthetic move counters because counters do not identify a graph node.

Keep Explorer request statistics out of graph metadata so cache-backed runs can reproduce the same graph.
