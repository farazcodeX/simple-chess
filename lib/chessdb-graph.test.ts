import { Chess } from "chess.js";
import { expect, it } from "vitest";
import { chessDbEndpoint } from "./chessdb";
import { normalizeEpd } from "./epd";
import { londonConfigSchema } from "./graph-types";
import type { EvaluationPosition } from "./opening-source";
import { buildGraph } from "./seed-graph";
import { validateGraph } from "./validate-graph";

const config = londonConfigSchema.parse({
  source: "chessdb",
  ratings: [2500],
  speeds: ["blitz"],
  minShare: 0.9,
  minGames: 500,
  maxRepliesPerNode: 9,
  maxPly: 8,
  maxPositions: 100,
  whitelistSan: ["d4", "Bf4", "Nf3"],
  recaptureRule: true,
});

function position(...line: string[]) {
  const chess = new Chess();
  for (const san of line) chess.move(san);
  return normalizeEpd(chess.fen());
}

function book(entries: Record<string, [string, number | "??"][]>) {
  return {
    config,
    overrides: {},
    openings: new Map(),
    generatedAt: "2026-01-01T00:00:00.000Z",
    source: {
      statsKind: "evaluation" as const,
      endpoint: chessDbEndpoint,
      async getPosition(fen: string): Promise<EvaluationPosition> {
        const response = entries[normalizeEpd(fen)];
        if (!response) return { status: "unknown", moves: [] };
        return {
          status: "ok",
          moves: response.map(([san, score]) => {
            const move = new Chess(fen).move(san);
            return { uci: move.lan, san: move.san, score };
          }),
        };
      },
    },
  };
}

it("prefers whitelist order inside the tolerance and uses the better score outside it", async () => {
  const at = position("d4", "d5");
  const options = book({
    [position()]: [
      ["e4", 55],
      ["d4", 20],
    ],
    [position("d4")]: [["d5", -20]],
    [at]: [
      ["Nf3", 35],
      ["Bf4", 20],
      ["c4", 50],
    ],
  });
  const result = await buildGraph(options);
  expect(result.graph.meta).toMatchObject({
    statsKind: "evaluation",
    source: chessDbEndpoint,
  });
  expect(result.graph.positions[at].moves).toMatchObject([
    { san: "Bf4", evalCp: 20, share: 0, games: 0 },
  ]);
  expect(result.deviations).toEqual([]);
  expect(result.unknownLeavesByPly).toEqual({ 3: 1 });
  expect(validateGraph(result.graph)).toEqual(result.graph);
  const strict = await buildGraph({
    ...options,
    config: { ...config, chessdb: { whitelistTolerance: 14 } },
  });
  expect(strict.graph.positions[at].moves[0].san).toBe("Nf3");
  const repeated = await buildGraph(options);
  expect(JSON.stringify(repeated.graph)).toBe(JSON.stringify(result.graph));
});

it("ranks Black replies for Black, observes the margin and six-edge limit, and counts unknown leaves", async () => {
  const at = position("d4");
  const options = book({
    [position()]: [
      ["d4", 0],
      ["Nf3", "??"],
    ],
    [at]: [
      ["a6", -19],
      ["c6", -18],
      ["d6", -8],
      ["g6", -8],
      ["c5", -5],
      ["e6", 4],
      ["Nf6", 10],
      ["d5", 12],
      ["h6", "??"],
    ],
  });
  const { graph, unknownLeaves, unknownLeavesByPly } =
    await buildGraph(options);
  const node = graph.positions[at];
  expect(node.moves.map(({ san }) => san)).toEqual([
    "d5",
    "Nf6",
    "e6",
    "c5",
    "d6",
    "g6",
  ]);
  expect(unknownLeaves).toBe(6);
  expect(unknownLeavesByPly).toEqual({ 2: 6 });
  expect(graph.positions[position("d4", "d5")]).toMatchObject({
    moves: [],
    games: 0,
    status: "needs_review",
  });
  expect(() => validateGraph(graph)).not.toThrow();
  const narrow = await buildGraph({
    ...options,
    config: { ...config, chessdb: { replyMargin: 2 } },
  });
  expect(narrow.graph.positions[at].moves.map(({ san }) => san)).toEqual([
    "d5",
    "Nf6",
  ]);
});

it("keeps an unknown position as a leaf even with a configured override", async () => {
  const root = position();
  const result = await buildGraph({ ...book({}), overrides: { [root]: "d4" } });
  expect(result.unknownLeavesByPly).toEqual({ 0: 1 });
  expect(result.graph.positions[root]).toMatchObject({
    status: "needs_review",
    moves: [],
  });
});

it("stores an evaluated override's score and allows a legal override without a score", async () => {
  const root = position();
  const options = book({
    [root]: [
      ["d4", 25],
      ["e4", 30],
    ],
  });
  const known = await buildGraph({ ...options, overrides: { [root]: "e4" } });
  expect(known.graph.positions[root].moves[0]).toMatchObject({
    san: "e4",
    evalCp: 30,
  });
  const unscored = await buildGraph({
    ...options,
    overrides: { [root]: "c4" },
  });
  expect(unscored.graph.positions[root].moves[0]).not.toHaveProperty("evalCp");
  expect(() => validateGraph(unscored.graph)).not.toThrow();
});

it("rejects frequency data or a missing marker on an evaluation graph", async () => {
  const root = position();
  const { graph } = await buildGraph(book({ [root]: [["d4", 25]] }));
  const withGames = structuredClone(graph);
  withGames.positions[root].games = 5;
  expect(() => validateGraph(withGames)).toThrow(
    "Evaluation node has game counts",
  );
  graph.positions[root].moves[0].share = 0.25;
  expect(() => validateGraph(graph)).toThrow("Inconsistent move totals");
  delete graph.meta.statsKind;
  expect(() => validateGraph(graph)).toThrow("Statistics kind does not match");
});
