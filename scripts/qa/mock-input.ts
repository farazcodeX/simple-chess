import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Chess } from "chess.js";
import { ChessDbClient } from "../../lib/chessdb";
import { fenFromEpd, normalizeEpd } from "../../lib/epd";
import { readJson, writeJsonAtomic } from "../../lib/files";
import { londonConfigSchema } from "../../lib/graph-types";
import { loadOpenings } from "../../lib/openings";
import { buildGraph } from "../../lib/seed-graph";

export async function makeFixture(directory: string) {
  const cacheDir = join(directory, "cache");
  const file = join(directory, "mocked-london.json");
  const fen = (...line: string[]) => {
    const chess = new Chess();
    for (const move of line) chess.move(move);
    return fenFromEpd(normalizeEpd(chess.fen()), line.length);
  };
  const evaluated = (uci: string, san: string, score: number) => ({
    uci,
    san,
    score,
    rank: 2,
    note: "! (10-02)",
  });
  const fixtures = new Map([
    [fen(), { status: "ok", moves: [evaluated("d2d4", "d4", 19)] }],
    [
      fen("d4"),
      {
        status: "ok",
        moves: [evaluated("d7d5", "d5", -7), evaluated("g8f6", "Nf6", -9)],
      },
    ],
    [
      fen("d4", "d5"),
      {
        status: "ok",
        moves: [
          evaluated("e2e4", "e4", 65),
          evaluated("g1f3", "Nf3", 31),
          evaluated("c1f4", "Bf4", 20),
        ],
      },
    ],
    [fen("d4", "Nf6"), { status: "unknown" }],
    [fen("d4", "d5", "Bf4"), { status: "unknown" }],
  ]);
  const client = new ChessDbClient({
    cacheDir,
    sleep: async () => {},
    fetch: async (url) => {
      const fixture = fixtures.get(url.searchParams.get("board") ?? "");
      if (!fixture) throw new Error("Missing QA mock position");
      return Response.json(fixture);
    },
  });
  const { graph } = await buildGraph({
    source: client,
    config: londonConfigSchema.parse(
      await readJson("data/config/london-config.json"),
    ),
    overrides: {},
    openings: await loadOpenings("data/openings"),
    generatedAt: "2026-12-01T00:00:00.000Z",
  });
  await client.close();
  await mkdir(directory, { recursive: true });
  await writeJsonAtomic(file, graph);
  return { graph, file, cacheDir };
}

if (require.main === module) {
  const target = process.argv[2];
  if (!target) throw new Error("Supply a scratch directory for the mock input");
  makeFixture(resolve(target))
    .then(({ file, cacheDir }) => console.log({ file, cacheDir }))
    .catch((error: unknown) => {
      console.error(String(error));
      process.exitCode = 1;
    });
}
