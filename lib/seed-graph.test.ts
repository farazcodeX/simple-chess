import { Chess } from "chess.js";
import { expect, it, vi } from "vitest";
import { normalizeEpd } from "./epd";
import { londonConfigSchema } from "./graph-types";
import { explorerEndpoint } from "./lichess-explorer";
import { RequestLimitReached } from "./opening-source";
import { buildGraph } from "./seed-graph";
import { validateGraph } from "./validate-graph";
import type { ExplorerPosition } from "./lichess-explorer";

const base = londonConfigSchema.parse({
  ratings: [2500],
  speeds: ["blitz"],
  minShare: 0.03,
  minGames: 50,
  maxRepliesPerNode: 6,
  maxPly: 20,
  maxPositions: 5000,
  whitelistSan: ["d4", "Bf4", "e3", "Nf3", "Be2", "O-O", "dxe5"],
  recaptureRule: true,
});
const generatedAt = "2024-01-01T00:00:00.000Z";
const empty = { white: 0, draws: 0, black: 0, moves: [] };
const results = (moves: [string, number][]): ExplorerPosition => ({
  white: 1000,
  draws: 0,
  black: 0,
  moves: moves.map(([san, white]) => ({ san, white, draws: 0, black: 0 })),
});

function position(line: string[] = []) {
  const chess = new Chess();
  for (const san of line) chess.move(san);
  return normalizeEpd(chess.fen());
}

function setup(lines: [string[], [string, number][]][]) {
  const book = new Map(
    lines.map(([line, moves]) => [position(line), results(moves)]),
  );
  const getPosition = vi.fn(
    async (fen: string) => book.get(normalizeEpd(fen)) ?? empty,
  );
  return {
    config: base,
    overrides: {},
    openings: new Map(),
    source: {
      endpoint: explorerEndpoint,
      statsKind: "games" as const,
      getPosition,
    },
    generatedAt,
  };
}

it("merges transpositions and keeps deterministic ordering, labels, and deviations", async () => {
  const first = ["d4", "d5", "Bf4", "Nf6"];
  const second = ["d4", "Nf6", "Bf4", "d5"];
  const options = setup([
    [
      [],
      [
        ["e4", 600],
        ["d4", 400],
      ],
    ],
    [
      ["d4"],
      [
        ["Nf6", 500],
        ["d5", 500],
      ],
    ],
    [["d4", "d5"], [["Bf4", 500]]],
    [["d4", "Nf6"], [["Bf4", 500]]],
    [first.slice(0, 3), [["Nf6", 500]]],
    [second.slice(0, 3), [["d5", 500]]],
    [first, [["a3", 800]]],
  ]);
  const opening = { eco: "D02", name: "London System" };
  options.openings.set(position(first), opening);
  const { graph, deviations } = await buildGraph(options);
  expect(validateGraph(graph)).toEqual(graph);
  expect(
    options.source.getPosition.mock.calls
      .map(([fen]) => normalizeEpd(fen))
      .filter((epd) => epd === position(first)),
  ).toHaveLength(1);
  expect(graph.positions[position(first)]).toMatchObject({
    status: "needs_review",
    opening,
  });
  expect(graph.positions[position(["d4"])].moves.map(({ uci }) => uci)).toEqual(
    ["d7d5", "g8f6"],
  );
  expect(deviations).toMatchObject([
    { popularSan: "e4", chosenSan: "d4", share: 0.6 },
  ]);
  expect(JSON.stringify((await buildGraph(options)).graph)).toBe(
    JSON.stringify(graph),
  );
});

it("honors overrides even when the Explorer did not return the move", async () => {
  const options = setup([[[], [["d4", 900]]]]);
  const { graph } = await buildGraph({
    ...options,
    overrides: { [position()]: "e4" },
  });
  expect(graph.positions[position()].moves).toMatchObject([
    { san: "e4", games: 0, role: "main" },
  ]);
  expect(() => validateGraph(graph)).not.toThrow();
});

it("allows a non-whitelisted recapture on the last capture square", async () => {
  const line = ["d4", "d5", "Bf4", "Nc6", "e3", "e5", "dxe5", "Nxe5", "Bxe5"];
  const options = setup(
    line.map((san, index) => [line.slice(0, index), [[san, 900]]]),
  );
  const { graph } = await buildGraph(options);
  expect(graph.positions[position(line.slice(0, -1))].moves).toMatchObject([
    { san: "Bxe5" },
  ]);
  const disabled = await buildGraph({
    ...options,
    config: { ...base, recaptureRule: false },
  });
  expect(disabled.graph.positions[position(line.slice(0, -1))].status).toBe(
    "needs_review",
  );
});

it("stores standard king-destination UCI for SAN castling", async () => {
  const line = [
    "d4",
    "d5",
    "Bf4",
    "Nf6",
    "e3",
    "e6",
    "Nf3",
    "Be7",
    "Be2",
    "O-O",
    "O-O",
  ];
  const { graph } = await buildGraph(
    setup(line.map((san, i) => [line.slice(0, i), [[san, 900]]])),
  );
  expect(graph.positions[position(line.slice(0, 9))].moves[0].uci).toBe("e8g8");
  expect(graph.positions[position(line.slice(0, 10))].moves[0].uci).toBe(
    "e1g1",
  );
  expect(() => validateGraph(graph)).not.toThrow();
});

it("filters black replies and keeps only reachable edges under both caps", async () => {
  const options = setup([
    [[], [["d4", 900]]],
    [
      ["d4"],
      [
        ["d5", 600],
        ["Nf6", 200],
        ["e5", 49],
      ],
    ],
  ]);
  const capped = await buildGraph({
    ...options,
    config: { ...base, maxPositions: 3 },
  });
  expect(capped.graph.meta).toMatchObject({
    truncated: true,
    counts: { positions: 3, moves: 2 },
  });
  expect(() => validateGraph(capped.graph)).not.toThrow();
  const filtered = await buildGraph({
    ...options,
    config: { ...base, maxRepliesPerNode: 1, maxPly: 2 },
  });
  expect(
    filtered.graph.positions[position(["d4"])].moves.map(({ san }) => san),
  ).toEqual(["d5"]);
  const partial = await buildGraph({
    ...options,
    source: {
      ...options.source,
      getPosition: async (fen) => {
        if (normalizeEpd(fen) !== position()) throw new RequestLimitReached();
        return options.source.getPosition(fen);
      },
    },
  });
  expect(partial.requestLimited).toBe(true);
  expect(partial.graph.meta.counts).toMatchObject({ positions: 1, moves: 0 });
  expect(() => validateGraph(partial.graph)).not.toThrow();
});

it("rejects dangling, duplicated, incorrect and illegal moves and unreachable nodes", async () => {
  const { graph } = await buildGraph(setup([[[], [["d4", 900]]]]));
  const root = position();
  const edge = graph.positions[root].moves[0];
  const change = (fn: (copy: typeof graph) => void) => {
    const copy = structuredClone(graph);
    fn(copy);
    return () => validateGraph(copy);
  };
  expect(
    change((copy) => {
      delete copy.positions[edge.to];
    }),
  ).toThrow("Dangling edge");
  expect(
    change((copy) => {
      copy.positions[root].moves.push({ ...edge, role: "alt" });
    }),
  ).toThrow("Duplicate UCI");
  expect(
    change((copy) => {
      copy.positions[root].moves[0].to = root;
    }),
  ).toThrow("Incorrect target");
  expect(
    change((copy) => {
      copy.positions[root].moves[0].uci = "d2d5";
    }),
  ).toThrow("Invalid move");
  expect(
    change((copy) => {
      copy.positions[root].moves = [];
    }),
  ).toThrow("Unreachable positions");
  expect(
    change((copy) => {
      copy.meta.params.maxPly = 0;
    }),
  ).toThrow("Ply exceeds limit");
});

it("still validates a legacy Lichess graph with no statistics marker", async () => {
  const { graph } = await buildGraph(setup([[[], [["d4", 900]]]]));
  expect(graph.meta.statsKind).toBe("games");
  delete graph.meta.statsKind;
  expect(validateGraph(graph)).toEqual(graph);
  graph.positions[position()].moves[0].evalCp = 20;
  expect(() => validateGraph(graph)).toThrow(
    "Game-statistics edge has an evaluation",
  );
});
