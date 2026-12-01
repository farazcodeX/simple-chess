import { Chess } from "chess.js";
import ts from "typescript";
import { z } from "zod";
import { graphSchema, overridesSchema } from "../../lib/graph-types";
import { normalizeEpd } from "../../lib/epd";

export type Status = "PASS" | "FAIL" | "WARN" | "BLOCKED";
export interface Check {
  name: string;
  status: Status;
  evidence: string;
}
export type Graph = z.infer<typeof graphSchema>;
export type Node = Graph["positions"][string];
export type Edge = Node["moves"][number];
export type Overrides = z.infer<typeof overridesSchema>;

export function parseGraph(raw: string): Graph {
  const tree = ts.parseJsonText("graph.json", raw);
  function visit(node: ts.Node) {
    if (ts.isObjectLiteralExpression(node)) {
      const keys = new Set<string>();
      for (const property of node.properties) {
        if (
          !ts.isPropertyAssignment(property) ||
          !ts.isStringLiteral(property.name)
        )
          continue;
        const key = property.name.text;
        if (keys.has(key)) {
          const { line } = tree.getLineAndCharacterOfPosition(
            property.getStart(tree),
          );
          throw new Error(`Duplicate JSON key at line ${line + 1}`);
        }
        keys.add(key);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return graphSchema.parse(JSON.parse(raw));
}

export function play(chess: Chess, uci: string) {
  return chess.move({
    from: uci.slice(0, 2),
    to: uci.slice(2, 4),
    promotion: uci[4],
  });
}

export function auditGraph(graph: Graph) {
  const { meta, positions } = graph;
  const issues: string[] = [];
  const perPly: Record<number, number> = {};
  const branching = {
    w: { nodes: 0, expanded: 0, edges: 0, max: 0 },
    b: { nodes: 0, expanded: 0, edges: 0, max: 0 },
  };
  const missingEval: string[] = [];
  const count = Object.keys(positions).length;
  let deepest = 0;
  let review = 0;
  if (
    meta.rootEpd !== normalizeEpd(new Chess().fen()) ||
    positions[meta.rootEpd]?.ply !== 0
  ) {
    issues.push("Root is missing or is not the starting position at ply 0");
  }
  for (const [epd, node] of Object.entries(positions)) {
    perPly[node.ply] = (perPly[node.ply] ?? 0) + 1;
    deepest = Math.max(deepest, node.ply);
    if (node.status === "needs_review") review++;
    if (node.ply > meta.params.maxPly)
      issues.push(`Ply exceeds configured cap at ${epd}`);
    const side = branching[node.turn];
    side.nodes++;
    side.edges += node.moves.length;
    side.max = Math.max(side.max, node.moves.length);
    if (node.moves.length) side.expanded++;
    if (meta.statsKind === "evaluation" && node.games !== 0)
      issues.push(`Evaluation node has game counts at ${epd}`);
    if (node.status === "needs_review" && node.moves.length)
      issues.push(`Review node has outgoing edges at ${epd}`);
    if (
      node.turn === "w" &&
      node.moves.length &&
      (node.moves.filter((edge) => edge.role === "main").length !== 1 ||
        node.moves.some((edge) => edge.role === "reply"))
    ) {
      issues.push(`Invalid White branches at ${epd}`);
    }
    if (
      node.turn === "b" &&
      (node.moves.length > 6 ||
        node.moves.some((edge) => edge.role !== "reply"))
    ) {
      issues.push(`Invalid Black branches at ${epd}`);
    }
    try {
      if (
        normalizeEpd(node.fen) !== epd ||
        new Chess(node.fen).turn() !== node.turn
      )
        issues.push(`Node FEN or turn mismatch at ${epd}`);
    } catch {
      issues.push(`Invalid node FEN at ${epd}`);
    }
    const seen = new Set<string>();
    for (const edge of node.moves) {
      const label = `${epd} | ${edge.uci}`;
      if (seen.has(edge.uci)) issues.push(`Duplicate UCI at ${label}`);
      seen.add(edge.uci);
      const target = positions[edge.to];
      if (!target) issues.push(`Missing target at ${label}`);
      else if (target.ply !== node.ply + 1)
        issues.push(
          `Ply must increase by one at ${label} (${node.ply} → ${target.ply})`,
        );
      if (meta.statsKind === "evaluation") {
        if (
          [edge.games, edge.white, edge.draws, edge.black, edge.share].some(
            (value) => value !== 0,
          )
        )
          issues.push(`Evaluation edge has frequency data at ${label}`);
        if (edge.evalCp === undefined) missingEval.push(label);
      }
      try {
        const chess = new Chess(node.fen);
        const move = play(chess, edge.uci);
        if (
          move.lan !== edge.uci ||
          move.san !== edge.san ||
          normalizeEpd(chess.fen()) !== edge.to
        )
          issues.push(`Edge replay mismatch at ${label}`);
      } catch {
        issues.push(`Illegal edge at ${label}`);
      }
    }
  }
  const reached = new Set<string>();
  const queue = [meta.rootEpd];
  for (const epd of queue) {
    if (reached.has(epd) || !positions[epd]) continue;
    reached.add(epd);
    queue.push(...positions[epd].moves.map(({ to }) => to));
  }
  const orphans = Object.keys(positions).filter((epd) => !reached.has(epd));
  for (const epd of orphans) issues.push(`Unreachable node ${epd}`);
  const moves = branching.w.edges + branching.b.edges;
  if (
    meta.counts.positions !== count ||
    meta.counts.moves !== moves ||
    meta.counts.deepestPly !== deepest ||
    meta.counts.needsReview !== review
  ) {
    issues.push("Counts do not match graph metadata");
  }
  return {
    issues,
    perPly,
    branching,
    count,
    moves,
    deepest,
    review,
    missingEval,
  };
}
