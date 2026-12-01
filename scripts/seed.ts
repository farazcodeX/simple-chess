import { mkdir, readFile } from "node:fs/promises";
import { parseArgs, parseEnv } from "node:util";
import { ChessDbClient } from "../lib/chessdb";
import { readJson, writeJsonAtomic } from "../lib/files";
import { londonConfigSchema, overridesSchema } from "../lib/graph-types";
import { ExplorerClient, lichessOpeningSource } from "../lib/lichess-explorer";
import { loadOpenings } from "../lib/openings";
import { buildGraph } from "../lib/seed-graph";
import { validateGraph } from "../lib/validate-graph";

async function seed() {
  const { values } = parseArgs({
    options: {
      offline: { type: "boolean" },
      resume: { type: "boolean" },
      "max-requests": { type: "string" },
    },
  });
  const rawLimit = values["max-requests"];
  const maxRequests = rawLimit === undefined ? undefined : Number(rawLimit);
  if (
    rawLimit !== undefined &&
    (!/^\d+$/.test(rawLimit) ||
      !Number.isSafeInteger(maxRequests) ||
      maxRequests! < 1)
  ) {
    throw new Error("--max-requests requires a positive integer");
  }
  if (values.offline && (values.resume || maxRequests !== undefined)) {
    throw new Error(
      "--offline cannot be combined with --resume or --max-requests",
    );
  }

  const config = londonConfigSchema.parse(
    await readJson("data/config/london-config.json"),
  );
  const overrides = overridesSchema.parse(
    await readJson("data/config/overrides.json"),
  );
  const openings = await loadOpenings("data/openings");
  const cacheDir = "data/cache";
  const useChessDb = config.source === "chessdb";
  const token =
    values.offline || useChessDb
      ? undefined
      : await readFile(".env.local", "utf8")
          .then((contents) => parseEnv(contents).LICHESS_TOKEN?.trim())
          .catch((error: NodeJS.ErrnoException) => {
            if (error.code !== "ENOENT") throw error;
            return undefined;
          });
  const clientOptions = {
    cacheDir,
    offline: values.offline,
    maxRequests,
    onRequest: (count: number) => {
      if (count % 25 === 0)
        console.log(
          `Explorer attempts: ${count}, cached positions: ${client.stats.cacheHits}`,
        );
    },
  };
  const client = useChessDb
    ? new ChessDbClient(clientOptions)
    : new ExplorerClient({ ...clientOptions, token });
  const source =
    client instanceof ChessDbClient
      ? client
      : lichessOpeningSource(client, config);
  try {
    if (values.resume) console.log("Resuming with existing Explorer cache");
    const generatedAt = new Date().toISOString();
    const result = await buildGraph({
      config,
      overrides,
      openings,
      generatedAt,
      source,
    });
    validateGraph(result.graph);
    const summary = {
      ...result.graph.meta.counts,
      ...client.stats,
      positionCapReached: result.graph.meta.truncated,
      requestLimited: result.requestLimited,
      ...(useChessDb && {
        unknownLeaves: result.unknownLeaves,
        unknownLeavesByPly: result.unknownLeavesByPly,
      }),
    };
    console.log("Seed summary", summary);
    console.log(
      useChessDb
        ? "Popularity deviations unavailable for evaluation data"
        : `Deviation candidates (${result.deviations.length})`,
    );
    for (const { epd, popularSan, chosenSan, share } of result.deviations) {
      console.log(
        `  ${popularSan} ${(share * 100).toFixed(1)}% instead of ${chosenSan} at ${epd}`,
      );
    }
    if (maxRequests !== undefined) {
      console.log("Dry run complete. The Explorer cache was retained.");
      return;
    }
    await mkdir(cacheDir, { recursive: true });
    await writeJsonAtomic(`${cacheDir}/seed-report.json`, {
      generatedAt,
      deviations: result.deviations,
      ...(useChessDb && {
        unknownLeaves: result.unknownLeaves,
        unknownLeavesByPly: result.unknownLeavesByPly,
      }),
    });
    await writeJsonAtomic("data/london-white.json", result.graph);
    console.log("Wrote data/london-white.json");
  } finally {
    await client.close();
  }
}

seed().catch((error: unknown) => {
  console.error(
    `Seed failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
