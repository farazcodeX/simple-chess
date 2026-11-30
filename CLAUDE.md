# CO Chess: Project Charter

## Mission
A personal trainer for ONE opening system (London System, White). The repertoire is a GRAPH OF POSITIONS, not a list of lines. The user plays; the app answers with the opponent's realistic replies and guides the user to the correct London move.

## Glossary
- EPD: FEN without move counters (placement, side to move, castling, en passant only if a legal capture exists). Identity of a node.
- Node: one position, keyed by EPD. Edge: one move between nodes.
- Main move: the single repertoire move for White in a node. Alt: an accepted alternative. Reply: a Black move.
- Seed: one-time script that builds data/london-white.json from the Lichess Opening Explorer.

## Non-negotiable invariants
1. All EPD logic lives in /lib/epd.ts. Nothing else may reimplement it.
2. Repertoire answers (main moves, alts) never reach the browser unless a milestone explicitly says so.
3. The graph JSON is the only data store. Read-only at runtime. Seed output is deterministic (stable ordering, no timestamps outside meta).
4. Secrets live only in .env.local and are never logged, committed, or sent to the client.
5. Frontend is plain HTML/CSS/JS. No frameworks. Never insert API data with innerHTML (use textContent).
6. Any module containing logic has automated tests.
7. No database, accounts, or cloud services in the MVP.

## Stack
Next.js (App Router), Node 20+, strict TypeScript for backend and scripts, vitest, zod, eslint, prettier, chess.js, chessground (frontend).

## Conventions
Conventional commits (feat:, fix:, test:, docs:, chore:). Small commits, one concern each. `npm run check` (typecheck + lint + test + validate) must pass before any milestone is reported done.

## Workflow protocol (follow every time)
1. Read this charter and the milestone prompt fully.
2. PLAN FIRST: reply with assumptions, risks, files to create or change, and the test plan. STOP and wait for my approval before writing code.
3. Implement in vertical slices, committing after each slice.
4. VERIFY by actually running the commands. Quote real output. Never claim something works without running it.
5. Update README.md and docs/DECISIONS.md (one short entry per non-obvious decision: context, choice, alternative rejected).
6. Final report format: What was built / Files changed / Commands run with results / Known limitations / Questions (max 3).

## Anti-hallucination rules
- Never invent an API, parameter, or option. If unsure about a library or the Lichess API, read the package source in node_modules or the official docs first, and say what you verified.
- If a requirement is ambiguous, state your assumption in the plan instead of silently choosing.
- If something fails, report the real error. Do not hide it or work around it silently.

## Roadmap
M0 data pipeline. M1 playable board and API. M2 train mode. M3 notes and review. M4 leak finder (own games vs graph). M5 bot opponent.
