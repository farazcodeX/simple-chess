import { Chess } from "chess.js";
import { normalizeEpd } from "./epd";
import { graphSchema, type Graph } from "./graph-types";
import { compareMoves, type Deviation } from "./seed-graph";

export function validateGraph(input: unknown): Graph {
  const graph = graphSchema.parse(input);
  const { meta, positions } = graph;
  const statsKind = meta.statsKind ?? "games";
  const fail = (message: string): never => {
    throw new Error(message);
  };
  if (
    (meta.params.source === "chessdb" && statsKind !== "evaluation") ||
    (meta.params.source === "lichess" && statsKind !== "games")
  ) {
    fail("Statistics kind does not match configured opening source");
  }
  if (!Object.hasOwn(positions, meta.rootEpd)) fail("Root position is missing");
  if (meta.rootEpd !== normalizeEpd(new Chess().fen()))
    fail("Root must be the initial position");

  let moves = 0;
  let needsReview = 0;
  let deepestPly = 0;
  const keys = Object.keys(positions);
  if (keys.some((key, index) => index > 0 && keys[index - 1] > key))
    fail("Position keys are unsorted");
  if (keys.length > meta.params.maxPositions) fail("Position cap exceeded");

  for (const [epd, node] of Object.entries(positions)) {
    const chess = new Chess(node.fen);
    if (statsKind === "evaluation" && node.games !== 0)
      fail(`Evaluation node has game counts: ${epd}`);
    if (normalizeEpd(node.fen) !== epd) fail(`FEN disagrees with EPD: ${epd}`);
    if (chess.turn() !== node.turn) fail(`FEN disagrees with turn: ${epd}`);
    if (node.ply > meta.params.maxPly) fail(`Ply exceeds limit: ${epd}`);
    deepestPly = Math.max(deepestPly, node.ply);
    if (node.status === "needs_review") needsReview++;
    if (node.status === "needs_review" && node.moves.length)
      fail(`Review node has outgoing moves: ${epd}`);
    if (
      node.turn === "w" &&
      node.status === "ok" &&
      node.moves.length &&
      node.moves.filter(({ role }) => role === "main").length !== 1
    ) {
      fail(`White node must have exactly one main move: ${epd}`);
    }
    if (
      statsKind === "evaluation" &&
      node.turn === "b" &&
      node.moves.length > Math.min(6, meta.params.maxRepliesPerNode)
    ) {
      fail(`Evaluation reply cap exceeded: ${epd}`);
    }
    const seen = new Set<string>();
    for (const [index, move] of node.moves.entries()) {
      if (statsKind === "games" && move.evalCp !== undefined)
        fail(`Game-statistics edge has an evaluation: ${move.uci}`);
      if (!Object.hasOwn(positions, move.to))
        fail(`Dangling edge ${move.uci}: ${epd}`);
      if (seen.has(move.uci)) fail(`Duplicate UCI ${move.uci}: ${epd}`);
      if (index && compareMoves(node.moves[index - 1], move) > 0)
        fail(`Unsorted moves: ${epd}`);
      if ((node.turn === "b") !== (move.role === "reply"))
        fail(`Invalid move role: ${epd}`);
      if (
        (statsKind === "evaluation" && move.games !== 0) ||
        move.games !== move.white + move.draws + move.black ||
        move.share !== (node.games ? move.games / node.games : 0)
      ) {
        fail(`Inconsistent move totals for ${move.uci}: ${epd}`);
      }
      const played = chess.move({
        from: move.uci.slice(0, 2),
        to: move.uci.slice(2, 4),
        promotion: move.uci[4],
      });
      if (played.lan !== move.uci || played.san !== move.san)
        fail(`Incorrect UCI or SAN: ${move.uci}`);
      if (normalizeEpd(chess.fen()) !== move.to)
        fail(`Incorrect target for ${move.uci}: ${epd}`);
      chess.undo();
      seen.add(move.uci);
      moves++;
    }
  }

  const queue = [{ epd: meta.rootEpd, ply: 0 }];
  const reached = new Set([meta.rootEpd]);
  for (const { epd, ply } of queue) {
    if (positions[epd].ply !== ply)
      fail(`Ply differs from shortest path: ${epd}`);
    for (const { to } of positions[epd].moves) {
      if (reached.has(to)) continue;
      reached.add(to);
      queue.push({ epd: to, ply: ply + 1 });
    }
  }
  if (keys.length !== reached.size)
    fail(`Unreachable positions: ${keys.length - reached.size}`);
  const counts = meta.counts;
  if (
    counts.positions !== keys.length ||
    counts.moves !== moves ||
    counts.needsReview !== needsReview ||
    counts.deepestPly !== deepestPly
  )
    fail("Metadata counts do not match graph");
  return graph;
}

export function printValidationReport(
  graph: Graph,
  deviations?: Deviation[],
): void {
  const byPly: Record<number, number> = {};
  const entries = Object.entries(graph.positions);
  for (const [, node] of entries) byPly[node.ply] = (byPly[node.ply] ?? 0) + 1;
  console.log(
    `Validated ${graph.meta.counts.positions} positions and ${graph.meta.counts.moves} moves`,
  );
  console.log("Nodes per ply", byPly);
  console.log("Needs review", graph.meta.counts.needsReview);
  console.log("Up to 10 nodes with most children");
  entries
    .sort(([, a], [, b]) => b.moves.length - a.moves.length)
    .slice(0, 10)
    .forEach(([epd, { moves }]) => console.log(`  ${moves.length}  ${epd}`));
  if (graph.meta.statsKind === "evaluation") {
    console.log("Popularity deviations unavailable for evaluation data");
    return;
  }
  console.log("Top 10 deviation candidates");
  if (!deviations) {
    console.log(
      "  Matching local seed report unavailable. Run npm run seed to regenerate it.",
    );
    return;
  }
  if (!deviations.length) console.log("  None");
  for (const { epd, popularSan, chosenSan, share } of deviations.slice(0, 10)) {
    console.log(
      `  ${popularSan} ${(share * 100).toFixed(1)}% instead of ${chosenSan} at ${epd}`,
    );
  }
}
